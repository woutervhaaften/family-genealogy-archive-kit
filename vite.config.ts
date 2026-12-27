import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/',
  build: {
    outDir: 'dist',
    sourcemap: false,
    target: 'es2022',
    cssCodeSplit: true,
    chunkSizeWarningLimit: 1050,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/')
          ) {
            return 'vendor-react';
          }
          if (id.includes('/node_modules/maplibre-gl/')) {
            return 'vendor-maplibre';
          }
          if (id.includes('/node_modules/lucide-react/')) {
            return 'vendor-lucide';
          }
          if (id.includes('/node_modules/posthog-js/')) {
            return 'vendor-posthog';
          }
          if (
            id.includes('/node_modules/world-atlas/') ||
            id.includes('/node_modules/topojson-client/')
          ) {
            return 'vendor-geo';
          }
          if (
            id.includes('/node_modules/d3') ||
            id.includes('/node_modules/internmap/') ||
            id.includes('/node_modules/delaunator/') ||
            id.includes('/node_modules/robust-predicates/')
          ) {
            return 'vendor-d3';
          }
          return undefined;
        },
      },
    },
  },
});
