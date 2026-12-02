import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'

// Single source of truth for the app version: the root package.json
const appVersion: string = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8')).version

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(appVersion),
  },
  base: '/',
  build: {
    // Faster minification with esbuild instead of terser
    minify: 'esbuild',
    // Disable sourcemaps in production for smaller bundle
    sourcemap: false,
    // Optimize chunk sizes
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor': ['react', 'react-dom'],
          'ui': ['lucide-react', 'react-hot-toast'],
        },
      },
    },
    // Show detailed build info
    reportCompressedSize: false,
    // Increase chunk warning limit (32 component files)
    chunkSizeWarningLimit: 600,
    // Faster CSS processing
    cssCodeSplit: true,
    cssMinify: 'esbuild',
  },
  // Environment variable prefix
  envPrefix: 'VITE_',
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      },
      '/env-config.js': {
        target: 'http://localhost:3001',
        changeOrigin: true,
      }
    }
  }
})
