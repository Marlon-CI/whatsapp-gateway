import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const root = fileURLToPath(new URL('.', import.meta.url));
const stamp = process.env.DEMO_STAMP ?? 'dev';

export default defineConfig({
  root,
  base: './',
  define: { __DEMO_STAMP__: JSON.stringify(stamp) },
  plugins: [
    react(),
    {
      name: 'demo-rewrites',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/web/src/')) return null;
        return code
          .replaceAll('window.location.reload()', '(window as any).__demoReload()')
          .replace(/"\/app\/([\w/.-]+\.(png|svg))"/g, (_m, f, ext) => JSON.stringify(`data:image/${ext === 'svg' ? 'svg+xml' : 'png'};base64,` + readFileSync(fileURLToPath(new URL(`../public/${f}`, import.meta.url))).toString('base64')));
      },
    },
  ],
  build: { outDir: '/home/user/demo/dist', emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, modulePreload: false, rollupOptions: { output: { inlineDynamicImports: true } } },
});
