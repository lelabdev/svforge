# @svforge/jobs

## 2.2.2

### Patch Changes

- [#745](https://github.com/lelabdev/svforge/pull/745) [`21b9c2c`](https://github.com/lelabdev/svforge/commit/21b9c2c0a120cf5fa58ad312b7bbc93d43712336) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Run the dedicated jobs worker without SvelteKit virtual modules by reusing the dashboard PostgreSQL client factory.

- [#731](https://github.com/lelabdev/svforge/pull/731) [`92e4fc9`](https://github.com/lelabdev/svforge/commit/92e4fc9b4c24e47e5bf32fda468dd9a5de1897e1) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Refresh generated project dependencies and certify the latest compatible SvelteKit stack; align add-on CLI peer ranges with the reviewed `sv@1.7.1` baseline. New Kit 3 blog installs use MDsveX 1. Existing `mdsvex` declarations remain unchanged; Blog uses `sv`'s native AST transformations to add `.md` to an existing MDsveX Vite plugin while preserving `.svx` support and other options. Unsafe dynamic configurations are left unchanged with a warning. Major-version migration is explicit.

- [#744](https://github.com/lelabdev/svforge/pull/744) [`4434cb7`](https://github.com/lelabdev/svforge/commit/4434cb7ed041e76d3ff6b798a8f8076bc512207e) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Fence job worker writes by attempt, run bounded batches concurrently without abandoning in-flight work after a write failure, and fail abandoned jobs after their final lease expires.

## 2.2.1

### Patch Changes

- [#597](https://github.com/lelabdev/svforge/pull/597) [`6304081`](https://github.com/lelabdev/svforge/commit/6304081b92bdd1fa50c5167bf150544391eec19a) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Replace deprecated SvelteKit alias configuration with explicit `#lib` package subpath imports while retaining Kit 2 compatibility.

## 2.2.0

No changes in this release.

## 2.0.1 — 2026-09-12

### Breaking changes
- None.

### Migrations
- None.

### Fixes
- Repository metadata republished against the renamed GitHub repo (`lelabdev/svforge`): `repository`, `homepage`, and `bugs` URLs corrected on npm.

### Deprecations
- None.
