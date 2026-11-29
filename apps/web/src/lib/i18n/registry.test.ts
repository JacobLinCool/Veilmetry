import { describe, expect, it } from 'vitest';
import { localize } from './index';
import { defaultLocale, getDictionary, localeIds, suggestLocale } from './registry';

describe('workspace locales', () => {
  it('provides the same messages and placeholders for every locale', () => {
    expect(localeIds).toContain(defaultLocale);
    const english = getDictionary(defaultLocale);
    const placeholders = (message: string) => [...message.matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const locale of localeIds) {
      const dictionary = getDictionary(locale);
      expect(Object.keys(dictionary.messages).sort()).toEqual(Object.keys(english.messages).sort());
      for (const [key, message] of Object.entries(dictionary.messages)) {
        expect(message.trim(), `${locale} message ${key}`).not.toBe('');
        expect(placeholders(message), `${locale} placeholders in ${key}`).toEqual(placeholders(english.messages[key]));
      }
    }
  });

  it('suggests languages with the right script in browser preference order', () => {
    expect(suggestLocale(['zh-TW', 'en-US'])).toBe('zh-hant');
    expect(suggestLocale(['zh-HK'])).toBe('zh-hant');
    expect(suggestLocale(['zh-Hans', 'en-GB'])).toBe('en');
    expect(suggestLocale(['en-US', 'zh-TW'])).toBe('en');
    expect(suggestLocale(['en_US', 'zh-MO'])).toBe('zh-hant');
  });

  it('formats numbers, file sizes and dates using the active locale', () => {
    let locale = 'en';
    const format = localize(() => locale);
    const date = Date.UTC(2026, 10, 29);
    const dateOptions = { dateStyle: 'long', timeZone: 'UTC' } as const;
    const unitOptions = { style: 'unit', unit: 'gigabyte', unitDisplay: 'short', maximumFractionDigits: 2 } as const;
    for (locale of ['en', 'zh-hant']) {
      const tag = getDictionary(locale).languageTag;
      expect(format.formatNumber(1234.5)).toBe(new Intl.NumberFormat(tag).format(1234.5));
      expect(format.formatBytes(1_234_000_000)).toBe(new Intl.NumberFormat(tag, unitOptions).format(1.234));
      expect(format.formatDate(date, dateOptions)).toBe(new Intl.DateTimeFormat(tag, dateOptions).format(date));
    }
    expect(format.formatDate(date, dateOptions)).not.toBe(new Intl.DateTimeFormat('en', dateOptions).format(date));
  });
});
