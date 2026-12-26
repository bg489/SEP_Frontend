import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { flow3Worker } from './scripts/flow3Worker.ts'

const { ASX_LOCAL_API_PORT } = loadEnv('development', process.cwd(), 'ASX_LOCAL_API_PORT')
if (ASX_LOCAL_API_PORT && (!/^\d{1,5}$/.test(ASX_LOCAL_API_PORT) || Number(ASX_LOCAL_API_PORT) < 1 || Number(ASX_LOCAL_API_PORT) > 65535))
  throw new Error('Invalid ASX_LOCAL_API_PORT.')
const target = process.env.TEAM_API_TARGET ?? (ASX_LOCAL_API_PORT ? 'http://127.0.0.1:' + ASX_LOCAL_API_PORT : 'http://localhost:5080')
export default defineConfig({
  plugins: [react(), flow3Worker(target)],
  server: {
    proxy: {
      '/api': { target, changeOrigin: true },
    },
  },
})
