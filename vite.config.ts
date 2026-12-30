import { createRequire } from 'node:module'
import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    {
      name: 'local-archive-api',
      configureServer(server) {
        const { DATABASE_URL } = loadEnv(server.config.mode, server.config.root, 'DATABASE_URL')
        Object.assign(process.env, loadEnv(server.config.mode, server.config.root, 'R2_'))
        const require = createRequire(import.meta.url)
        delete require.cache[require.resolve('./api/dev.cjs')]
        const { localArchive } = require('./api/dev.cjs')
        server.middlewares.use(localArchive(DATABASE_URL, async (isPublic: boolean) => isPublic
          ? (await server.ssrLoadModule('/api/src/public.ts')).publicHandler
          : (await server.ssrLoadModule('/api/src/handler.ts')).handler))
      },
    },
  ],
})
