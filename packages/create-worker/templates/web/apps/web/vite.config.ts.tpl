import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineWebViteConfig } from '@rexezuge/tooling/vite';

export default defineWebViteConfig({
  plugins: [react(), tailwindcss()],
  proxy: { '/user': { target: 'http://localhost:8787', changeOrigin: true } },
});
