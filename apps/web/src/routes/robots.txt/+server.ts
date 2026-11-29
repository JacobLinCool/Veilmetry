import { sitemapUrl } from '../../lib/i18n/site';

export const prerender = true;
export const trailingSlash = 'never';

export function GET(): Response {
  return new Response(`User-agent: *\nAllow: /\nSitemap: ${sitemapUrl}\n`, {
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}
