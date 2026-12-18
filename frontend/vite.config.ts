import { defineConfig } from 'vitest/config';
import { brand, seo } from './src/lib/landingDemo.ts';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const coreTarget = process.env.VITE_CORE_URL || 'http://127.0.0.1:8082';
const observabilityTarget = process.env.VITE_OBSERVABILITY_URL || 'http://127.0.0.1:8083';
const logWatcherTarget = process.env.VITE_LOG_WATCHER_URL || 'http://127.0.0.1:8085';
const gatewayTarget = process.env.VITE_API_PROXY_TARGET;

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'landing-metadata',
      transformIndexHtml(html) {
        const fields: Record<string, string> = { ...seo, brand };
        return html.replace(/{{(\w+)}}/g, (_, key) => fields[key]
          .replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;'));
      },
    },
  ],
  server: {
    port: 5173,
    proxy: gatewayTarget
      ? {
          '/api': {
            target: gatewayTarget,
            changeOrigin: true,
            ws: true,
          },
        }
      : {
          '^/api/(v1/)?logs/[^/]+/[^/]+': {
            target: logWatcherTarget,
            changeOrigin: true,
            ws: true,
          },
          '^/api/(v1/)?(pods|health/(summary|watcher)|log-watcher)': {
            target: logWatcherTarget,
            changeOrigin: true,
            ws: true,
          },
          '^/api/(v1/)?projects/[^/]+/(logs|log-sources)': {
            target: observabilityTarget,
            changeOrigin: true,
            ws: true,
          },
          '^/api/(v1/)?(logs|metrics|notifications|webhooks|ai|monitoring|log-sources|ingest|commits)': {
            target: observabilityTarget,
            changeOrigin: true,
            ws: true,
          },
          '/api': {
            target: coreTarget,
            changeOrigin: true,
            ws: true,
          },
        },
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: 'three-vendor',
              test: /node_modules[\\/]three[\\/]/,
              priority: 10,
              maxSize: 350 * 1024,
            },
          ],
        },
      },
    },
  },
});

