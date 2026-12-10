import { defineConfig } from 'vite';

// GitHub Pages project site lives at /wanjuan-labyrinth/
import { execSync } from 'node:child_process';

function buildId(): string {
  let sha = 'local';
  try { sha = execSync('git rev-parse --short HEAD').toString().trim(); } catch { /* no git */ }
  return `${sha}-${new Date().toISOString().slice(0, 16).replace('T', ' ')}Z`;
}

export default defineConfig({
  plugins: [{ name: 'build-id', transformIndexHtml: (html: string) => html.replace('__BUILD_ID__', buildId()) }],
  base: '/wanjuan-labyrinth/',
  build: { chunkSizeWarningLimit: 2000 },
  preview: { port: 4173, strictPort: false },
});
