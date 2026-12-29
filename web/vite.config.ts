import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

let buildCommit = 'dev';
try {
  buildCommit =
    execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] })
      .toString()
      .trim() || 'dev';
} catch {
  /* keep dev */
}

const port = Number(process.env.VITE_PORT || 5173);
const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8788';

export default defineConfig({
  define: { __MOVIFY_BUILD__: JSON.stringify(buildCommit) },
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    proxy: {
      '/api': {
        target: apiTarget,
        changeOrigin: false,
      },
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4173,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
