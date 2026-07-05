import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// GitHub Pages serves under /casetracker/ (default). Any other host can
// build with DEPLOY_BASE=/ — Supabase's redirect OAuth works from any origin
// you allow-list, so there's no auth reason to prefer one host.
export default defineConfig({
  base: process.env.DEPLOY_BASE || '/casetracker/',
  plugins: [react()],
  server: {
    port: 5173,
    open: true
  }
})
