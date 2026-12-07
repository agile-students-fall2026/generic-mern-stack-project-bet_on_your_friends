import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import tailwindcss from '@tailwindcss/vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    // forward every /api request, including uploaded images, from the front-end to the back-end
    proxy: {
      '/api': 'http://localhost:3000'
    }
  }
})