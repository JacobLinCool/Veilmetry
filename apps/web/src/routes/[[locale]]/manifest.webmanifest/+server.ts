import { defaultLocale, getDictionary, localeEntries, shareTargetPath } from '../../../lib/i18n/registry';
import { localeHref, publicBase, resolvePageLocale } from '../../../lib/i18n/site';
import type { EntryGenerator, RequestHandler } from './$types';

export const prerender = true;
export const trailingSlash = 'never';
export const entries: EntryGenerator = localeEntries;

export const GET: RequestHandler = ({ params }) => {
  const locale = resolvePageLocale(params.locale);
  const dictionary = getDictionary(locale);
  return new Response(JSON.stringify({
    id: localeHref(defaultLocale),
    name: dictionary.meta.manifestName,
    short_name: 'Veilmetry',
    lang: dictionary.languageTag,
    description: dictionary.meta.manifestDescription,
    start_url: localeHref(locale),
    scope: localeHref(defaultLocale),
    display: 'standalone',
    background_color: '#f7f6f3',
    theme_color: '#ffffff',
    share_target: {
      action: `${publicBase}${shareTargetPath(locale)}`,
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title', text: 'text', url: 'url',
        files: [{ name: 'images', accept: ['image/png', 'image/jpeg', 'image/webp'] }],
      },
    },
    icons: [192, 512, 'maskable-512'].map((size) => ({
      src: `${publicBase}/icons/mark-${size}.png`,
      sizes: size === 192 ? '192x192' : '512x512',
      type: 'image/png',
      purpose: size === 'maskable-512' ? 'maskable' : 'any',
    })),
  }, null, 2), { headers: { 'content-type': 'application/manifest+json' } });
};
