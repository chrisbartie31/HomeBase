import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

const api = 'http://localhost:5293'

export default defineConfig({
  plugins: [react()],
  server: {
    // In development, API and SignalR calls are passed to the .NET server.
    proxy: {
      '/api': api,
      '/hubs': { target: api, ws: true },
    },
  },
  test: {
    environment: 'jsdom',
  },
})
