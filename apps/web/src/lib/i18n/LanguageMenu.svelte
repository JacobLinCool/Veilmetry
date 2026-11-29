<script lang="ts">
  import { Languages } from '@lucide/svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { onMount } from 'svelte';
  import { useI18n } from './index';
  import { readLanguagePreference, saveLanguagePreference } from './preference';
  import { defaultLocale, getDictionary, localeIds, suggestLocale } from './registry';
  import { localeHref } from './site';

  const { t } = useI18n();
  const locale = $derived(page.data.locale ?? defaultLocale);
  let languageMenu: HTMLDetailsElement;
  let summary: HTMLElement;
  let suggested = $state<string>();

  onMount(() => {
    const remembered = readLanguagePreference();
    if (remembered) {
      if (locale === defaultLocale && remembered !== locale && !page.url.searchParams.has('share')) {
        void goto(`${localeHref(remembered)}${page.url.search}${page.url.hash}`, {
          reset: false, replace: true,
        });
      }
      return;
    }
    suggested = suggestLocale(navigator.languages);
  });

  function selectLanguage(event: MouseEvent, id: string): void {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    saveLanguagePreference(id);
    suggested = undefined;
    languageMenu.open = false;
    summary.focus();
    if (id === locale) event.preventDefault();
  }

  function closeWithEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || !languageMenu.open) return;
    event.preventDefault();
    languageMenu.open = false;
    summary.focus();
  }
</script>

<details
  class="language-menu"
  bind:this={languageMenu}
  onfocusout={(event) => {
    if (event.relatedTarget && !languageMenu.contains(event.relatedTarget as Node)) languageMenu.open = false;
  }}
>
  <summary class="button bordered" bind:this={summary} aria-label={t('language.choose')} data-testid="language-menu"
    class:suggested={!!suggested && suggested !== locale} onkeydown={closeWithEscape}>
    <Languages size={16} aria-hidden="true" />
    <span lang={getDictionary(locale).languageTag}>{getDictionary(locale).languageName}</span>
  </summary>
  <ul aria-label={t('language.choose')}>
    {#each localeIds as id (id)}
      {@const dictionary = getDictionary(id)}
      <li>
        <a
          href={localeHref(id)}
          lang={dictionary.languageTag}
          hreflang={dictionary.languageTag}
          aria-current={id === locale ? 'page' : undefined}
          data-sveltekit-reset={false}
          onclick={(event) => selectLanguage(event, id)}
          onkeydown={closeWithEscape}
        >{dictionary.languageName}</a>
      </li>
    {/each}
  </ul>
</details>
{#if suggested && suggested !== locale}
  {@const dictionary = getDictionary(suggested)}
  <a
    class="button language-suggestion"
    href={localeHref(suggested)}
    hreflang={dictionary.languageTag}
    aria-label={t('language.suggestion', { language: dictionary.languageName })}
    data-sveltekit-reset={false}
    onclick={(event) => selectLanguage(event, suggested!)}
  ><span lang={dictionary.languageTag}>{dictionary.languageName}</span></a>
{/if}

<style>
  .language-menu { z-index: 1; position: relative; }
  summary { list-style: none; }
  summary::-webkit-details-marker { display: none; }
  ul { position: absolute; inset-inline-end: 0; z-index: 1; min-width: 9rem; list-style: none; margin: .35rem 0 0; padding: .25rem; border: 1px solid var(--line); border-radius: var(--radius); background: var(--panel); }
  li { margin: 0; }
  li a { display: block; padding: .55rem .65rem; color: var(--text); border-radius: var(--radius); white-space: nowrap; }
  li a:hover, li a[aria-current] { background: var(--accent-soft); color: var(--accent-ink); }
  .language-suggestion { color: var(--accent-ink); background: var(--accent-soft); text-decoration: none; }
  @media (max-width: 500px) {
    summary { min-width: 2.75rem; min-height: 2.75rem; }
    summary span { display: none; }
    summary.suggested::after { content: ''; position: absolute; inset-block-start: .35rem; inset-inline-end: .35rem; width: .4rem; height: .4rem; border-radius: 50%; background: var(--accent); }
    li a { min-height: 2.75rem; }
    .language-suggestion { display: none; }
  }
</style>
