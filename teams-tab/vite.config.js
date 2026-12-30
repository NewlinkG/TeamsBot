import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/api/tabs/',
  // El build se commitea: lo sirve la función api-tabs.
  build: { outDir: '../tabs-portal', emptyOutDir: true },
});
