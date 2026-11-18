import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';

export default defineConfig(({ command, mode, isPreview }) => ({
  plugins: [react(), tailwindcss()],
  define: {
    __SAFENEST_APPCHECK_DEBUG_TOKEN__: JSON.stringify(command === 'serve' && !isPreview
      ? loadEnv(mode, fileURLToPath(new URL('.', import.meta.url)), 'SAFENEST_').SAFENEST_APPCHECK_DEBUG_TOKEN?.trim() || ''
      : ''),
  },
  build: { rollupOptions: { input: {
    index: fileURLToPath(new URL('./index.html', import.meta.url)),
    local: fileURLToPath(new URL('./local.html', import.meta.url)),
    cloud: fileURLToPath(new URL('./cloud.html', import.meta.url)),
    check: fileURLToPath(new URL('./check.html', import.meta.url)),
    planTransport: fileURLToPath(new URL('./plan-transport.html', import.meta.url)),
  } } },
}));
