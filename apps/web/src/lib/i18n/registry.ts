export interface LocaleDictionary {
  languageName: string;
  languageTag: string;
  ogLocale: string;
  meta: {
    title: string;
    description: string;
    manifestName: string;
    manifestDescription: string;
    shareImageAlt: string;
  };
  messages: Record<string, string>;
}

export const defaultLocale = 'en';

const dictionaries = Object.fromEntries(
  Object.entries(import.meta.glob<LocaleDictionary>('./locales/*.json', { eager: true, import: 'default' }))
    .map(([file, dictionary]) => [file.slice('./locales/'.length, -'.json'.length), dictionary]),
);

export const localeIds = Object.keys(dictionaries);
export const localeEntries = () => localeIds.map((locale) => ({ locale: locale === defaultLocale ? '' : locale }));

export function isLocale(locale: string): boolean {
  return Object.hasOwn(dictionaries, locale);
}

export function getDictionary(locale: string): LocaleDictionary {
  return dictionaries[isLocale(locale) ? locale : defaultLocale]!;
}

export function localePath(locale: string): string {
  return locale === defaultLocale ? '/' : `/${locale}/`;
}

export function manifestPath(locale: string): string {
  return `${localePath(locale)}manifest.webmanifest`;
}

export function shareTargetPath(locale: string): string {
  return `${localePath(locale)}_share-target`;
}

export function suggestLocale(languages: readonly string[]): string | undefined {
  for (const tag of languages) {
    try {
      const preferred = new Intl.Locale(tag).maximize();
      const match = localeIds.find((locale) => {
        const available = new Intl.Locale(getDictionary(locale).languageTag).maximize();
        return available.language === preferred.language && available.script === preferred.script;
      });
      if (match) return match;
    } catch {
      // A host may provide a malformed language tag before a supported one.
    }
  }
}
