import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import componentExplorer from '../runtime/vite-plugin.mjs';
import { fileURLToPath } from 'node:url';
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [componentExplorer(), react()],
  server: { port: 5173, strictPort: true, host: 'localhost' }
});
