<script lang="ts">
  import { getDictionary, manifestPath } from './registry';
  import { alternateLocales, defaultPageUrl, pageUrl, publicBase, shareImage, sitemapUrl } from './site';

  let { locale }: { locale: string } = $props();
  const dictionary = $derived(getDictionary(locale));
  const meta = $derived(dictionary.meta);
  const canonical = $derived(pageUrl(locale));
  const manifest = $derived(`${publicBase}${manifestPath(locale)}`);
  const structuredData = $derived(JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'WebApplication',
    name: 'Veilmetry',
    url: canonical,
    description: meta.description,
    applicationCategory: 'UtilitiesApplication',
    inLanguage: dictionary.languageTag,
    isAccessibleForFree: true,
    image: shareImage.url,
  }).replace(/</g, '\\u003c'));

  $effect(() => { document.documentElement.lang = dictionary.languageTag; });
</script>

<svelte:head>
  <title>{meta.title}</title>
  <meta name="description" content={meta.description} />
  <link rel="canonical" href={canonical} />
  {#each alternateLocales as alternate (alternate.locale)}
    <link rel="alternate" hreflang={alternate.languageTag} href={alternate.url} />
  {/each}
  <link rel="alternate" hreflang="x-default" href={defaultPageUrl} />
  <link rel="sitemap" type="application/xml" href={sitemapUrl} />
  <link rel="manifest" href={manifest} />
  <meta name="application-name" content={meta.manifestName} />
  <meta name="apple-mobile-web-app-title" content={meta.manifestName} />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="Veilmetry" />
  <meta property="og:locale" content={dictionary.ogLocale} />
  {#each alternateLocales as alternate (alternate.locale)}
    {#if alternate.locale !== locale}
      <meta property="og:locale:alternate" content={alternate.ogLocale} />
    {/if}
  {/each}
  <meta property="og:title" content={meta.title} />
  <meta property="og:description" content={meta.description} />
  <meta property="og:url" content={canonical} />
  <meta property="og:image" content={shareImage.url} />
  <meta property="og:image:type" content={shareImage.type} />
  <meta property="og:image:width" content={String(shareImage.width)} />
  <meta property="og:image:height" content={String(shareImage.height)} />
  <meta property="og:image:alt" content={meta.shareImageAlt} />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content={meta.title} />
  <meta name="twitter:description" content={meta.description} />
  <meta name="twitter:image" content={shareImage.url} />
  <meta name="twitter:image:alt" content={meta.shareImageAlt} />
  {@html `<script type="application/ld+json">${structuredData}</script>`}
</svelte:head>
