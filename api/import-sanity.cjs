const { createHash } = require('node:crypto')
const { parseArgs } = require('node:util')
const { Client } = require('pg')
const { PutObjectCommand } = require('@aws-sdk/client-s3')
const { mediaStore } = require('./dist/media')

const { values: { apply } } = parseArgs({ options: { apply: { type: 'string' } } })
const { VITE_SANITY_PROJECT_ID: project, VITE_SANITY_DATASET: blog = 'production', DIRECT_DATABASE_URL } = process.env
const hash = (bytes, algorithm = 'sha256') => createHash(algorithm).update(bytes).digest('hex')

async function inventory(dataset) {
  if (!/^[a-z0-9-]+$/.test(project) || !project || !/^[a-z0-9_-]+$/.test(dataset)) {
    throw new Error('Invalid Sanity configuration.')
  }
  const types = ['sanity.imageAsset']
  if (dataset === 'production') types.push('project')
  if (dataset === blog) types.push('upcomingProject', 'post', 'category')
  const url = new URL(`https://${project}.api.sanity.io/v2024-01-01/data/query/${dataset}`)
  url.searchParams.set('query', `*[_type in ${JSON.stringify(types)} && !(_id in path("drafts.**")) && !(_id in path("versions.**"))] | order(_id asc)`)
  url.searchParams.set('perspective', 'published')
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Sanity ${dataset}: HTTP ${response.status}`)
  const { result } = await response.json()
  return result.map(source => ({ dataset, source }))
}

// Stop on unreviewed rich text instead of silently flattening custom blocks or marks.
function markdown(blocks) {
  return blocks.map(block => {
    if (block._type !== 'block' || block.style !== 'normal' || block.listItem ||
        block.children.some(span => span._type !== 'span' || span.marks?.length)) {
      throw new Error(`Unsupported Portable Text block ${block._key}: ${block._type}`)
    }
    return block.children.map(span => span.text).join('').replace(/[\\`*_[\]<>#!~|]/g, '\\$&')
  }).join('\n\n')
}

function convert({ dataset, source: doc }, documents) {
  const section = doc._type === 'upcomingProject' ? 'upcoming' : doc._type
  const post = section === 'post'
  const slug = doc.slug?.current ?? (section === 'upcoming' ? doc._id : null)
  const publishedAt = post ? doc.publishedAt : doc._createdAt
  const live = !doc.hidden && !!slug && Date.parse(publishedAt) <= Date.now()
  const lookup = ref => {
    const target = documents.find(d => d.dataset === dataset && d.source._id === ref)
    if (!target) throw new Error(`Missing reference ${ref} for ${doc.title}`)
    return target.source
  }
  const categories = (doc.categories ?? []).map(ref => {
    const category = lookup(ref._ref)
    return { _id: category._id, slug: category.slug.current, title: category.title,
      description: category.description, displayOrder: category.displayOrder }
  }).sort((a, b) => (a.displayOrder ?? 99999) - (b.displayOrder ?? 99999) || a.title.localeCompare(b.title))
  const image = doc.coverImage ?? doc.mainImage ?? doc.image
  const asset = image?.asset && lookup(image.asset._ref)
  const metadata = post
    ? { categories, featured: doc.featured === true, author: doc.author, updatedAt: doc.updatedAt,
        seoTitle: doc.seoTitle, seoDescription: doc.seoDescription, tags: doc.tags ?? [] }
    : { projectType: doc.projectType, liveUrl: doc.liveUrl, githubUrl: doc.githubUrl }
  if (section === 'project' && live) {
    const url = doc.projectType === 'cloud' ? doc.liveUrl : doc.githubUrl
    if (!['cloud', 'repo'].includes(doc.projectType) || new URL(url).protocol !== 'https:') {
      throw new Error(`Invalid demo for ${doc.title}`)
    }
  }
  if (image) metadata.alt = image.alt
  const tags = [...new Set([...(post ? doc.tags ?? [] : doc.techStack ?? []),
    ...categories.map(c => c.title)].map(t => t.trim().toLowerCase()))]
  const item = { title: doc.title, type: post ? 'post' : 'project', status: live ? 'published' : 'private',
    summary: doc.excerpt ?? doc.description ?? '', body: post ? markdown(doc.body) : '', tags, links: [] }
  return { dataset, source: doc, item, section, slug, publishedAt, metadata, asset }
}

async function photo(asset, dataset) {
  const url = new URL(asset.url)
  if (url.origin !== 'https://cdn.sanity.io' || !url.pathname.startsWith(`/images/${project}/${dataset}/`) ||
      asset.mimeType !== 'image/jpeg' || asset.size > 10_000_000) throw new Error('Unexpected image source or format.')
  const response = await fetch(url, { redirect: 'error' })
  if (!response.ok) throw new Error(`Sanity media HTTP ${response.status}`)
  const bytes = Buffer.from(await response.arrayBuffer())
  if (bytes.length !== asset.size || hash(bytes, 'sha1') !== asset.sha1hash || bytes.readUInt16BE() !== 0xffd8) {
    throw new Error('Source image integrity check failed.')
  }
  const digest = hash(bytes)
  const key = `archive/${digest}.jpg`
  if (apply) {
    const storage = mediaStore()
    try {
      await storage.client.send(new PutObjectCommand({
        Bucket: storage.bucket, Key: key, Body: bytes, ContentType: asset.mimeType, IfNoneMatch: '*',
      }))
    } catch (error) {
      if (error.$metadata?.httpStatusCode !== 412) throw error
    }
    await storage.read(key, digest)
  }
  return { digest, key }
}

async function main() {
  if (!DIRECT_DATABASE_URL) throw new Error('DIRECT_DATABASE_URL is required.')
  const documents = (await Promise.all([...new Set(['production', blog])].map(inventory))).flat()
  const records = documents.filter(d => ['project','post','upcomingProject'].includes(d.source._type))
    .map(d => convert(d, documents))
  if (!records.length) throw new Error('No source records found.')
  const fingerprint = hash(JSON.stringify([project, documents.map(d => [d.dataset, d.source._id, d.source._rev]),
    records.map(r => r.item.status)]))
  for (const r of records) console.log(r.section, r.item.status, r.item.title, r.slug, r.asset?.originalFilename ?? '')
  console.log('Source fingerprint:', fingerprint)
  if (apply && apply !== fingerprint) throw new Error('Inventory changed. Review a new dry run.')

  const db = new Client({ connectionString: DIRECT_DATABASE_URL })
  await db.connect()
  try {
    await db.query('BEGIN')
    const existing = await db.query('SELECT dataset, document_id, source FROM sanity_imports WHERE project=$1', [project])
    for (const row of existing.rows) {
      if (row.source.deleted === true && !row.source._id) continue
      const original = documents.find(d => d.dataset === row.dataset && d.source._id === row.document_id)
      if (original?.source._rev !== row.source._rev) throw new Error(`Reconcile changed source ${row.document_id} manually.`)
    }
    const pending = documents.filter(d => !existing.rows.some(row =>
      row.dataset === d.dataset && row.document_id === d.source._id))
    const assets = new Map()
    for (const { dataset, source } of documents.filter(d => d.source._type === 'sanity.imageAsset')) {
      if (!records.some(r => r.dataset === dataset && r.asset === source)) continue
      const { digest, key } = await photo(source, dataset)
      const result = await db.query(`INSERT INTO assets(object_key,mime_type,size_bytes,sha256)
        VALUES ($1,$2,$3,$4) ON CONFLICT (sha256) DO NOTHING RETURNING id`, [key, source.mimeType, source.size, digest])
      const id = result.rows[0]?.id ?? (await db.query('SELECT id FROM assets WHERE sha256=$1', [digest])).rows[0].id
      assets.set(source, id)
    }
    for (const { dataset, source } of pending) {
      const record = records.find(r => r.source === source)
      let id
      if (record) {
        const { item, section, slug, publishedAt, metadata, asset } = record
        const created = await db.query(`INSERT INTO content_items(type,status,title,summary,body,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
        [item.type,item.status,item.title,item.summary,item.body,source._createdAt,source._updatedAt])
        id = created.rows[0].id
        await db.query(`INSERT INTO content_revisions(content_id,revision,snapshot,created_at)
          VALUES ($1,1,$2,$3)`, [id,item,source._updatedAt])
        await db.query('INSERT INTO tags(name) SELECT unnest($1::text[]) ON CONFLICT DO NOTHING', [item.tags])
        await db.query('INSERT INTO content_tags SELECT $1,id FROM tags WHERE name=ANY($2)', [id,item.tags])
        if (item.status === 'published') {
          await db.query(`INSERT INTO publications(content_id,revision,section,slug,published_at,display_order,metadata,image_id)
            VALUES ($1,1,$2,$3,$4,$5,$6,$7)`, [id,section,slug,publishedAt,source.order,metadata,assets.get(asset)])
        }
      }
      await db.query(`INSERT INTO sanity_imports(project,dataset,document_id,source,content_id,asset_id)
        VALUES ($1,$2,$3,$4,$5,$6)`, [project,dataset,source._id,source,id,assets.get(source)])
    }
    await db.query(apply ? 'COMMIT' : 'ROLLBACK')
    console.log(`${apply ? 'Committed' : 'Rolled back'} ${pending.length} new source documents; ${assets.size} images verified.`)
  } finally {
    await db.end()
  }
}

main().catch(error => {
  console.error('Sanity migration failed:', error.code ?? error.message)
  process.exitCode = 1
})
