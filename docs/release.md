# Release and privacy audit

## Static deployment

For self-hosting, set `VEILMETRY_SITE_ORIGIN` to your public HTTPS origin, run `pnpm build`, and deploy `apps/web/build` as-is. Set `VEILMETRY_BASE_PATH` if the app lives under a subpath such as `/Veilmetry`. The root `wrangler.toml` and the published `_headers` demonstrate custom response headers. The current ONNX Runtime Wasm is 26,781,914 bytes, above the default Cloudflare Workers static asset limit of 25 MiB per file. Choose a host that can serve the file and set equivalent headers. [Cloudflare response headers](https://developers.cloudflare.com/workers/static-assets/headers/) · [Static asset limits](https://developers.cloudflare.com/workers/platform/limits/#static-assets)

For GitHub Pages, choose GitHub Actions as the source in the repository settings and run **Release to GitHub Pages**. The workflow uses the `origin` and `base_path` reported by Pages and validates the static output before deploying to the `github-pages` environment. CI runs on pushes and pull requests. Real WebGPU tests run separately on a supported device. [Pages workflow guide](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages)

### Public GitHub Pages site

The public site uses HTTPS and the `/Veilmetry/` subpath. GitHub Pages uses GitHub Actions as its source. CI checks the code, and **Release to GitHub Pages** is triggered manually. [Public site](https://jacoblincool.github.io/Veilmetry/) · [Main branch CI](https://github.com/JacobLinCool/Veilmetry/actions/workflows/ci.yml) · [Pages deployment history](https://github.com/JacobLinCool/Veilmetry/actions/workflows/pages.yml)

On November 29, 2026, Chrome fetched the public site's JS, CSS, manifest, icons, service worker, model worker, and `application/wasm` under `/Veilmetry/`. All checked responses returned HTTP 200. The service worker scope was `/Veilmetry/`. After the offline cache was installed, reopening the app and redacting by hand worked offline.

Starting from an empty cache, the production model worker downloaded 11 pinned files from Hugging Face and `us.aws.cdn.hf.co`, totaling 1,559,906,417 bytes. It verified each SHA-256 and loaded the models. After reopening offline, the worker reverified the OPFS cache and performed OCR, analysis, and opaque pixel redaction on a synthetic image with tilted text. The first download requires a connection. Later loads can run offline on devices with WebGPU FP16 support.

### Localized pages and link previews

The build renders an English page at the deployment root and a Traditional Chinese page at `zh-hant/`. Both HTML files include a localized title, description, app manifest, Open Graph and X card metadata, and `WebApplication` structured data. Each page links to itself as canonical and to both versions with `hreflang`. The sitemap lists both variants. The 1200 × 630 preview image uses an absolute HTTPS URL in both pages. Models, workspaces, and the offline cache are shared across languages. [English](https://jacoblincool.github.io/Veilmetry/) · [Traditional Chinese](https://jacoblincool.github.io/Veilmetry/zh-hant/) · [Sitemap](https://jacoblincool.github.io/Veilmetry/sitemap.xml)

The build includes a `robots.txt` with the sitemap URL. Search crawlers read `robots.txt` at the origin root. A GitHub Pages project hosted under `/Veilmetry/` cannot set the site's root file. Its sitemap is available at the project URL for direct submission. [Robots location rules](https://developers.google.com/crawling/docs/robots-txt/robots-txt-spec#file-location-and-range-of-validity)

## Content Security Policy for documents and workers

| Resource | Policy |
| --- | --- |
| HTML | SvelteKit's CSP `<meta>` allows same-origin connections and scripts. Hosts with custom response headers also block embedding in iframes. |
| Model worker script | `_headers` allows same-origin Wasm, the model's Hugging Face origins and CDN, and WebAssembly compilation. |
| Service worker script | `_headers` restricts scripts and connections to the same origin. |

Testing in Chromium with two loopback origins showed that a document-only CSP `<meta>` blocked a probe from the page. Dedicated and service workers loaded from separate URLs could still make the probe request. The public site's document also blocked a direct Hugging Face probe with `connect-src 'self'`, while the model worker downloaded the weights successfully. GitHub Pages does not apply the project's `_headers`, so both worker script responses lacked custom CSP headers. Adding `connect-src 'self'` to each worker script response blocked both probes. The GitHub Pages deployment relies on audited worker code, HTTPS, and pinned model hashes. Use a dedicated origin on a host that can set response headers when browser-enforced Worker CSP is required. Paths on the same origin share IndexedDB and OPFS access. [CSP integration specification](https://w3c.github.io/webappsec-csp/#initialize-global-object-csp) · [Browser probe](../tests/browser/csp-workers.spec.ts)

## External requests and retained data

- The app and service worker read same-origin assets. The model downloader uses pinned Hugging Face `resolve` paths and the associated CDN. Downloads use public GET requests without credentials or a referrer. The host and CDN can still see ordinary connection data such as the request IP, time, and weight filenames. Users open external documentation links themselves. Normal analysis, refinement, and annotation validation run locally.
- The app reports model issue codes and execution stages. The benchmark uses a separate diagnostic entry point with an explicit `synthetic: true` setting to capture raw model responses for synthetic inputs. It has no workspace UI integration and does not retain ordinary users' source content.
- Source text and images stay in tab memory by default. IndexedDB stores separately opted-in sources and preferences. Incoming shares use an expiring, read-once inbox. The service worker cache holds public assets, and OPFS holds pinned model files. The browser controls eviction and physical storage. The app's clear action operates on Veilmetry's own data in these stores.
- The initial `pnpm audit` reported advisories in the development dependencies SvelteKit, `cookie`, and Vitest. After upgrading to SvelteKit 3.1.1, Vitest 4.1.12, and compatible tools, `pnpm audit --json` and `pnpm audit --prod --json` each reported 0 advisories on November 28, 2026. The release review also covered the lockfile, runtime request locations, app logging, and browser storage. [Release verification](requirements.md)

## Version updates

A new service worker caches the full app shell and model worker under a new release key. It copies previously downloaded Wasm from the old cache when applicable. If Wasm changed and a device has already prepared the models, the new installation downloads the updated file. A first installation for manual editing skips the large Wasm file. The new service worker waits for all old tabs to close before taking control, so open tabs can keep using their current release. After activation, it deletes only old caches for this deployment path.

`pnpm test:static` serves the published folder through a static server. It checks the root path or the `VEILMETRY_BASE_PATH` subpath, localized HTML metadata and manifests, both CSP response setups, cache updates, both languages offline, and offline Wasm. The public-site check is described above. Native installation and sharing still need verification on the target devices.
