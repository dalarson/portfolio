const { randomBytes } = require('node:crypto')
const { HttpRequest, InvocationContext } = require('@azure/functions')

// Vite only. The deployed Function still receives its identity from Azure.
exports.localArchive = function localArchive(databaseUrl, loadHandler = async isPublic =>
  isPublic ? require('./dist/public').publicHandler : require('./dist/handler').handler) {
  if (databaseUrl) process.env.DATABASE_URL = databaseUrl
  process.env.ARCHIVE_OWNER_ID = 'local-owner'
  const principal = Buffer.from(JSON.stringify({
    identityProvider: 'github', userId: 'local-owner', userRoles: ['owner'],
  })).toString('base64')
  const sessions = new Set()

  return function middleware(req, res, next) {
    const url = new URL(req.url, 'http://localhost')
    const match = /^\/api\/archive\/(records|media|tags)(?:\/([^/]+))?\/?$/.exec(url.pathname)
    const publicRoute = /^\/api\/public\/(projects|posts|media)(?:\/([^/]+))?\/?$/.exec(url.pathname)
    const login = url.pathname === '/.auth/login/github'
    const logout = url.pathname === '/.auth/logout'
    const me = url.pathname === '/.auth/me'
    if (!match && !publicRoute && !login && !logout && !me) return next()

    res.setHeader('Cache-Control', 'private, no-store')
    const port = req.socket.localPort
    const origin = `http://${req.headers.host}`
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    if (!local || ![`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`].includes(req.headers.host) ||
        (req.headers.origin && req.headers.origin !== origin) ||
        (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) {
      return res.writeHead(403).end()
    }

    const session = req.headers.cookie?.match(/(?:^|;\s*)archive_dev=([a-f0-9]+)/)?.[1]
    if (login || logout) {
      if (req.method !== 'POST' || req.headers.origin !== origin) return res.writeHead(403).end()
      sessions.delete(session)
      const token = login ? randomBytes(32).toString('hex') : ''
      if (login) sessions.add(token)
      res.setHeader('Set-Cookie', `archive_dev=${token}; HttpOnly; SameSite=Strict; Path=/${logout ? '; Max-Age=0' : ''}`)
      return res.writeHead(303, { Location: login ? '/admin' : '/' }).end()
    }
    if (me) {
      const clientPrincipal = sessions.has(session)
        ? { identityProvider: 'github', userId: 'local-owner', userDetails: 'local-owner', userRoles: ['anonymous', 'authenticated', 'owner'] }
        : null
      return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ clientPrincipal }))
    }
    if (!publicRoute && !sessions.has(session)) return res.writeHead(401).end()
    serve().catch(next)

    async function serve() {
      const chunks = []
      let size = 0
      for await (const chunk of req) {
        size += chunk.length
        if (size > (match?.[1] === 'media' ? 5 : 4) * 1024 * 1024) return res.writeHead(413).end()
        chunks.push(chunk)
      }
      const request = new HttpRequest({
        method: req.method,
        url: origin + req.url,
        query: Object.fromEntries(url.searchParams),
        params: publicRoute ? { section: publicRoute[1], key: publicRoute[2] } : { resource: match[1], id: match[2] },
        headers: {
          'x-ms-client-principal': principal,
          'content-type': req.headers['content-type'] ?? '',
          origin: req.headers.origin ?? '',
        },
        body: size ? { bytes: Buffer.concat(chunks) } : undefined,
      })
      process.env.ARCHIVE_ORIGIN = origin
      const handler = await loadHandler(!!publicRoute)
      const result = await handler(request, new InvocationContext())
      if (result.body) {
        res.writeHead(result.status ?? 200, result.headers)
        return res.end(result.body)
      }
      res.writeHead(result.status ?? 200, { 'Content-Type': 'application/json', ...result.headers })
      res.end(JSON.stringify(result.jsonBody))
    }
  }
}
