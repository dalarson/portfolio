import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions'
import type { Pool } from 'pg'
import { z } from 'zod'
import { database } from './handler'
import { mediaStore } from './media'

interface Category {
  _id: string
  title: string
  slug: string
  displayOrder?: number
}

interface Article {
  _id: string
  title: string
  slug: string
  categories: Category[]
  featured: boolean
  tags: string[]
  body?: string
}

export async function published(db: Pool, section: string, key: string | undefined, query: URLSearchParams) {
  if (section === 'projects' && !key) {
    const { rows } = await db.query(`
      SELECT content_id AS "_id", section, title, summary AS description,
        metadata->>'projectType' AS "projectType",
        CASE WHEN metadata->>'projectType' = 'cloud' THEN metadata->>'liveUrl' END AS "liveUrl",
        CASE WHEN metadata->>'projectType' = 'repo' THEN metadata->>'githubUrl' END AS "githubUrl",
        CASE WHEN image_id IS NOT NULL THEN json_build_object(
          'url', '/api/public/media/' || image_id, 'alt', metadata->>'alt') END AS image
      FROM public_content WHERE section IN ('project','upcoming')
      ORDER BY display_order NULLS LAST, published_at, content_id`)
    return { projects: rows.filter(r => r.section === 'project'), upcoming: rows.filter(r => r.section === 'upcoming') }
  }
  if (section !== 'posts') return null
  const page = Number(query.get('page') ?? 0)
  if (!Number.isSafeInteger(page) || page < 0 || page > 100000) return null
  const { rows } = await db.query<Article>(`
    SELECT content_id AS "_id", title, slug, summary AS excerpt, published_at AS "publishedAt",
      metadata->'categories' AS categories, metadata->'featured' AS featured,
      metadata->>'updatedAt' AS "updatedAt", metadata->'tags' AS tags,
      CASE WHEN image_id IS NOT NULL THEN json_build_object(
        'url', '/api/public/media/' || image_id, 'alt', metadata->>'alt') END AS "coverImage",
      greatest(1, round(cardinality(regexp_split_to_array(body, '\\s+')) / 220.0)) AS "readingMinutes",
      CASE WHEN slug=$1 THEN body END AS body,
      CASE WHEN slug=$1 THEN metadata->>'author' END AS author,
      CASE WHEN slug=$1 THEN metadata->>'seoTitle' END AS "seoTitle",
      CASE WHEN slug=$1 THEN metadata->>'seoDescription' END AS "seoDescription"
    FROM public_content WHERE section='post' ORDER BY published_at DESC, content_id DESC`, [key ?? null])
  if (key) {
    const index = rows.findIndex(row => row.slug === key)
    if (index < 0) return null
    const post = rows[index]
    const neighbor = (row?: Article) => row ? { title: row.title, slug: row.slug } : null
    const related = rows.filter(row => row !== post &&
      (row.categories.some(c => post.categories.some(p => p._id === c._id)) ||
        row.tags.some(t => post.tags.includes(t)))).slice(0, 3)
    return { ...post, previous: neighbor(rows[index + 1]), next: neighbor(rows[index - 1]), related }
  }
  const category = query.get('category')
  const filtered = category ? rows.filter(row => row.categories.some(c => c.slug === category)) : rows
  const categories = new Map(rows.flatMap(row => row.categories.map(c => [c._id, c] as const)))
  return {
    posts: filtered.slice(page * 9, page * 9 + 9), total: filtered.length,
    featured: rows.find(row => row.featured) ?? null,
    categories: [...categories.values()].sort((a, b) =>
      (a.displayOrder ?? 99999) - (b.displayOrder ?? 99999) || a.title.localeCompare(b.title)),
  }
}

export async function publicHandler(req: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const { section, key } = req.params
  const headers = { 'Cache-Control': 'no-store' }
  const missing = { headers, status: 404, jsonBody: { error: 'Not found.' } }
  if (req.method !== 'GET') return { headers, status: 405 }
  try {
    if (section === 'media') {
      if (!z.uuid().safeParse(key).success) return missing
      const { rows } = await database().query(`
        SELECT a.object_key, a.sha256 FROM public_content p JOIN assets a ON a.id=p.image_id
        WHERE p.image_id=$1 AND a.mime_type='image/jpeg' LIMIT 1`, [key])
      if (!rows.length) return missing
      const body = await mediaStore().read(rows[0].object_key, rows[0].sha256)
      return { headers: { ...headers, 'Content-Type': 'image/jpeg', 'X-Content-Type-Options': 'nosniff' }, body }
    }
    const jsonBody = await published(database(), section, key, req.query)
    return jsonBody ? { headers, jsonBody } : missing
  } catch (error) {
    context.error('Public archive unavailable', error instanceof Error ? error.name : 'Unknown error')
    return { headers, status: 503, jsonBody: { error: 'Public content unavailable.' } }
  }
}
