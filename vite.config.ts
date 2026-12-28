import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Relative base so the built assets load from the Android WebView's local server.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 3000,
  },
  preview: {
    host: '0.0.0.0',
    port: 3000,
  },
});
