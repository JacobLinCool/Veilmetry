type PluralMessages = { other: string } & Partial<Record<Intl.LDMLPluralRule, string>>;
export type LocaleMessage = string | PluralMessages;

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
  messages: Record<string, LocaleMessage>;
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
  const available = localeIds.map((id) => ({ id, locale: new Intl.Locale(getDictionary(id).languageTag) }));
  for (const tag of languages) {
    try {
      const requested = new Intl.Locale(tag);
      const preferred = requested.maximize();
      const exact = available.find(({ locale }) => locale.baseName === requested.baseName);
      if (exact) return exact.id;
      const matching = available.filter(({ locale }) => {
        const expanded = locale.maximize();
        return expanded.language === preferred.language && expanded.script === preferred.script;
      });
      const regionMatch = matching.find(({ locale }) => locale.maximize().region === preferred.region);
      if (regionMatch || matching[0]) return (regionMatch ?? matching[0]).id;
    } catch {
      // A host may provide a malformed language tag before a supported one.
    }
  }
}
