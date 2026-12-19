import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'TEAM_')
  const port = env.TEAM_FRONTEND_PORT ? Number(env.TEAM_FRONTEND_PORT) : undefined
  if (port !== undefined && (!Number.isInteger(port) || port < 1 || port > 65535)) {
    throw new Error('TEAM_FRONTEND_PORT must be a TCP port between 1 and 65535')
  }

  return {
    plugins: [react()],
    server: {
      port,
      strictPort: port !== undefined,
      proxy: {
        '/api': { target: env.TEAM_API_TARGET ?? 'http://localhost:5080', changeOrigin: true },
      },
    },
  }
})
