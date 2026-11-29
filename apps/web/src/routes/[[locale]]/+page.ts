import { localeEntries } from '../../lib/i18n/registry';
import { resolvePageLocale } from '../../lib/i18n/site';
import type { EntryGenerator, PageLoad } from './$types';

export const entries: EntryGenerator = localeEntries;
export const load: PageLoad = ({ params }) => ({ locale: resolvePageLocale(params.locale) });
