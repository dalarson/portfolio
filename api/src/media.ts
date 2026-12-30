import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'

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
