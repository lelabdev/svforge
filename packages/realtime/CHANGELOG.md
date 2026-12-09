# @svforge/realtime

## 2.2.2

### Patch Changes

- [#748](https://github.com/lelabdev/svforge/pull/748) [`d337706`](https://github.com/lelabdev/svforge/commit/d337706bd3a74a4ea02c94e4674ba0ce1b0956ca) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Send pending subscriptions when the WebSocket first opens, honor `resubscribe` on reconnects, and scope event handlers to exact channel/event identities.

- [#748](https://github.com/lelabdev/svforge/pull/748) [`d337706`](https://github.com/lelabdev/svforge/commit/d337706bd3a74a4ea02c94e4674ba0ce1b0956ca) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Track each realtime handler registration independently so duplicate callbacks and stale disposers cannot desynchronize channel subscriptions.

- [#731](https://github.com/lelabdev/svforge/pull/731) [`92e4fc9`](https://github.com/lelabdev/svforge/commit/92e4fc9b4c24e47e5bf32fda468dd9a5de1897e1) Thanks [@LudoLoops](https://github.com/LudoLoops)! - Refresh generated project dependencies and certify the latest compatible SvelteKit stack; align add-on CLI peer ranges with the reviewed `sv@1.7.1` baseline. New Kit 3 blog installs use MDsveX 1. Existing `mdsvex` declarations remain unchanged; Blog uses `sv`'s native AST transformations to add `.md` to an existing MDsveX Vite plugin while preserving `.svx` support and other options. Unsafe dynamic configurations are left unchanged with a warning. Major-version migration is explicit.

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
