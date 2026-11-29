# Veilmetry

Veilmetry is a local privacy workspace for preparing text and images to share. Redact by hand or use on-device AI to find sensitive details, then review the preview before exporting. The full manual workflow works without a model or WebGPU.

The public app runs on GitHub Pages. [Open Veilmetry](https://jacoblincool.github.io/Veilmetry/)

## Run and install

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Use the Node.js and pnpm versions specified in `package.json`. To check installation, the service worker, or offline behavior, run `pnpm build`, then `pnpm --filter @veilmetry/web preview`. Open the app on HTTPS or localhost and install it from **App settings** or the browser menu. Mobile installation and system sharing depend on the browser and platform. [Browser installation support](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable#browser_support)

## Edit and save

1. Enter or paste text, or select multiple PNG, JPEG, or WebP files. Each image can be up to 32 MB and 12 million pixels. Draw masks directly on images and move or resize them with a pointer or keyboard. Adjust each corner of an OCR suggestion, or enter coordinates for a rectangle under **Region coordinates**.
2. Select text or click a marked span, then choose **Redact**, **Keep visible**, or **Use AI level**. After analysis, open **Sensitive regions** to adjust the three independent sliders or switch profiles. Level 0 applies no AI redactions for that category. Level 4 covers all verified suggestions in that category. Manual edits take priority. Use `Ctrl` or `⌘` + `Z` to undo and add `Shift` to redo.
3. Items stay in tab memory by default. In the **Item** menu, choose **Save to this device** to save the original text or image, annotations, local overrides, and analysis status. **Remove saved copy from device** keeps the current edit open. On first launch after an upgrade, items previously saved by default move into memory and their old stored copies are deleted. Save any items you want to keep.
4. The editor flags hidden control characters when you import or enter text. Removing them edits the source and resets annotations and overrides tied to the old character positions. If you keep the source as entered, unredacted characters are exported as-is.
5. **Output preview** shows the exact content that will be downloaded, copied, or shared. It shows the analysis status and whether redactions are applied. Image exports re-encode the source pixels with opaque black masks and omit source EXIF, GPS, and PNG text metadata. Text exports replace each contiguous redacted span with one `█`.

Receiving content from another app requires platform support for an installed Web Share Target. Inbox items expire after three minutes and are deleted in the same transaction that reads them. Expired items are cleaned up when another share arrives or the workspace opens. Source content stays out of the URL. Use **Clear local data** in **App settings** to remove the workspace, models, and offline assets. Individual failures are reported. [Web Share Target](https://developer.chrome.com/docs/capabilities/web-apis/web-share-target)

## Local models and experimental text refinement

The **Local AI** panel in **App settings** shows download and loading progress and lets you cancel or remove downloads. Model and storage details show device capabilities and site storage usage. LFM3-VL-2B and PP-OCRv6 small require about 1.56 GB on the first download. LFM uses WebGPU with `shader-f16`. OCR uses WebAssembly in the same worker. OPFS and Web Locks manage the files. The app streams and checks every model file against its SHA-256 before loading, including cached files. Analysis can run offline once the models and offline assets are cached.

For images, PP-OCRv6 small locates text. LFM identifies sensitive spans in the transcript, which are mapped back to quadrilaterals in the original image. LFM's image analysis handles visual features such as faces and landmarks. The browser benchmark compares both pipelines on tilted, high-resolution documents. [OCR benchmark](benchmark/OCR-COMPARISON.md)

The app distinguishes unanalyzed items, completed analyses with no annotations, and incomplete analyses with results that did not pass verification. It retains valid annotations. Review the preview before exporting because the model can miss or over-redact details. In the legacy pipeline's 22 synthetic cases, Level 4 leakage was 5.35% for text and 7.51% for images. [Benchmark results, denominators, raw responses, and test environment](benchmark/RESULTS.md)

Experimental refinement is available when the model is loaded and the text preview contains redactions. After you confirm the preview, the model receives only the verified redacted text. The app checks the candidate's redaction markers and hidden spans, analyzes it again, and lists newly detected regions. Accept the refined copy to export it separately. Changing the redactions invalidates the refined copy. Testing covered one real offline rewrite and separate rejection tests. Rewrite quality across languages remains unverified. [Model licenses](docs/model-license.md)

## Build and release

```sh
pnpm check
pnpm test
pnpm test:node
node --test benchmark/score.test.mjs
pnpm exec playwright install chromium
pnpm test:integration
pnpm test:static
pnpm test:model
```

`pnpm test:static` uses the latest production build. `pnpm test:model` requires a local Google Chrome installation, a WebGPU device that supports FP16, a network connection, and enough storage. It downloads and runs the pinned official models.

Deploy the `apps/web/build` directory produced by `pnpm build` to a static HTTPS host. For a subpath, run `VEILMETRY_BASE_PATH=/Veilmetry pnpm build`. This project's GitHub Pages site uses GitHub Actions at `/Veilmetry/`. Start the **Release to GitHub Pages** workflow manually. It builds with the site subpath reported by GitHub. The `_headers` file is an example for hosts that support custom response headers. The current Wasm exceeds the default single-file limit on Cloudflare Workers. On GitHub Pages, the document's CSP `<meta>` applies to the page. Worker responses require their own CSP headers. [Deployment and privacy audit](docs/release.md)

## Languages and search metadata

English is the default at `/`. Traditional Chinese is available at `/zh-hant/`. The language menu remembers an explicit choice for this deployment. On a first visit, the browser's language preferences can suggest switching. Both routes share one installable app, a workspace, model files, and the offline service worker.

Locale JSON files define app text, manifest labels, and search and social metadata. Use the English file as the template for a new locale and preserve the message keys and interpolation placeholders. Plural messages need an `other` form and can include the forms used by that language. The build discovers the locale files and generates the routes, manifests, reciprocal `hreflang` links, and sitemap. Set `VEILMETRY_SITE_ORIGIN` to the site's HTTPS origin and `VEILMETRY_BASE_PATH` to its optional deployment subpath for canonical and social URLs. The GitHub Pages workflow reads both values from Pages. [Locale files](apps/web/src/lib/i18n/locales)

## Use Privacy Core independently

`pnpm build:core` produces ES modules and type declarations. `pnpm --filter @veilmetry/privacy-core pack` creates a package you can install offline. Core accepts text or RGBA and takes an analyzer through `ModelProvider`. Its standalone `node:test` suite runs in plain Node.js.

```ts
import { createMaskPlan, sanitize, verify } from '@veilmetry/privacy-core';

const input = { kind: 'text', text: 'Contact Alex.' } as const;
const policy = { identity: 0, location: 0, time: 0 } as const;
const plan = createMaskPlan(input, [], policy, [
  { id: 'manual-1', mode: 'force-protect', region: { kind: 'text', start: 8, end: 12 } }
]);
const output = sanitize(input, plan);
console.log(output.text, verify(input, plan, output)); // Contact █. true
```

[Architecture](docs/architecture.md) · [Requirements and evidence](docs/requirements.md) · [Roadmap](docs/roadmap.md) · [Benchmark protocol](benchmark/PROTOCOL.md)
