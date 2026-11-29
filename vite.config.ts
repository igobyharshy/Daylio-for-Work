import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Ontrack',
        short_name: 'Ontrack',
        description: 'Promise a time. Keep it. Learn when you don’t.',
        theme_color: '#6750A4',
        background_color: '#F8F9FF',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html', globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        // the icon pickers' data (4,000+ icons, every emoji) is big and rarely needed: fetched on first use, then cached
        globIgnores: ['**/mdIcons-*.js', '**/emoji-*.js'],
        runtimeCaching: [{ urlPattern: /\/assets\/(mdIcons|emoji)-.*\.js$/, handler: 'CacheFirst', options: { cacheName: 'icon-data', expiration: { maxEntries: 4 } } }],
      },
    }),
  ],
  server: { port: 5173 },
});
