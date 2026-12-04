import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

// The dev server proxies API + WebSocket traffic to the FastAPI backend,
// so the frontend only ever uses relative URLs.
// Set VITE_BACKEND_URL in frontend/.env (or the shell) to point at another backend.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const backend = (env.VITE_BACKEND_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '')

  return {
    plugins: [react()],
    server: {
      port: 5173,
      proxy: {
        '/api': { target: backend, changeOrigin: true },
        '/ws': { target: backend.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
        '/docs': { target: backend, changeOrigin: true },
        '/openapi.json': { target: backend, changeOrigin: true },
      },
    },
  }
})
