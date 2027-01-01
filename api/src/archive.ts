import { sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/node-postgres'
import { Pool } from 'pg'
import { z } from 'zod'
import { imagePath, listLimit, projectSections, relations, slugify, stagedPublication, statuses, types,
  type Card, type Detail, type Draft, type Publication, type PublicationSettings } from './model'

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

const github = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/?$/
const demo = z.url({ protocol: /^https$/ }).max(2048).refine(url => {
  const { username, password } = new URL(url)
  return !username && !password
})
const blank = z.literal('')
const staged = z.strictObject({
  slug: z.string().max(120).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).or(blank),
  includeImage: z.boolean(),
  publishedAt: z.iso.datetime({ offset: true }).nullable(),
  displayOrder: z.number().int().min(-100000).max(100000).nullable(),
  section: z.enum(projectSections).optional(),
  liveUrl: demo.or(blank).optional(),
  githubUrl: z.string().regex(github).or(blank).optional(),
  author: z.string().trim().max(120).optional(),
  categories: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
  publicTags: z.array(z.string().max(60)).max(50).optional(),
  featured: z.boolean().optional(),
  seoTitle: z.string().trim().max(300).optional(),
  seoDescription: z.string().trim().max(2000).optional(),
})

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
  publication: staged.optional(),
})
const filters = z.object({
  q: z.string().trim().max(300).default(''),
  type: z.enum(types).optional(),
  status: z.enum(statuses).optional(),
  tags: z.string().max(3000).default('')
    .transform(tags => [...new Set(tags.split(',').map(t => t.trim().toLowerCase()).filter(Boolean))]),
})

const base = { revision: z.number().int().positive(), version: z.string().min(1) }
const publicationRequest = z.strictObject({ ...base, action: z.enum(['publish', 'unpublish']) })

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
    const { q, type, status, tags } = filters.parse(Object.fromEntries(query))
    // Also match words that are still being typed.
    const words = q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
    const search = sql`(websearch_to_tsquery('simple', ${q}) || to_tsquery('simple', ${words.map(w => `'${w}':*`).join(' & ')}))`
    const { rows } = await db.execute<Record<string, unknown> & Card & { total?: number }>(sql`
      SELECT c.id, c.title, c.type, c.status, left(c.summary, 200) AS summary, c.updated_at AS "updatedAt",
        ARRAY(SELECT t.name FROM content_tags ct JOIN tags t ON t.id = ct.tag_id
          WHERE ct.content_id = c.id ORDER BY t.name) AS tags,
        count(*) OVER ()::int AS total
      FROM content_items c
      WHERE true
        ${words.length ? sql`AND search_vector @@ ${search}` : sql``}
        ${type ? sql`AND type = ${type}` : sql``}
        ${status ? sql`AND status = ${status}` : sql``}
        ${tags.length ? sql`AND ${tags.length} = (SELECT count(*) FROM content_tags ct JOIN tags t ON t.id = ct.tag_id
          WHERE ct.content_id = c.id AND t.name IN (SELECT jsonb_array_elements_text(${JSON.stringify(tags)}::jsonb)))` : sql``}
      ORDER BY array_position(${`{${types.join(',')}}`}::text[], c.type),
        ${words.length ? sql`ts_rank(search_vector, ${search}) DESC,` : sql``} updated_at DESC, id
      LIMIT ${listLimit}`)
    const total = rows[0]?.total ?? 0
    for (const row of rows) delete row.total
    return { items: rows, total }
  }

  async function tags() {
    const { rows } = await db.execute<{ name: string; count: number }>(sql`
      SELECT t.name, count(*)::int AS count FROM tags t JOIN content_tags ct ON ct.tag_id = t.id
      GROUP BY t.name ORDER BY count DESC, t.name`)
    return rows
  }

  async function read(id: string, revision?: string) {
    z.uuid().parse(id)
    const version = revision === undefined ? sql`c.revision` : sql`${z.coerce.number().int().positive().parse(revision)}`
    const { rows } = await db.execute<Detail & Record<string, unknown>>(sql`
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
    const { item, publication } = rows[0]
    if (publication) {
      item.publication ??= stagedPublication(publication)
      if (item.cover === undefined && publication.imageId) {
        item.cover = { id: publication.imageId, alt: publication.metadata.alt ?? '' }
      }
    }
    return rows[0]
  }

  async function publish(id: string, input: unknown) {
    z.uuid().parse(id)
    const parsed = publicationRequest.safeParse(input)
    if (!parsed.success) throw new ArchiveError(400, 'Reload the record and review it again.')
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
      const post = item.type === 'post'
      if (item.status === 'archived' || (!post && item.type !== 'project')) {
        throw new ArchiveError(400, 'Only active posts and projects can be published.')
      }
      if (!item.summary.trim() || (post && !item.body.trim())) {
        throw new ArchiveError(400, 'A summary is required, and posts must have a body.')
      }
      const settings: PublicationSettings = item.publication ?? (previous ? stagedPublication(previous)
        : { slug: '', includeImage: true, publishedAt: null, displayOrder: null })
      // A public URL never changes once it has been reserved.
      const slug = previous?.slug ?? (settings.slug || slugify(item.title))
      if (!slug) throw new ArchiveError(400, 'Add a public slug in Publication details.')
      const cover = item.cover !== undefined ? item.cover
        : previous?.imageId ? { id: previous.imageId, alt: previous.metadata.alt ?? '' } : null
      const imageId = settings.includeImage && cover ? cover.id : null

      const kind = settings.section ?? 'upcoming'
      const section = post ? 'post' : kind === 'upcoming' ? 'upcoming' : 'project'
      const metadata: Record<string, unknown> = { alt: cover?.alt }
      if (post) {
        const tags = settings.publicTags ?? []
        if (tags.some(tag => !item.tags.includes(tag))) throw new ArchiveError(400, 'Choose public tags from the saved post.')
        const categories = (settings.categories ?? []).map(title => {
          const existing = previous?.metadata.categories?.find(c => c.title === title)
          if (existing) return existing
          const key = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
          if (!key) throw new ArchiveError(400, 'A category needs a letter or number.')
          return { title, slug: key, _id: key }
        })
        Object.assign(metadata, previous?.section === 'post' ? previous.metadata : {}, {
          alt: imageId ? cover?.alt : undefined,
          inlineImages: await inlineImages(item.body),
          author: settings.author ?? '', featured: !!settings.featured, tags, categories,
          seoTitle: settings.seoTitle || undefined, seoDescription: settings.seoDescription || undefined,
          updatedAt: previous ? new Date().toISOString() : undefined,
        })
      } else if (kind === 'cloud') {
        if (!settings.liveUrl) throw new ArchiveError(400, 'Add an HTTPS demo URL in Publication details.')
        Object.assign(metadata, { projectType: kind, liveUrl: new URL(settings.liveUrl).href })
      } else if (kind === 'repo') {
        if (!settings.githubUrl) throw new ArchiveError(400, 'Add a GitHub repository URL in Publication details.')
        Object.assign(metadata, { projectType: kind, githubUrl: settings.githubUrl.replace(/\/$/, '') })
      }
      await tx.execute(sql`
        INSERT INTO publications(content_id,revision,section,slug,published_at,display_order,metadata,image_id)
        VALUES (${id},${data.revision},${section},${slug},
          coalesce(${settings.publishedAt ?? previous?.publishedAt ?? null}::timestamptz, now()),
          ${settings.displayOrder},${JSON.stringify(metadata)},${imageId})
        ON CONFLICT (content_id) DO UPDATE SET revision=excluded.revision,section=excluded.section,
          published_at=excluded.published_at,display_order=excluded.display_order,
          metadata=excluded.metadata,image_id=excluded.image_id`)
      await tx.execute(sql`UPDATE content_items SET status='published',updated_at=clock_timestamp() WHERE id=${id}`)
      return { status: 'published' }
    })
  }

  async function save(input: unknown, id?: string) {
    const parsed = (id ? fields.extend({ revision: base.revision, version: base.version.optional() }) : fields).safeParse(input)
    if (!parsed.success) {
      if (parsed.error.issues.some(issue => issue.path[0] === 'publication')) {
        throw new ArchiveError(400, 'Check the publication details. Demo URLs must use HTTPS, repository URLs look like ' +
          'https://github.com/owner/repository, and slugs use lowercase letters, numbers and hyphens.')
      }
      throw parsed.error
    }
    const data: Draft & { revision?: number; version?: string } = parsed.data
    if (id) z.uuid().parse(id)
    const { title, type, status, summary, body, tags, links } = data
    if (!id && status === 'published') throw new ArchiveError(400, 'Publication requires explicit approval.')
    const snapshot: Draft = { title, type, status, summary, body, tags, links }
    if (type === 'post' || type === 'project') {
      const post = type === 'post'
      snapshot.cover = data.cover
      if (data.publication) {
        const { slug, includeImage, publishedAt, displayOrder, section, liveUrl, githubUrl, ...article } = data.publication
        if (post && article.publicTags?.some(tag => !tags.includes(tag))) {
          throw new ArchiveError(400, "Choose public tags from the record's tags.")
        }
        snapshot.publication = { slug, includeImage, publishedAt, displayOrder,
          ...(post ? article : { section, liveUrl, githubUrl }) }
      }
      // Project notes are never public, so only posts track inline images.
      const ids = new Set(post ? await inlineImages(body) : [])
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

  return { list, tags, read, save, publish, remove }
}
