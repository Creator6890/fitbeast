import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// VITE_BASE is set to /<repo>/ when deploying to GitHub Pages project sites.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 900 },
  test: { environment: 'node', include: ['tests/**/*.test.ts'] },
});
