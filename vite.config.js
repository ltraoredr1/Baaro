import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const buildId = String(Date.now());

const { version } = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf8'));

const explicitlyPublicImageCachePlugin = {
  cacheWillUpdate: async ({ request, response }) => {
    if (!response || response.status !== 200 || request.headers.has('authorization')) {
      return null;
    }

    const url = new URL(request.url);
    const sensitiveParam = /^(token|access_token|auth|key|sig|signature|expires|download_token|x-(amz|goog)-)/i;
    if ([...url.searchParams.keys()].some((key) => sensitiveParam.test(key))) {
      return null;
    }

    const cacheControl = response.headers.get('cache-control') || '';
    if (
      !/\bpublic\b/i.test(cacheControl) ||
      /\b(private|no-store)\b/i.test(cacheControl) ||
      response.headers.get('vary') === '*'
    ) {
      return null;
    }

    return response;
  },
};

export default defineConfig(({ mode }) => ({
  define: { __APP_VERSION__: JSON.stringify(version) },

  // Chemins relatifs pour la compatibilité avec Capacitor.
  base: './',

  // Résout les imports utilisant @/, par exemple "@/theme.js".
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },

  // En production : retire console.log/debug et debugger (code plus léger).
  // console.warn et console.error restent actifs pour le diagnostic.
  esbuild:
    mode === 'production'
      ? { pure: ['console.log', 'console.debug'], drop: ['debugger'] }
      : {},

  plugins: [
    react(),
    {
      name: 'baaro-deployment-version',
      transformIndexHtml() {
        return [{ tag: 'meta', attrs: { name: 'baaro-build', content: buildId }, injectTo: 'head' }];
      },
      generateBundle() {
        this.emitFile({ type: 'asset', fileName: 'baaro-version.json',
          source: JSON.stringify({ version: buildId }) });
      },
    },

    VitePWA({
      registerType: 'autoUpdate',
      // L’enregistrement est géré dans main.jsx afin de l’exclure explicitement des APK Capacitor.
      injectRegister: null,

      // CORRIGÉ : On utilise public/manifest.json, pas un 2e manifest généré.
      // Avant, tu avais 2 manifests qui se battaient (public/manifest.json sombre + celui-ci clair).
      // Maintenant il n'y en a qu'un seul : public/manifest.json
      manifest: false,

      includeAssets: [
        'apple-touch-icon.png',
        'icon-192.png',
        'icon-512.png',
        'brand/baaro-logo.png',
      ],

      workbox: {
        // Cible uniquement les fichiers présents par défaut pour éviter les alertes de glob
        globPatterns: [
          '**/*.{js,css,html,ico,png,svg,wasm,woff,woff2,ttf,otf}',
        ],

        globIgnores: [
          '**/node_modules/**/*',
          'index.html',
          'baaro-update.js',
          'sw.js',
          'workbox-*.js',
          '**/ort/**',
          '**/mediapipe/**',
          '**/assets/ort-*.wasm',
        ],

        // Le HTML doit toujours venir du réseau, jamais du précache.
        navigateFallback: null,

        // Ajoute les gestionnaires "push" et "notificationclick" au
        // service worker généré (/sw.js). Sans cela, les notifications
        // Web Push arrivent mais ne s'affichent jamais.
        importScripts: ['push-sw.js'],

        clientsClaim: true,
        skipWaiting: true,
        cleanupOutdatedCaches: true,

        runtimeCaching: [
          // Aucun retour vers un HTML périmé en cas de réseau lent.
          {
            urlPattern: ({ request, sameOrigin }) =>
              sameOrigin && request.mode === 'navigate',
            handler: 'NetworkOnly',
          },
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin &&
              ['/baaro-update.js', '/baaro-version.json'].includes(url.pathname),
            handler: 'NetworkOnly',
          },
          // Entrées SW / scripts de contrôle : jamais CacheFirst.
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              /(?:^|\/)(?:sw\.js|push-sw\.js|workbox-[^/]+\.js)$/i.test(url.pathname),
            handler: 'NetworkOnly',
            options: {
              cacheName: 'baaro-sw-bypass-v1',
            },
          },
          // Images de même origine : cache d'abord (instantané au 2e affichage).
          {
            urlPattern: ({ url, sameOrigin }) =>
              sameOrigin &&
              /\.(?:png|jpg|jpeg|svg|gif|webp)$/i.test(
                url.pathname,
              ),

            handler: 'CacheFirst',

            options: {
              cacheName: 'baaro-images-v3',

              expiration: {
                maxEntries: 100,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },

              cacheableResponse: {
                statuses: [200],
              },
              plugins: [explicitlyPublicImageCachePlugin],
            },
          },

          // Images externes (Cloudflare R2 et autres domaines).
          // Cache sans jamais mettre les vidéos ou audios en cache.
          {
            urlPattern: ({ request, url, sameOrigin }) =>
              !sameOrigin &&
              request.destination === 'image' &&
              (url.protocol === 'https:' || url.protocol === 'http:'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'baaro-external-images-v2',
              expiration: {
                maxEntries: 250,
                maxAgeSeconds: 60 * 60 * 24 * 14,
              },
              cacheableResponse: {
                statuses: [200],
              },
              plugins: [explicitlyPublicImageCachePlugin],
            },
          },

        ],
      },

      devOptions: {
        enabled: false,
      },
    }),
  ],

  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2020',
    sourcemap: false,
    chunkSizeWarningLimit: 700,

    rollupOptions: {
      input: resolve(__dirname, 'index.html'),

      output: {
        // Découpage par bibliothèque : chaque morceau reste en cache navigateur
        // d'un déploiement à l'autre, et les bibliothèques lourdes ne sont
        // téléchargées que par les écrans qui s'en servent.
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;

          if (/[\\/]node_modules[\\/](react|react-dom|react-router|react-router-dom|scheduler)[\\/]/.test(id)) {
            return 'vendor';
          }
          if (id.includes('@supabase')) return 'supabase';
          if (id.includes('@reduxjs') || id.includes('react-redux') || /[\\/]node_modules[\\/]redux/.test(id)) {
            return 'redux';
          }
          if (id.includes('@daily-co')) return 'daily';
          return undefined;
        },
      },
    },
  },
}));
