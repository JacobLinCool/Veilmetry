import { alternateLocales, defaultPageUrl } from '../../lib/i18n/site';

export const prerender = true;
export const trailingSlash = 'never';

export function GET(): Response {
  const alternates = [...alternateLocales, { languageTag: 'x-default', url: defaultPageUrl }]
    .map(({ languageTag, url }) => `    <xhtml:link rel="alternate" hreflang="${languageTag}" href="${url}" />`).join('\n');
  const entries = alternateLocales.map(({ url }) => `  <url>\n    <loc>${url}</loc>\n${alternates}\n  </url>`).join('\n');
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n${entries}\n</urlset>\n`,
    { headers: { 'content-type': 'application/xml; charset=utf-8' } },
  );
}
