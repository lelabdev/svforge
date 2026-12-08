# SVForge brand favicons (canonical)

The canonical SVForge favicon set for the Base and Dashboard scaffolds (#613)
comes from `svelteForge-website/static/favicon.ico` and
`svelteForge-website/static/favicon/`. The seven original files are vendored
here, so creating an app does not depend on a sibling website checkout.

| Canonical file | Format | Delivered URL |
| --- | --- | --- |
| `favicon.ico` | ICO, 16/32/48 frames | `/favicon.ico` |
| `favicon-16x16.png` | PNG, 16×16 | `/favicon/favicon-16x16.png` |
| `favicon-32x32.png` | PNG, 32×32 | `/favicon/favicon-32x32.png` |
| `apple-touch-icon.png` | PNG, 180×180 | `/favicon/apple-touch-icon.png` |
| `android-chrome-192x192.png` | PNG, 192×192 | `/favicon/android-chrome-192x192.png` |
| `android-chrome-512x512.png` | PNG, 512×512 | `/favicon/android-chrome-512x512.png` |
| `site.webmanifest` | JSON web manifest | `/site.webmanifest` |

## How they reach generated projects

The SVForge template manifest contains UTF-8 strings, so binary images cannot
be copied into it directly. `packages/svforge/scripts/prebuild.ts` embeds the
six image files as base64 in the **generated**
`templates/base/src/lib/assets/brand-favicons.ts` module. The six prerendered
routes decode those bytes into real assets with `image/x-icon` or
`image/png` responses. Both Base and Dashboard inherit this delivery.

The web manifest is copied to
`templates/base/root/static/site.webmanifest`, and `app.html` links to all
six image URLs and the manifest. The current vendor manifest has blank
`name` / `short_name` fields; they do not supply a generated application's
name. Do not confuse brand asset delivery with full project-specific PWA
configuration.

`tests/favicon-delivery.test.ts` verifies image identity against these
canonical files, routing, manifest delivery, and the generated app. No second
logo should be drawn or independently maintained.

## Payload and lossless optimization

The PNGs use ImageMagick's deterministic maximum zlib compression settings;
this changes PNG encoding only, not decoded pixels or dimensions. Reproduce
from the canonical files with ImageMagick 7:

```sh
for f in packages/svforge/brand/*.png; do
  magick "$f" -define png:compression-level=9 -define png:compression-filter=5 "$f.tmp.png" && mv "$f.tmp.png" "$f"
done
```

The ICO is unchanged. Before/after sizes (bytes; base64 size is the embedded
source contribution, including padding) at the issue baseline:

| Asset | Binary before → after | Base64 before → after |
| --- | ---: | ---: |
| `favicon.ico` | 15,406 → 15,406 | 20,544 → 20,544 |
| `favicon-16x16.png` | 877 → 1,097 | 1,172 → 1,464 |
| `favicon-32x32.png` | 2,559 → 2,528 | 3,412 → 3,372 |
| `apple-touch-icon.png` | 43,307 → 35,943 | 57,744 → 47,924 |
| `android-chrome-192x192.png` | 48,335 → 39,889 | 64,448 → 53,188 |
| `android-chrome-512x512.png` | 266,917 → 216,232 | 355,892 → 288,312 |
| **Total** | **377,401 → 311,095** | **503,212 → 414,804** |

The generated `brand-favicons.ts` falls from 503,711 to 415,303 bytes
(88,407 bytes / 17.5% smaller). The 16px icon's encoding becomes slightly
larger, but all delivered pixels remain exactly identical. The package ships
the same six assets, routes and MIME types; scaffold payload falls by the same
base64 delta. Package tarball impact can vary with compression and is not
claimed as a separate saving.

## Updating

Obtain the *approved* new brand asset set and update the files here, including
the web manifest. To optimize without changing appearance, use the command
above and verify decoded pixel equality against backups (e.g. `magick compare
-metric AE old.png new.png null:` must report `0`). Run `bun run prebuild`
inside `packages/svforge`, then commit all changed canonical assets, generated
template files, and relevant tests together. Never hand-edit the generated
base64 module.
