import { getContext, setContext } from 'svelte';
import { defaultLocale, getDictionary } from './registry';

type MessageParams = Record<string, string | number | undefined>;
export type Translator = (key: string, params?: MessageParams) => string;

export interface I18n {
  t: Translator;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatBytes: (bytes: number) => string;
  formatDate: (value: Date | number, options?: Intl.DateTimeFormatOptions) => string;
}

const context = Symbol('Veilmetry i18n');
const byteUnits = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'];

export function localize(getLocale: () => string): I18n {
  const language = () => getDictionary(getLocale()).languageTag;
  const formatNumber: I18n['formatNumber'] = (value, options) => new Intl.NumberFormat(language(), options).format(value);
  return {
    t(key, params) {
      const message = getDictionary(getLocale()).messages[key] ?? getDictionary(defaultLocale).messages[key];
      if (message === undefined) throw new Error(`Missing translation: ${key}`);
      let template: string;
      if (typeof message === 'string') {
        template = message;
      } else {
        if (typeof params?.count !== 'number') throw new Error(`Missing plural count: ${key}`);
        const category = new Intl.PluralRules(language()).select(params.count);
        template = message[category] ?? message.other;
      }
      return template.replace(/\{(\w+)\}/g, (placeholder, param: string) => {
        const value = params?.[param];
        if (value === undefined) return placeholder;
        return typeof value === 'number' ? formatNumber(value) : value;
      });
    },
    formatNumber,
    formatBytes(bytes) {
      const index = bytes > 0 ? Math.max(0, Math.min(byteUnits.length - 1, Math.floor(Math.log10(bytes) / 3))) : 0;
      return formatNumber(bytes / 1000 ** index, {
        style: 'unit', unit: byteUnits[index], unitDisplay: 'short', maximumFractionDigits: index === 0 ? 0 : 2,
      });
    },
    formatDate(value, options = { dateStyle: 'medium' }) {
      return new Intl.DateTimeFormat(language(), options).format(value);
    },
  };
}

export function provideI18n(getLocale: () => string): I18n {
  return setContext(context, localize(getLocale));
}

export function useI18n(): I18n {
  return getContext(context);
}
