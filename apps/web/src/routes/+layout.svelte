<script lang="ts">
  import { page } from '$app/state';
  import '../app.css';
  import Seo from '../lib/i18n/Seo.svelte';
  import { defaultLocale } from '../lib/i18n/registry';

  let { children } = $props();
</script>

<Seo locale={page.data.locale ?? defaultLocale} />
{@render children()}
