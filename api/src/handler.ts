import type { HttpRequest, HttpResponseInit, InvocationContext } from '@azure/functions'
import { Pool } from 'pg'
import { z } from 'zod'
import { archive, ArchiveError } from './archive'
import { readImage, uploadImage } from './media'
import { imageTypes } from './model'

const principal = z.object({
  identityProvider: z.literal('github'),
  userId: z.string().min(1),
  userRoles: z.array(z.string()),
})

function isOwner(header: string | null) {
  if (!header || !process.env.ARCHIVE_OWNER_ID) return false
  try {
    const user = principal.parse(JSON.parse(Buffer.from(header, 'base64').toString('utf8')))
    return user.userId === process.env.ARCHIVE_OWNER_ID && user.userRoles.includes('owner')
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) return false
    throw error
  }
}

let pool: Pool | undefined
export function database() {
  if (!process.env.DATABASE_URL) throw new Error('Archive is not configured.')
  return pool ??= new Pool({
    connectionString: process.env.DATABASE_URL, max: 3, connectionTimeoutMillis: 5000, allowExitOnIdle: true,
  })
}

export async function handler(req: HttpRequest, context: InvocationContext): Promise<HttpResponseInit> {
  const headers = { 'Cache-Control': 'private, no-store' }
  const failure = (status: number, error: string) => ({ status, headers, jsonBody: { error } })
  if (!isOwner(req.headers.get('x-ms-client-principal'))) return failure(403, 'Owner sign-in required.')
  const { id, resource = 'records' } = req.params
  const media = resource === 'media'
  const tags = resource === 'tags'
  if (!media && !tags && resource !== 'records') return failure(404, 'Not found.')
  const mime = req.headers.get('content-type')?.split(';')[0] ?? ''
  if (media && req.method !== (id ? 'GET' : 'POST')) return failure(405, 'Method not allowed.')
  if (tags && (id || req.method !== 'GET')) return failure(405, 'Method not allowed.')
  if (req.method !== 'GET') {
    if (req.method !== 'POST' && !(id && ['PUT', 'DELETE'].includes(req.method))) return failure(405, 'Method not allowed.')
    if (!process.env.ARCHIVE_ORIGIN || req.headers.get('origin') !== process.env.ARCHIVE_ORIGIN) {
      return failure(403, 'Expected a same-origin request.')
    }
    if (media && !imageTypes.includes(mime)) return failure(415, 'Choose a JPEG, PNG or WebP image.')
    if (!media && mime !== 'application/json') return failure(403, 'Expected a JSON request.')
  }
  if (!process.env.DATABASE_URL) return failure(503, 'Archive is not configured.')
  try {
    if (media) {
      if (id) return await readImage(database(), z.uuid().parse(id), true) ?? failure(404, 'Image not found.')
      return { headers, ...await uploadImage(database(), Buffer.from(await req.arrayBuffer()), mime) }
    }
    const store = archive(database())
    if (tags) return { headers, jsonBody: await store.tags() }
    if (req.method === 'GET') {
      const jsonBody = id ? await store.read(id, req.query.get('revision') ?? undefined) : await store.list(req.query)
      return { headers, jsonBody }
    }
    if (id && req.method === 'DELETE') {
      const result = await store.remove(id, await req.json())
      context.log('Permanently deleted archive record', id, result.revisionsDeleted)
      return { headers, jsonBody: result }
    }
    if (id && req.method === 'POST') return { headers, jsonBody: await store.publish(id, await req.json()) }
    return { headers, jsonBody: await store.save(await req.json(), id) }
  } catch (error) {
    if (error instanceof ArchiveError) return failure(error.status, error.message)
    if (error instanceof SyntaxError || error instanceof z.ZodError) {
      return failure(400, 'Invalid archive fields. Check the title, tags, links and field lengths.')
    }
    const cause = error instanceof Error ? error.cause : undefined
    if (cause instanceof Error && 'code' in cause && cause.code === '23505' && id && req.method === 'POST') {
      return failure(409, 'That public slug is already reserved. Choose another.')
    }
    if (cause instanceof Error && 'code' in cause && ['23503', '23505', '23514'].includes(String(cause.code))) {
      return failure(409, 'Check for missing, duplicate or self-referencing links.')
    }
    context.error('Archive request failed', error instanceof Error ? error.name : 'Unknown error')
    return failure(500, 'Archive unavailable. Try again.')
  }
}
