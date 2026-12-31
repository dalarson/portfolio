const { test } = require('node:test')
const assert = require('node:assert/strict')
const { HttpRequest, InvocationContext } = require('@azure/functions')
const { Pool } = require('pg')
const { archive } = require('../dist/archive')
const { published, publicHandler } = require('../dist/public')
const { handler } = require('../dist/handler')
const { createServer } = require('node:http')
const { localArchive } = require('../dev.cjs')
const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3')
const sharp = require('sharp')

test('the archive trigger avoids reserved Functions routes and matches the owner-only SWA rule', t => {
  const { app } = require('@azure/functions')
  const routes = require('../../public/staticwebapp.config.json').routes
  const http = t.mock.method(app, 'http', () => {})
  require('../dist/index')
  const [, trigger] = http.mock.calls.find(call => call.arguments[0] === 'archive').arguments
  assert.doesNotMatch(trigger.route, /^\/?(admin|runtime)/i)
  const prefix = trigger.route.split('/')[0]
  assert.deepEqual(routes.find(r => r.route === `/api/${prefix}/*`)?.allowedRoles, ['owner'])
  // API callers must get a plain 401, and the anonymous /admin shell must stay reachable to start sign-in.
  const config = require('../../public/staticwebapp.config.json')
  assert.equal(config.responseOverrides?.['401'], undefined)
  assert.equal(routes.some(r => r.route.startsWith('/admin')), false)
})

test('local sign-in only accepts same-origin posts and sign-out invalidates the cookie', async t => {
  const middleware = localArchive()
  const server = createServer((req, res) => middleware(req, res, () => res.writeHead(404).end()))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => server.close())
  const origin = `http://127.0.0.1:${server.address().port}`
  const login = origin + '/.auth/login/github'
  const records = origin + '/api/archive/records'
  const options = { method: 'POST', redirect: 'manual', headers: { origin } }
  assert.equal((await fetch(login, { ...options, headers: { origin: 'https://example.org' } })).status, 403)
  const unauthenticated = await fetch(records, { redirect: 'manual' })
  assert.equal(unauthenticated.status, 401)
  assert.equal(unauthenticated.headers.get('location'), null)
  const me = async headers => (await (await fetch(origin + '/.auth/me', { headers })).json()).clientPrincipal
  assert.equal(await me(), null)
  const response = await fetch(login, options)
  assert.equal(response.status, 303)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const headers = { origin, cookie }
  assert.ok((await me({ cookie })).userRoles.includes('owner'))
  assert.equal((await fetch(records, { ...options, headers })).status, 403) // Missing JSON content type
  assert.equal((await fetch(origin + '/.auth/logout', { ...options, headers })).status, 303)
  assert.equal((await fetch(records, { headers })).status, 401)
  assert.equal(await me({ cookie }), null)
})

test('only the configured GitHub owner may reach the archive; writes require the correct origin', async () => {
  process.env.ARCHIVE_OWNER_ID = 'owner-id'
  process.env.ARCHIVE_ORIGIN = 'https://example.org'
  process.env.DATABASE_URL = 'postgres://localhost/unused'
  const owner = { userId: 'owner-id', identityProvider: 'github', userRoles: ['owner'] }
  for (const principal of [null, { ...owner, userId: 'other' }, { ...owner, userRoles: ['authenticated'] },
    { ...owner, identityProvider: 'aad' }, owner]) {
    const req = new HttpRequest({
      url: 'https://example.org/api/archive/records',
      method: principal === owner ? 'POST' : 'GET',
      headers: principal ? { 'x-ms-client-principal': Buffer.from(JSON.stringify(principal)).toString('base64'),
        origin: 'https://other.example.org', 'content-type': 'application/json' } : {},
    })
    assert.equal((await handler(req, new InvocationContext())).status, 403)
  }
})

test('saving records preserves history, search, links and optimistic concurrency', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const pool = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => pool.end())
  const store = archive(pool)
  const draft = { title: 'Guitar', summary: '', body: '', type: 'project', status: 'private', tags: [], links: [] }
  const project = await store.save(draft)
  const note = { ...draft, type: 'note', title: 'Woods', body: 'Maple', tags: [' Shop ', 'shop'],
    links: [{ target: project.id, kind: 'related_to' }] }
  const saved = await store.save(note)
  assert.deepEqual(saved.tags, ['shop'])
  const search = new URLSearchParams('q=maple&type=note&tag=shop')
  assert.ok((await store.list(search)).items.some(item => item.id === saved.id))
  assert.equal((await store.read(project.id)).incoming[0].id, saved.id)
  assert.equal((await store.read(saved.id)).neighbors[0].title, 'Guitar')
  await assert.rejects(store.save({ ...draft, status: 'published' }))
  await assert.rejects(store.save({ ...note, revision: 1, links: [...note.links, ...note.links] }, saved.id))
  assert.equal((await store.read(saved.id)).item.revision, 1)
  const updated = { ...draft, revision: 1, status: 'archived' }
  await store.save(updated, saved.id)
  await assert.rejects(store.save(updated, saved.id), { status: 409 })
  assert.equal((await store.read(saved.id, '1')).item.body, 'Maple')
  assert.equal((await store.read(saved.id)).history.length, 2)
  assert.equal((await store.read(project.id)).incoming.length, 0)
  assert.ok(!(await store.list(search)).items.some(item => item.id === saved.id))
})

test('owner HTTP requests create and retrieve a record, and fail closed after sign-out', {
  skip: !process.env.TEST_DATABASE_URL,
}, async () => {
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  process.env.ARCHIVE_OWNER_ID = 'owner-id'
  process.env.ARCHIVE_ORIGIN = 'https://example.org'
  const headers = {
    origin: process.env.ARCHIVE_ORIGIN,
    'content-type': 'application/json',
    'x-ms-client-principal': Buffer.from(JSON.stringify({
      identityProvider: 'github', userId: 'owner-id', userRoles: ['owner'],
    })).toString('base64'),
  }
  const url = 'https://example.org/api/archive/records'
  const body = { string: JSON.stringify({ title: 'One', type: 'idea', status: 'private',
    body: '', summary: '', tags: [], links: [] }) }
  const call = options => handler(new HttpRequest({ url, ...options }), new InvocationContext())
  const created = await call({ method: 'POST', headers, body })
  assert.ok(created.jsonBody.id)
  const params = { id: created.jsonBody.id }
  const response = await call({ method: 'GET', headers, params })
  assert.deepEqual(response.jsonBody.item, created.jsonBody)
  assert.match(response.headers['Cache-Control'], /no-store/)
  assert.equal((await call({ method: 'GET', params })).status, 403)
  assert.equal((await call({ method: 'DELETE', params })).status, 403)
  assert.equal((await call({ method: 'DELETE', params, headers: { ...headers, origin: 'https://other.example.org' } })).status, 403)
  assert.equal((await call({ method: 'DELETE', headers })).status, 405)
})

test('permanent deletion requires an archived, unlinked record and exact current confirmation', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => db.end())
  const store = archive(db)
  const draft = { title: 'Temporary', type: 'post', status: 'draft', body: 'Original', summary: '', tags: ['shared'], links: [] }
  const { id } = await store.save(draft)
  const image = (await db.query(`INSERT INTO assets(object_key,mime_type,size_bytes,sha256)
    VALUES ($1,'image/jpeg',1,repeat(md5($1),2)) RETURNING id`, [id])).rows[0].id
  await db.query(`INSERT INTO sanity_imports(project,dataset,document_id,source,content_id)
    VALUES ('test','posts',$1,'{"body":"Original"}',$2)`, [id, id])
  await db.query(`INSERT INTO publications(content_id,revision,section,slug,published_at,metadata,image_id)
    VALUES ($1,1,'post',$2,now(),'{"categories":[],"tags":[]}', $3)`, [id, id, image])
  await db.query("UPDATE content_items SET status='published' WHERE id=$1", [id])
  const approval = { title: draft.title, revision: 1, version: (await store.read(id)).version, confirmed: true }
  await assert.rejects(store.remove(id, approval), { status: 409 })
  const other = await store.save({ ...draft, links: [{ target: id, kind: 'related_to' }] })
  await store.save({ ...draft, status: 'archived', revision: 1 }, id)
  const current = { ...approval, revision: 2, version: (await store.read(id)).version }
  await assert.rejects(store.remove(id, current), /incoming links/)
  await store.save({ ...draft, revision: 1 }, other.id)
  for (const patch of [{ confirmed: undefined }, { confirmed: false }, { title: 'temporary' }]) {
    await assert.rejects(store.remove(id, { ...current, ...patch }), { status: 400 })
  }
  for (const patch of [{ revision: 1 }, { version: approval.version }]) {
    await assert.rejects(store.remove(id, { ...current, ...patch }), { status: 409 })
  }
  assert.equal((await store.read(id)).history.length, 2)
  assert.deepEqual(await store.remove(id, current), { revisionsDeleted: 2 })
  await assert.rejects(store.read(id), { status: 404 })
  assert.equal(await published(db, 'posts', id, new URLSearchParams()), null)
  assert.deepEqual((await db.query('SELECT source,content_id FROM sanity_imports WHERE document_id=$1', [id])).rows,
    [{ source: { deleted: true }, content_id: null }])
  assert.equal((await db.query('SELECT id FROM assets WHERE id=$1', [image])).rowCount, 1)
  assert.deepEqual((await store.read(other.id)).item.tags, ['shared'])
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  const req = new HttpRequest({ method: 'GET', url: `https://example.org/api/public/media/${image}`,
    params: { section: 'media', key: image } })
  assert.equal((await publicHandler(req, new InvocationContext())).status, 404)
})

test('public reads pin the approved revision and exclude unapproved records, edits and withdrawn URLs', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => db.end())
  const store = archive(db)
  const draft = { title: 'Approved', type: 'post', status: 'draft', summary: '', body: 'Original', tags: [], links: [] }
  const saved = await store.save(draft)
  const slug = saved.id
  const query = new URLSearchParams()
  const read = () => published(db, 'posts', slug, query)
  await assert.rejects(store.save({ ...draft, revision: 1, status: 'published' }, saved.id))
  await db.query(`INSERT INTO publications(content_id, revision, section, slug, published_at, metadata)
    VALUES ($1,1,'post',$2,now(),'{"categories":[],"tags":[]}')`, [saved.id, slug])
  assert.equal(await read(), null)
  await db.query("UPDATE content_items SET status='published' WHERE id=$1", [saved.id])
  await store.save({ ...draft, revision: 1, status: 'published', title: 'Unapproved', body: 'New' }, saved.id)
  assert.equal((await read()).body, 'Original')
  assert.equal((await read()).title, 'Approved')
  await store.save({ ...draft, revision: 2, status: 'archived' }, saved.id)
  assert.equal(await read(), null)
  assert.equal((await store.read(saved.id)).liveRevision, null)
})

test('publishing a post pins the reviewed version, preserves the URL and date, and rejects stale approvals', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => db.end())
  const store = archive(db)
  const draft = { title: 'Writing', type: 'post', status: 'private', summary: 'Summary',
    body: 'Original', tags: ['public', 'personal'], links: [] }
  const { id } = await store.save(draft)
  const post = () => published(db, 'posts', id, new URLSearchParams())
  const options = { action: 'publish', slug: id, includeImage: false,
    settings: { kind: 'post', author: 'Writer', featured: true, tags: ['public'], categories: ['Wood Shop'] } }
  const review = async () => {
    const { version, item } = await store.read(id)
    return { ...options, revision: item.revision, version }
  }
  const initial = await review()
  await store.publish(id, initial)
  const first = await post()
  assert.deepEqual(first.tags, ['public'])
  assert.equal(first.categories[0].slug, 'wood-shop')
  assert.equal((await store.read(id)).item.status, 'published')
  await assert.rejects(store.publish(id, initial), { status: 409 })
  await assert.rejects(store.save({ ...draft, revision: 1, version: initial.version }, id), { status: 409 })
  const beforeEdit = await review()
  await store.save({ ...draft, revision: 1, status: 'published', body: 'Replacement' }, id)
  await assert.rejects(store.publish(id, beforeEdit), { status: 409 })
  assert.equal((await post()).body, 'Original')
  const latest = await review()
  await assert.rejects(store.publish(id, { ...latest, slug: 'changed' }), { status: 409 })
  await store.publish(id, latest)
  assert.equal((await post()).body, 'Replacement')
  const live = await store.read(id)
  assert.equal(live.liveRevision, 2)
  assert.equal(live.history.length, 2)
  await store.publish(id, { action: 'unpublish', version: live.version, revision: 2 })
  assert.equal(await post(), null)
  const withdrawn = await store.read(id)
  assert.equal(withdrawn.item.status, 'draft')
  assert.equal(withdrawn.publication.slug, id)
  const other = await store.save(draft)
  await assert.rejects(store.publish(other.id, { ...options, revision: 1, version: (await store.read(other.id)).version }),
    error => error.cause?.code === '23505')
  assert.equal((await store.read(other.id)).item.status, 'private')
  await store.publish(id, await review())
  assert.deepEqual((await post()).publishedAt, first.publishedAt)
})

test('owner uploads are private until the reviewed post references them, and follow the pinned revision', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => db.end())
  const store = archive(db)
  const origin = 'https://example.org'
  Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, ARCHIVE_OWNER_ID: 'owner-id',
    ARCHIVE_ORIGIN: origin, R2_ACCOUNT_ID: 'a'.repeat(32), R2_BUCKET_NAME: 'test',
    R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test' })
  const objects = new Map()
  t.mock.method(S3Client.prototype, 'send', async command => {
    const { Key, Body } = command.input
    if (command instanceof PutObjectCommand) {
      objects.set(Key, Body)
      return {}
    }
    return { Body: { transformToByteArray: async () => objects.get(Key) } }
  })
  const headers = { origin, 'x-ms-client-principal': Buffer.from(JSON.stringify({
    identityProvider: 'github', userId: 'owner-id', userRoles: ['owner'],
  })).toString('base64') }
  const upload = (bytes, mime = 'image/png', identity = headers) => handler(new HttpRequest({
    url: `${origin}/api/archive/media`, method: 'POST', params: { resource: 'media' },
    headers: { ...identity, 'content-type': mime }, body: { bytes },
  }), new InvocationContext())
  const read = (id, preview = false) => (preview ? handler : publicHandler)(new HttpRequest({
    url: `${origin}/api/${preview ? 'archive' : 'public'}/media/${id}`, method: 'GET',
    params: preview ? { resource: 'media', id } : { section: 'media', key: id },
    headers: preview ? headers : {},
  }), new InvocationContext())
  const pixel = color => sharp({ create: { width: 2, height: 2, channels: 3, background: color } })
  const png = await pixel('red').png().toBuffer()
  assert.equal((await upload(png, 'image/png', {})).status, 403)
  assert.equal((await upload(png, 'image/png', { ...headers, origin: 'https://other.example.org' })).status, 403)
  assert.equal((await upload(png, 'image/jpeg')).status, 400)
  assert.equal((await upload(Buffer.from('invalid'))).status, 400)
  assert.equal((await upload(Buffer.alloc(5 * 1024 * 1024 + 1))).status, 413)
  assert.equal(objects.size, 0)
  const cover = (await upload(png)).jsonBody.id
  assert.equal((await upload(png)).jsonBody.id, cover)
  const inline = (await upload(await pixel('blue').jpeg().toBuffer(), 'image/jpeg')).jsonBody.id
  const hidden = (await upload(await pixel('green').webp().toBuffer(), 'image/webp')).jsonBody.id
  assert.equal((await read(cover, true)).headers['Content-Type'], 'image/webp')
  const draft = { title: 'Images', type: 'post', status: 'draft', summary: 'Preview', tags: [], links: [],
    cover: { id: cover, alt: 'Red' }, body: `![Blue](/api/public/media/${inline})\n\n\`![Code](/api/public/media/${hidden})\`` }
  const { id } = await store.save(draft)
  const publish = async () => {
    const { version, item } = await store.read(id)
    return store.publish(id, { version, revision: item.revision, action: 'publish', slug: id, includeImage: !!item.cover,
      settings: { kind: 'post', author: '', featured: false, tags: [], categories: [] } })
  }
  for (const key of [cover, inline]) assert.equal((await read(key)).status, 404)
  await publish()
  assert.deepEqual((await published(db, 'posts', id, new URLSearchParams())).coverImage,
    { url: `/api/public/media/${cover}`, alt: 'Red' })
  await store.save({ ...draft, status: 'published', revision: 1, cover: null, body: `![Green](/api/public/media/${hidden})` }, id)
  for (const key of [cover, inline]) assert.ok((await read(key)).body)
  assert.equal((await read(hidden)).status, 404)
  await publish()
  for (const key of [cover, inline]) assert.equal((await read(key)).status, 404)
  assert.ok((await read(hidden)).body)
  await store.publish(id, { action: 'unpublish', revision: 2, version: (await store.read(id)).version })
  assert.equal((await read(hidden)).status, 404)
})

test('only eligible projects can appear in upcoming and showcase; project notes remain private', {
  skip: !process.env.TEST_DATABASE_URL,
}, async t => {
  const db = new Pool({ connectionString: process.env.TEST_DATABASE_URL })
  t.after(() => db.end())
  const store = archive(db)
  const draft = { title: 'Demo', type: 'project', status: 'draft', summary: 'Visible',
    body: 'Private notes', tags: ['internal'], links: [] }
  const options = { action: 'publish', revision: 1, includeImage: false, settings: { kind: 'upcoming' } }
  for (const changes of [{ type: 'note' }, { status: 'archived' }, { summary: ' ' }]) {
    const { id } = await store.save({ ...draft, ...changes })
    await assert.rejects(store.publish(id, { ...options, slug: id, version: (await store.read(id)).version }), { status: 400 })
  }
  const { id } = await store.save(draft)
  const request = { ...options, slug: id, version: (await store.read(id)).version }
  await store.publish(id, request)
  const list = () => published(db, 'projects', undefined, new URLSearchParams())
  const upcoming = (await list()).upcoming.find(item => item._id === id)
  assert.equal(upcoming.description, 'Visible')
  assert.equal(upcoming.body, undefined)
  assert.equal(upcoming.tags, undefined)
  request.version = (await store.read(id)).version
  await assert.rejects(store.publish(id, { ...request, settings: { kind: 'cloud', url: 'javascript:alert(1)' } }), { status: 400 })
  await store.publish(id, { ...request, settings: { kind: 'repo', url: 'https://github.com/example/demo' } })
  const result = await list()
  assert.ok(!result.upcoming.some(item => item._id === id))
  assert.equal(result.projects.find(item => item._id === id).githubUrl, 'https://github.com/example/demo')
})
