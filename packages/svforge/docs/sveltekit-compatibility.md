# Svelte and Skeleton stack policy

SVForge supports one framework generation for fresh scaffolds and SVForge overlays: Svelte 5, SvelteKit 3, Skeleton CSS/Svelte 5, and the compatible current `sv` CLI. Kit 2, Svelte 4, and pre-v5 Skeleton projects are not supported. SVForge does not ship framework-generation migrations, compatibility aliases, or parallel legacy recipes. Use the official `sv` CLI for upstream framework creation and migration; `svforge upgrade` updates SVForge-owned recipes only.

## Current stable target

Versions verified from npm `latest` dist-tags during implementation:

| Package | Scaffold range / version |
| --- | ---: |
| `sv` | `1.10.0` exact workspace pin |
| `svelte` | `^5.60.2` |
| `@sveltejs/kit` | `^3.5.2` |
| `@sveltejs/vite-plugin-svelte` | `^7.3.3` |
| `vite` | `^8.4.2` |
| `@sveltejs/adapter-auto` | `^10.0.0` |
| `@sveltejs/adapter-node` | `^6.0.7` |
| `@skeletonlabs/skeleton` and `@skeletonlabs/skeleton-svelte` | `^5.0.7` |
| `svelte-check` | `^4.8.0` |
| `typescript` | `^6.0.3`; generated projects require Node `>=22.17` |

Peer metadata was checked against npm: Kit 3.5.2 requires Svelte `^5.40.0`; its Vite plugin peer is `^7.0.0`, Svelte `^5.57.1`, Vite `^8.0.12`, and TypeScript `^6.0.0 || ^7.1.0`. Adapter-auto 10 accepts Kit `^3.4.0`; Skeleton Svelte 5.0.7 peers with Tailwind CSS 4. The `sv@1.10.0` peers support Svelte `^5.57.1`, Kit's compatible Vite/plugin majors, and TypeScript 6 or 7.1+.

Ranges are refreshed to the stable stack above. The workspace CLI is pinned exactly for reproducible tests; the optional addon package peer ranges express the compatible CLI line. Official `sv create` / `sv add` / `sv migrate` remain the owners of upstream foundations and migrations. SVForge refuses unsupported Kit 2 projects instead of silently rewriting their framework dependencies. Higher user-selected current-major dependency ranges are preserved.

The root `.github/workflows/ecosystem-drift.yml` owns the scheduled floating-dependency check; this stable pin remains human-reviewed.

## Validation and release

`tests/vite-config-modern-scaffold.test.ts` exercises the pinned CLI's actual generated layout. `bash scripts/test-scaffold.sh base`, `base-blog`, and `dashboard` are the fresh-consumer profiles; the packed-consumer smoke is `bash scripts/test-user-journey.sh`. Run these alongside repository lint, typecheck, tests and build when changing the stack. Dashboard database profiles require their existing isolated PostgreSQL setup.

This policy replaces the former multi-generation compatibility promise. Historical release notes remain in package changelogs; they are not current support guidance. Changes that remove a previously supported framework generation require a major Changeset.
