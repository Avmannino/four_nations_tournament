
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const page = (file) => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
  },
  build: {
    rolldownOptions: {
      // Two pages: the main site and the waiver with its signing form.
      input: { main: page('./index.html'), waiver: page('./waiver.html') },
    },
  },
});
