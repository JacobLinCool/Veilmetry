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
        const source = english.messages[key];
        expect(typeof message, `${locale} type of ${key}`).toBe(typeof source);
        const sourceTemplate = typeof source === 'string' ? source : source.other;
        const variants = typeof message === 'string' ? [message] : Object.values(message);
        if (typeof message !== 'string') expect(message.other?.trim(), `${locale} default plural in ${key}`).toBeTruthy();
        for (const variant of variants) {
          expect(variant.trim(), `${locale} message ${key}`).not.toBe('');
          expect(placeholders(variant), `${locale} placeholders in ${key}`).toEqual(placeholders(sourceTemplate));
        }
      }
    }
  });

  it('selects the plural forms supplied for each language', () => {
    const english = localize(() => 'en');
    const chinese = localize(() => 'zh-hant');
    expect(english.t('workspace.imported', { count: 1 })).toBe('Imported 1 image.');
    expect(english.t('workspace.imported', { count: 2 })).toBe('Imported 2 images.');
    expect(chinese.t('workspace.imported', { count: 1 })).toMatch(/1.*圖片/);
    expect(chinese.t('workspace.imported', { count: 2 })).toMatch(/2.*圖片/);
  });

  it('suggests languages with the right script in browser preference order', () => {
    expect(suggestLocale(['zh-Hant', 'en'])).toBe('zh-hant');
    expect(suggestLocale(['en', 'zh-Hant'])).toBe('en');
    expect(suggestLocale(['en_US', 'zh-Hant'])).toBe('zh-hant');
    expect(new Intl.Locale(getDictionary(suggestLocale(['zh-TW'])!).languageTag).maximize().script).toBe('Hant');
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
