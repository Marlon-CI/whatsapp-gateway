import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  base: '/app/',
  plugins: [react()],
  build: { outDir: 'dist', emptyOutDir: true },
  server: {
    port: 5173,
    // In development the API runs on :3000.
    proxy: Object.fromEntries(['/v1', '/admin', '/auth'].map((p) => [p, 'http://localhost:3000'])),
  },
});
