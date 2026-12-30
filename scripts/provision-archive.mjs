import { parseArgs } from 'node:util'

const { values: { apply } } = parseArgs({ options: { apply: { type: 'boolean' } } })
const project = 'portfolio-archive'
const bucket = 'portfolio-archive-media'
const region = process.env.PRISMA_REGION || 'us-east-1'

function required(name) {
  const value = process.env[name]?.trim()
  if (!value) throw new Error(`Missing ${name}`)
  return value
}

function client(base, token) {
  return async (path, body) => {
    const method = body ? 'POST' : 'GET'
    const response = await fetch(base + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(30000),
    })
    if (!response.ok) {
      throw new Error(`${method} ${base}${path}: HTTP ${response.status} ${response.statusText}`)
    }
    return response.json()
  }
}

async function main() {
  const account = required('CLOUDFLARE_ACCOUNT_ID')
  if (!/^[a-f0-9]{32}$/i.test(account)) throw new Error('Invalid Cloudflare account ID.')
  const prisma = client('https://api.prisma.io/v1', required('PRISMA_SERVICE_TOKEN'))
  const r2 = client(`https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets`,
    required('CLOUDFLARE_API_TOKEN'))

  const projects = await prisma(`/projects?logicalId=${project}`)
  if (projects.pagination.hasMore || projects.data.length > 1) throw new Error('Ambiguous Prisma project.')
  const existing = projects.data[0]
  if (existing) {
    if (existing.logicalId !== project) throw new Error('Unexpected Prisma project.')
    const databases = await prisma(`/projects/${existing.id}/databases`)
    const database = databases.data.find(db => db.isDefault)
    if (!database || database.status !== 'ready') {
      throw new Error(`Default database is ${database?.status ?? 'missing'}. Check Prisma Console before retrying.`)
    }
    console.log(`Found Prisma database ${database.id} in project ${existing.id}.`)
  } else {
    console.log(`Plan: create Prisma project ${project} with PostgreSQL in ${region}.`)
  }

  const listing = await r2(`?name_contains=${bucket}`)
  if (!listing.success || listing.result_info?.cursor) throw new Error('Cannot confirm R2 bucket inventory.')
  const found = listing.result.buckets.find(entry => entry.name === bucket)
  if (found) {
    const managed = await r2(`/${bucket}/domains/managed`)
    const custom = await r2(`/${bucket}/domains/custom`)
    if (!managed.success || !custom.success || managed.result.enabled !== false ||
        custom.result.domains.some(domain => domain.enabled !== false) || found.storage_class !== 'Standard') {
      throw new Error(`Cannot confirm ${bucket} is private Standard storage. Check Cloudflare before proceeding.`)
    }
    console.log(`Found private R2 bucket ${bucket}.`)
  } else {
    console.log(`Plan: create private R2 Standard bucket ${bucket} in account ${account}.`)
  }
  if (!apply) return console.log('Preview only. Use --apply to create missing resources.')

  if (!existing) {
    const { data } = await prisma('/projects', { name: project, logicalId: project, region, createDatabase: true })
    if (!data?.database?.id) throw new Error('Database creation not confirmed. Check Prisma Console.')
    console.log(`Created Prisma project ${data.id}, database ${data.database.id} (${data.database.status}).`)
  }
  if (!found) {
    const created = await r2('', { name: bucket, storageClass: 'Standard' })
    if (!created.success || created.result?.name !== bucket) throw new Error('Bucket creation not confirmed. Check Cloudflare.')
    console.log(`Created private R2 bucket ${bucket}.`)
  }
}

main().catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
