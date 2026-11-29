import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

const base = process.env.VEILMETRY_BASE_PATH ?? '';
if (base && !/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(base)) {
  throw new Error('VEILMETRY_BASE_PATH needs an absolute path without a trailing slash.');
}
const origin = new URL(process.env.VEILMETRY_SITE_ORIGIN ?? 'https://jacoblincool.github.io');
if (origin.protocol !== 'https:' || origin.pathname !== '/' || origin.username || origin.password || origin.search || origin.hash) {
  throw new Error('VEILMETRY_SITE_ORIGIN needs an HTTPS origin without a path, query or fragment.');
}

export default defineConfig({
  define: {
    __VEILMETRY_SITE_ORIGIN__: JSON.stringify(origin.origin),
    __VEILMETRY_PUBLIC_BASE__: JSON.stringify(base),
  },
  plugins: [tailwindcss(), sveltekit({
    adapter: adapter(),
    paths: { base: base as '' | `/${string}` },
    version: { name: process.env.VEILMETRY_BUILD_ID, pollInterval: 0 },
    csp: {
      directives: {
        'default-src': ['none'],
        'base-uri': ['none'],
        'connect-src': ['self'],
        'form-action': ['none'],
        'img-src': ['self', 'blob:', 'data:'],
        'manifest-src': ['self'],
        'script-src': ['self'],
        'style-src': ['self', 'unsafe-inline'],
        'worker-src': ['self'],
      },
    },
  })],
  worker: { format: 'es' },
});
