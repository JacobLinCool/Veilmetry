import { error } from '@sveltejs/kit';
import { defaultLocale, getDictionary, isLocale, localeIds, localePath } from './registry';

declare const __VEILMETRY_SITE_ORIGIN__: string;
declare const __VEILMETRY_PUBLIC_BASE__: string;

export const publicBase = __VEILMETRY_PUBLIC_BASE__;
export const sitemapUrl = publicUrl('/sitemap.xml');
export const shareImage = {
  url: publicUrl('/social-preview.png'),
  type: 'image/png',
  width: 1200,
  height: 630,
};

function publicUrl(path: string): string {
  return new URL(`${publicBase}${path}`, __VEILMETRY_SITE_ORIGIN__).href;
}

export function localeHref(locale: string): string {
  return `${publicBase}${localePath(locale)}`;
}

export function resolvePageLocale(param?: string): string {
  if (!param) return defaultLocale;
  if (param === defaultLocale || !isLocale(param)) error(404);
  return param;
}

export const alternateLocales = localeIds.map((locale) => {
  const { languageTag, ogLocale } = getDictionary(locale);
  return { locale, languageTag, ogLocale, url: publicUrl(localePath(locale)) };
});

export function pageUrl(locale: string): string {
  return publicUrl(localePath(locale));
}

export const defaultPageUrl = pageUrl(defaultLocale);
