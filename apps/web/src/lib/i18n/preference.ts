import { publicBase } from './site';
import { isLocale } from './registry';

const key = `veilmetry:language:${publicBase || '/'}`;

export function readLanguagePreference(): string | undefined {
  try {
    const locale = localStorage.getItem(key);
    if (locale && isLocale(locale)) return locale;
  } catch {
    // Switching languages still works when storage is blocked.
  }
}

export function saveLanguagePreference(locale: string): void {
  try {
    localStorage.setItem(key, locale);
  } catch {
    // The chosen URL still works for this visit.
  }
}

export function clearLanguagePreference(): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Storage is already inaccessible.
  }
}
