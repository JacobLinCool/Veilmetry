import type { Handle } from '@sveltejs/kit/hooks';
import { defaultLocale, getDictionary } from './lib/i18n/registry';

export const handle: Handle = ({ event, resolve }) => {
  const { languageTag } = getDictionary(event.params.locale ?? defaultLocale);
  return resolve(event, {
    transformPageChunk: ({ html }) => html.replace('<html lang="en">', `<html lang="${languageTag}">`),
  });
};
