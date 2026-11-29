import adapter from '@sveltejs/adapter-static';
import tailwindcss from '@tailwindcss/vite';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

const base = process.env.VEILMETRY_BASE_PATH ?? '';
if (base && !/^\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(base)) {
  throw new Error('VEILMETRY_BASE_PATH needs an absolute path without a trailing slash.');
}

export default defineConfig({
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
