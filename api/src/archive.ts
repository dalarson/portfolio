import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { z } from 'zod'
import { imagePath, relations, statuses, types, type Draft, type Row, type Publication } from './model'

async function inlineImages(body: string) {
  const { fromMarkdown } = await import('mdast-util-from-markdown')
  const { visit } = await import('unist-util-visit')
  const ids = new Set<string>()
  const tree = fromMarkdown(body)
  const definitions = new Map<string, string>()
  visit(tree, 'definition', node => {
    if (!definitions.has(node.identifier)) definitions.set(node.identifier, node.url)
  })
  visit(tree, node => {
    const url = node.type === 'image' ? node.url :
      node.type === 'imageReference' ? definitions.get(node.identifier) : undefined
    const id = url && imagePath.exec(url)?.[1]
    if (id) ids.add(id)
  })
  return [...ids]
}

const fields = z.strictObject({
  title: z.string().trim().min(1).max(300),
  type: z.enum(types),
  status: z.enum(statuses),
  summary: z.string().max(2000),
  body: z.string().max(500000),
  cover: z.strictObject({ id: z.uuid(), alt: z.string().max(300) }).nullable().optional(),
  tags: z.array(z.string().trim().min(1).max(60).toLowerCase()).max(50)
    .transform(tags => [...new Set(tags)]),
  links: z.array(z.strictObject({ target: z.uuid(), kind: z.enum(relations) })).max(100),
})
const filters = z.object({
  q: z.string().trim().max(300).default(''),
  type: z.enum(types).optional(),
  status: z.enum(statuses).optional(),
  tag: z.string().trim().toLowerCase().max(60).optional(),
  page: z.coerce.number().int().min(0).max(100000).default(0),
})

const base = { revision: z.number().int().positive(), version: z.string().min(1) }
const publicationRequest = z.discriminatedUnion('action', [
  z.strictObject({ ...base, action: z.literal('unpublish') }),
  z.strictObject({
    ...base, action: z.literal('publish'),
    slug: z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/),
    includeImage: z.boolean(),
    settings: z.discriminatedUnion('kind', [
      z.strictObject({
        kind: z.literal('post'), author: z.string().trim().max(120), featured: z.boolean(),
        tags: z.array(z.string().max(60)).max(50),
        categories: z.array(z.string().trim().min(1).max(80)).max(20),
      }),
      z.strictObject({ kind: z.literal('upcoming') }),
      z.strictObject({ kind: z.literal('cloud'), url: z.url({ protocol: /^https$/ }).max(2048) }),
      z.strictObject({ kind: z.literal('repo'), url: z.string().regex(/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/) }),
    ]),
  }),
])

const publicationInfo = sql`json_build_object(
  'slug', p.slug, 'section', p.section, 'publishedAt', p.published_at,
  'displayOrder', p.display_order, 'metadata', p.metadata, 'imageId', p.image_id)`

export class ArchiveError extends Error {
  constructor(readonly status: number, message: string) {
    super(message)
  }
}

export function archive(pool: Pool) {
  const db = drizzle(pool)

  async function list(query: URLSearchParams) {
    const { q, type, status, tag, page } = filters.parse(Object.fromEntries(query))
    const search = sql`websearch_to_tsquery('simple', ${q})`
    const { rows } = await db.execute<Row>(sql`
      SELECT id, title, type, status FROM content_items c
      WHERE true
        ${q ? sql`AND search_vector @@ ${search}` : sql``}
        ${type ? sql`AND type = ${type}` : sql``}
        ${status ? sql`AND status = ${status}` : sql``}
        ${tag ? sql`AND EXISTS (SELECT FROM content_tags ct JOIN tags t ON t.id = ct.tag_id
          WHERE ct.content_id = c.id AND t.name = ${tag})` : sql``}
      ORDER BY ${q ? sql`ts_rank(search_vector, ${search}) DESC,` : sql``} updated_at DESC, id
      LIMIT 21 OFFSET ${page * 20}`)
    return { items: rows.slice(0, 20), more: rows.length > 20 }
  }

  async function read(id: string, revision?: string) {
    z.uuid().parse(id)
    const version = revision === undefined ? sql`c.revision` : sql`${z.coerce.number().int().positive().parse(revision)}`
    const { rows } = await db.execute(sql`
      SELECT r.snapshot || jsonb_build_object('id', c.id, 'revision', c.revision, 'status', c.status) AS item,
        c.updated_at::text AS version,
        CASE WHEN c.status='published' THEN p.revision END AS "liveRevision",
        CASE WHEN p.content_id IS NOT NULL THEN ${publicationInfo} END AS publication,
        ARRAY(SELECT json_build_object('revision', h.revision, 'saved', h.created_at)
          FROM content_revisions h WHERE h.content_id = c.id ORDER BY h.revision DESC) AS history,
        ARRAY(SELECT json_build_object('id', n.id, 'title', n.title, 'type', n.type, 'status', n.status)
          FROM content_items n JOIN jsonb_array_elements(r.snapshot->'links') l
          ON n.id = (l->>'target')::uuid) AS neighbors,
        ARRAY(SELECT json_build_object('id', n.id, 'title', n.title, 'type', n.type,
          'status', n.status, 'kind', rel.relation_type)
          FROM content_relations rel JOIN content_items n ON n.id = rel.source_id
          WHERE rel.target_id = c.id) AS incoming
      FROM content_items c JOIN content_revisions r ON r.content_id = c.id
      LEFT JOIN publications p ON p.content_id = c.id
      WHERE c.id = ${id} AND r.revision = ${version}`)
    if (!rows.length) throw new ArchiveError(404, 'Record or revision not found.')
    return rows[0]
  }

  async function publish(id: string, input: unknown) {
    z.uuid().parse(id)
    const parsed = publicationRequest.safeParse(input)
    if (!parsed.success) throw new ArchiveError(400, 'Check the slug, publication fields and project URL.')
    const data = parsed.data
    return db.transaction(async tx => {
      const { rows } = await tx.execute<{
        item: Draft; previous: Publication | null
      }>(sql`
        SELECT r.snapshot || jsonb_build_object('status',c.status) AS item,
          CASE WHEN p.content_id IS NOT NULL THEN ${publicationInfo} END AS previous
        FROM content_items c JOIN content_revisions r ON r.content_id=c.id AND r.revision=c.revision
        LEFT JOIN publications p ON p.content_id=c.id
        WHERE c.id=${id} AND c.revision=${data.revision} AND c.updated_at::text=${data.version}
        FOR UPDATE OF c`)
      if (!rows.length) throw new ArchiveError(409, 'Record changed elsewhere. Reload and review the latest version.')
      const { item, previous } = rows[0]
      if (data.action === 'unpublish') {
        if (item.status !== 'published' || !previous) throw new ArchiveError(409, 'This item is not live.')
        // Retain the reserved slug and settings. The public view requires published status.
        await tx.execute(sql`UPDATE content_items SET status='draft',updated_at=clock_timestamp() WHERE id=${id}`)
        return { status: 'draft' }
      }
      const { settings, slug } = data
      const post = settings.kind === 'post'
      if (item.status === 'archived' || item.type !== (post ? 'post' : 'project')) {
        throw new ArchiveError(400, 'Only active posts and projects can be published.')
      }
      if (!item.summary.trim() || (post && !item.body.trim())) {
        throw new ArchiveError(400, 'A summary is required, and posts must have a body.')
      }
      if (previous && previous.slug !== slug) throw new ArchiveError(409, 'The existing public slug must be preserved.')
      const imageId = post && item.cover !== undefined ? item.cover?.id : previous?.imageId
      if (data.includeImage && !imageId) throw new ArchiveError(400, 'No approved image is available.')

      const section = post ? 'post' : settings.kind === 'upcoming' ? 'upcoming' : 'project'
      const metadata: Record<string, unknown> = { alt: previous?.metadata.alt }
      if (post) {
        if (settings.tags.some(tag => !item.tags.includes(tag))) throw new ArchiveError(400, 'Choose tags from the saved post.')
        const categories = settings.categories.map(title => {
          const existing = previous?.metadata.categories?.find(c => c.title === title)
          if (existing) return existing
          const key = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
          if (!key) throw new ArchiveError(400, 'A category needs a letter or number.')
          return { title, slug: key, _id: key }
        })
        Object.assign(metadata, previous?.section === 'post' ? previous.metadata : {}, {
          alt: data.includeImage ? item.cover?.alt ?? previous?.metadata.alt : undefined,
          inlineImages: await inlineImages(item.body),
          author: settings.author, featured: settings.featured, tags: settings.tags, categories,
          updatedAt: previous ? new Date().toISOString() : undefined,
        })
      } else if (settings.kind !== 'upcoming') {
        if (settings.kind === 'cloud') {
          const url = new URL(settings.url)
          if (url.username || url.password) throw new ArchiveError(400, 'Demo URLs cannot contain credentials.')
          metadata.liveUrl = url.href
        } else {
          metadata.githubUrl = settings.url.replace(/\/$/, '')
        }
        metadata.projectType = settings.kind
      }
      await tx.execute(sql`
        INSERT INTO publications(content_id,revision,section,slug,published_at,metadata,image_id)
        VALUES (${id},${data.revision},${section},${slug},now(),${JSON.stringify(metadata)},
          ${data.includeImage ? imageId : null})
        ON CONFLICT (content_id) DO UPDATE SET revision=excluded.revision,section=excluded.section,
          metadata=excluded.metadata,image_id=excluded.image_id`)
      await tx.execute(sql`UPDATE content_items SET status='published',updated_at=clock_timestamp() WHERE id=${id}`)
      return { status: 'published' }
    })
  }

  async function save(input: unknown, id?: string) {
    const data: Draft & { revision?: number; version?: string } = id
      ? fields.extend({ revision: base.revision, version: base.version.optional() }).parse(input)
      : fields.parse(input)
    if (id) z.uuid().parse(id)
    const { title, type, status, summary, body, tags, links } = data
    if (!id && status === 'published') throw new ArchiveError(400, 'Publication requires explicit approval.')
    const snapshot: Draft = { title, type, status, summary, body, tags, links }
    if (type === 'post') {
      snapshot.cover = data.cover
      const ids = new Set(await inlineImages(body))
      if (data.cover) ids.add(data.cover.id)
      if (ids.size) {
        const images = await db.execute(sql`SELECT id FROM assets WHERE id IN
          (SELECT jsonb_array_elements_text(${JSON.stringify([...ids])}::jsonb)::uuid)`)
        if (images.rows.length !== ids.size) throw new ArchiveError(400, 'An article image is missing. Upload it again.')
      }
    }
    return db.transaction(async tx => {
      const result = await tx.execute<{ id: string; revision: number }>(
        id && 'revision' in data
          ? sql`UPDATE content_items SET title=${title}, type=${type}, status=${status},
              summary=${summary}, body=${body}, updated_at=now(), revision=revision+1
              WHERE id=${id} AND revision=${data.revision}
                ${data.version ? sql`AND updated_at::text=${data.version}` : sql``}
                AND (${status} <> 'published' OR status='published')
                AND (type=${type} OR NOT EXISTS (SELECT 1 FROM publications WHERE content_id=${id}))
              RETURNING id, revision`
          : sql`INSERT INTO content_items (title,type,status,summary,body)
              VALUES (${title},${type},${status},${summary},${body}) RETURNING id, revision`)
      const saved = result.rows[0]
      if (!saved) throw new ArchiveError(409, 'Record changed elsewhere. Reload before saving.')
      await tx.execute(sql`DELETE FROM content_tags WHERE content_id=${saved.id}`)
      await tx.execute(sql`DELETE FROM content_relations WHERE source_id=${saved.id}`)
      if (tags.length) {
        const names = sql`jsonb_array_elements_text(${JSON.stringify(tags)}::jsonb)`
        await tx.execute(sql`INSERT INTO tags(name) SELECT * FROM ${names} ORDER BY 1 ON CONFLICT DO NOTHING`)
        await tx.execute(sql`INSERT INTO content_tags SELECT ${saved.id}, id FROM tags
          WHERE name IN (SELECT * FROM ${names})`)
      }
      if (links.length) {
        await tx.execute(sql`INSERT INTO content_relations SELECT ${saved.id}, target, kind
          FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS l(target uuid, kind text)`)
      }
      await tx.execute(sql`INSERT INTO content_revisions(content_id, revision, snapshot)
        VALUES (${saved.id}, ${saved.revision}, ${JSON.stringify(snapshot)}::jsonb)`)
      return { ...snapshot, ...saved }
    })
  }

  async function remove(id: string, input: unknown) {
    z.uuid().parse(id)
    const parsed = z.strictObject({
      ...base, title: z.string().min(1), confirmed: z.literal(true),
    }).safeParse(input)
    if (!parsed.success) throw new ArchiveError(400, 'Confirm permanent deletion and enter the exact title.')
    const { title, revision, version } = parsed.data
    return db.transaction(async tx => {
      const { rows } = await tx.execute<{ title: string; status: string; revision: number; version: string }>(sql`
        SELECT title, status, revision, updated_at::text AS version
        FROM content_items WHERE id=${id} FOR UPDATE`)
      const record = rows[0]
      if (!record) throw new ArchiveError(404, 'Record not found.')
      if (record.version !== version || record.revision !== revision) {
        throw new ArchiveError(409, 'Record changed elsewhere. Reload before deleting.')
      }
      if (record.status !== 'archived') throw new ArchiveError(409, 'Archive this record before deleting it.')
      if (record.title !== title) throw new ArchiveError(400, 'The title does not match.')
      const incoming = await tx.execute(sql`SELECT 1 FROM content_relations WHERE target_id=${id} LIMIT 1`)
      if (incoming.rows.length) throw new ArchiveError(409, 'Remove incoming links from other records first.')

      // Keep only the source identity so rerunning the importer cannot recreate this record.
      await tx.execute(sql`UPDATE sanity_imports SET source='{"deleted":true}'::jsonb, content_id=NULL
        WHERE content_id=${id}`)
      await tx.execute(sql`DELETE FROM publications WHERE content_id=${id}`)
      await tx.execute(sql`DELETE FROM content_tags WHERE content_id=${id}`)
      await tx.execute(sql`DELETE FROM content_relations WHERE source_id=${id}`)
      const deleted = await tx.execute(sql`DELETE FROM content_revisions WHERE content_id=${id}`)
      await tx.execute(sql`DELETE FROM content_items WHERE id=${id}`)
      return { revisionsDeleted: deleted.rowCount }
    })
  }

  return { list, read, save, publish, remove }
}
