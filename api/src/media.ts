import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import type { Pool } from 'pg'
import sharp from 'sharp'
import { imageLimit, imageTypes } from './model'

export async function uploadImage(db: Pool, bytes: Buffer, mime: string) {
  if (bytes.length > imageLimit) return { status: 413, jsonBody: { error: 'Images must be 5 MB or smaller.' } }
  const invalid = { status: 400, jsonBody: { error: 'Choose a valid still JPEG, PNG or WebP under 40 megapixels.' } }
  if (!bytes.length || !imageTypes.includes(mime)) return invalid
  let body: Buffer
  try {
    const image = sharp(bytes, { limitInputPixels: 40000000 })
    const info = await image.metadata()
    if (`image/${info.format}` !== mime || (info.pages ?? 1) > 1) return invalid
    // Normalize orientation and strip metadata (including GPS) before storing.
    body = await image.rotate().resize(2560, 2560, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 88 }).toBuffer()
  } catch {
    return invalid
  }
  const hash = createHash('sha256').update(body).digest('hex')
  const key = `posts/${hash}.webp`
  const storage = mediaStore()
  await storage.client.send(new PutObjectCommand({
    Bucket: storage.bucket, Key: key, Body: body, ContentType: 'image/webp',
  }))
  await db.query(`INSERT INTO assets(object_key,mime_type,size_bytes,sha256)
    VALUES ($1,'image/webp',$2,$3) ON CONFLICT (sha256) DO NOTHING`, [key, body.length, hash])
  const { rows } = await db.query('SELECT id FROM assets WHERE sha256=$1', [hash])
  return { status: 201, jsonBody: { id: rows[0].id } }
}

export async function readImage(db: Pool, id: string, preview: boolean) {
  const { rows } = await db.query(`SELECT object_key, sha256, mime_type FROM assets
    WHERE id=$1 AND ($2::boolean OR EXISTS (
      SELECT 1 FROM public_content WHERE image_id=$1 OR
        (section='post' AND metadata->'inlineImages' ? assets.id::text)
    ))`, [id, preview])
  const asset = rows[0]
  if (!asset || !imageTypes.includes(asset.mime_type)) return null
  const body = await mediaStore().read(asset.object_key, asset.sha256)
  return { headers: { 'Cache-Control': 'private, no-store', 'Content-Type': asset.mime_type,
    'X-Content-Type-Options': 'nosniff' }, body }
}

export function mediaStore() {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env
  if (!R2_ACCOUNT_ID || !/^[a-f0-9]{32}$/i.test(R2_ACCOUNT_ID) ||
      !R2_ACCESS_KEY_ID || !R2_SECRET_ACCESS_KEY || !R2_BUCKET_NAME) {
    throw new Error('R2 configuration missing or invalid.')
  }
  const client = new S3Client({
    region: 'auto',
    endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: R2_ACCESS_KEY_ID, secretAccessKey: R2_SECRET_ACCESS_KEY },
    requestChecksumCalculation: 'WHEN_REQUIRED',
  })
  async function read(key: string, hash: string) {
    const object = await client.send(new GetObjectCommand({ Bucket: R2_BUCKET_NAME, Key: key }))
    const bytes = await object.Body?.transformToByteArray()
    if (!bytes || createHash('sha256').update(bytes).digest('hex') !== hash) {
      throw new Error('Media checksum mismatch.')
    }
    return bytes
  }
  return { client, bucket: R2_BUCKET_NAME, read }
}
