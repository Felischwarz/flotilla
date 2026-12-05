import path from 'node:path';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const server = `http://127.0.0.1:${process.env.FLOTILLA_PORT || 4823}`;

export default defineConfig({
  root: 'src/client',
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src/client') } },
  build: { outDir: '../../dist/public', emptyOutDir: true },
  server: {
    /* `bun run dev` serves the page with hot reload and hands the API and the
       terminal socket to a running flotilla. The server only answers its own
       page, so the proxy presents itself as that page. */
    proxy: Object.fromEntries(['/api', '/pty'].map((p) => [p, {
      target: server, ws: true, changeOrigin: true,
      configure: (proxy: { on: (ev: string, fn: (req: { setHeader: (k: string, v: string) => void }) => void) => void }) => {
        for (const ev of ['proxyReq', 'proxyReqWs']) proxy.on(ev, (req) => req.setHeader('origin', server));
      },
    }])),
  },
});
