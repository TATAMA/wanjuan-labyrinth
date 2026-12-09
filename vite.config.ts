import { defineConfig } from 'vite';

// GitHub Pages project site lives at /wanjuan-labyrinth/
export default defineConfig({
  base: '/wanjuan-labyrinth/',
  build: { chunkSizeWarningLimit: 2000 },
  preview: { port: 4173, strictPort: false },
});
