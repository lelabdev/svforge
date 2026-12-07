# SvelteKit compatibility and migration policy

**Current stack refreshed 2026-12-06 (#724); prior Kit 3 certification is archived below.** SVForge follows mutually compatible stable releases rather than blindly selecting every package's latest major.

## Current stack refresh (#724)

The repository's exact scaffold CLI is `sv@1.7.1`; its official Paraglide integration generates Paraglide v3, so SVForge now declares `@inlang/paraglide-js ^3.5.0`. Bun is pinned to `1.4.5`; CI/release Node is pinned to `26.14.0`. The generated Base and Dashboard manifests target the following mutually-compatible stable stack:

| Package | Scaffold range / pinned version |
| --- | ---: |
| `sv` | `1.7.1` exact |
| `@sveltejs/kit` | `^3.5.0` |
| `svelte` | `^5.60.2` |
| `vite` | `^8.4.1` |
| `@sveltejs/vite-plugin-svelte` | `^7.3.3` |
| `@sveltejs/adapter-auto` | `^9.0.0` |
| `@sveltejs/adapter-node` | `^6.0.6` |
| `@skeletonlabs/skeleton` / `skeleton-svelte` | `^5.0.7` |
| `@inlang/paraglide-js` | `^3.5.0` |
| `better-auth` | `^1.7.25` from official `sv add` (resolved `1.7.29`; official addon owns installation) |
| `drizzle-orm` | `^0.45.4` (official `sv` addon owns installation) |
| `postgres` | `^4.1.1` from official `sv add` (resolved `4.2.0`; official addon owns installation) |
| `typescript` | `^6.0.3` |
| `svelte-check` | `^4.7.9` |
| `vitest` | `^5.1.2` |

TypeScript 7.0.2 is not promoted: Kit 3.5 requires TypeScript `^6.0.0 || ^7.1.0`, while the current `svelte-check` peer range is `^5 || ^6` and `typescript-eslint` currently caps TypeScript below 6.1. TypeScript 6 is the newest range certified across the toolchain. Likewise, the latest `sv` CLI's Paraglide v3 output is used rather than the older v2 generator path.

Real `sv@1.7.1` scaffold checks on Bun 1.4.5 passed for both `base` and `dashboard`: formatting/ESLint, Vite production build, Paraglide v3 generation, `svelte-check` (zero errors/warnings), and the scaffold Vitest suites (Base 5; Dashboard 46). Dashboard's auth-schema/runtime smoke tests passed against an isolated disposable PostgreSQL 17 database. The test runner used Node `26.8.2`; CI is pinned to Node `26.14.0` (latest patch at refresh time).

Direct `sv add` dependency orchestration is covered against the pinned `sv@1.7.1` with fresh projects and no manually preinstalled foundations. A Base project completed a fresh npm dependency installation and passed `npm run check`; the direct Base Bun scaffold profile passed lint, production build, `svelte-check` (zero diagnostics) and 5 Vitest tests. A Dashboard project completed one Bun dependency installation for Paraglide, PostgreSQL Drizzle/postgres.js, Better Auth and SVForge; after official `auth:schema` and a PostgreSQL schema push, the direct Dashboard scaffold profile passed lint, build, `svelte-check` (zero diagnostics), all 46 tests, Better Auth runtime schema comparison and the signup/admin authorization smoke. The local PostgreSQL test DB was isolated. Real-CLI tests also exercise already-present foundations and reject conflicting `#lib/*` before Paraglide writes any files. A same-invocation SQLite + Better Auth + SVForge fixture retains the upstream foundation but emits no SVForge overlay; unit tests cover native `dependsOn`/`runsAfter` and incompatible client/dialect checks.

Optional module declarations were refreshed where their latest stable compatible versions had moved (including mdsvex, drag-and-drop, Tiptap, force-graph, Resend, AWS SDK and WebSocket packages). Their peer/dev CLI ranges are aligned at `^1.7.0`, while the monorepo's CLI remains exactly pinned at `1.7.1`.

### Generated-consumer inventory and certification (2026-12-06)

The first live `sv@1.7.1` run exposed that the CLI's bundled defaults lag the stack ranges in SVForge's reference manifests. Its unmodified Kit 3 defaults included Kit `^3.2.0`, Svelte `^5.57.3`, Vite `^8.3.8`, plugin-svelte `^7.3.1`, adapter-auto `^8.0.1`, Paraglide `^3.2.2`, Skeleton Svelte `^5.0.0` and svelte-check `^4.7.8`. SVForge now reconciles lower generated defaults when applying its overlay on Kit 3, while keeping higher user-selected ranges and leaving Kit 2 projects untouched. The actually generated Base and Dashboard package manifests now agree with the reviewed ranges below; duplicate official/plugin dependency entries are removed by declaring Paraglide as build tooling and Skeleton Svelte as a runtime dependency.

| Generated consumer package | Final declared range | Resolved in packed consumer |
| --- | ---: | ---: |
| `sv` | `1.7.1` exact | `1.7.1` |
| `@sveltejs/kit` | `^3.5.0` | `3.5.0` |
| `svelte` | `^5.60.2` | `5.60.2` |
| `vite` | `^8.4.1` | `8.4.1` |
| `@sveltejs/vite-plugin-svelte` | `^7.3.3` | `7.3.3` |
| `@sveltejs/adapter-auto` | `^9.0.0` | `9.0.0` |
| `@skeletonlabs/skeleton` / `skeleton-svelte` | `^5.0.7` | `5.0.7` |
| `@inlang/paraglide-js` | `^3.5.0` | `3.5.0` |
| `svelte-check` | `^4.7.9` | `4.7.9` |
| `typescript` | `^6.0.3` | `6.0.3` |
| `vitest` | `^5.1.2` | `5.1.2` |
| `auth` / `better-auth` (Dashboard) | official `sv` output `^1.7.25` | `1.7.29` / `1.7.29` |
| `drizzle-orm` / `drizzle-kit` (Dashboard) | `^0.45.4` / `^0.31.11` | `0.45.4` / `0.31.11` |
| `postgres` (Dashboard) | official `sv` output `^4.1.1` | `4.2.0` |

The checked-in workspace lock resolves 1,126 package versions across `bun.lock`, `docker/builder.bun.lock` and `docker/examples/app/bun.lock`; the audit on this state found one existing, scoped advisory and zero new advisories. Root/toolchain targets include Bun `1.4.5`, Node `26.14.0` in CI/release, and TypeScript `6.0.3`. Workspace optional addons declare their own compatible peer/dev ranges (`sv ^1.7.0`); the generated recipes are rebuilt from those addon implementations, and the dashboard template manifest now mirrors the *actual* official Better Auth schema command and its `auth ^1.7.25` CLI dependency rather than the obsolete `@better-auth/cli@1.4.21` review-copy command.

A clean `sv@1.7.1 add paraglide`, `drizzle`, and `better-auth` consumer confirmed the emitted `auth:schema` command is `auth generate --config src/lib/server/auth.ts --output src/lib/server/db/auth.schema.ts --yes`. With npm, `auth --version` resolved to `1.7.29`; the real command's `--help` executed successfully. No legacy `auth.schema.config.ts` or review-copy output is generated by this official path.

Executed against the current packed/local build and the refreshed stack:

| Profile | Package manager / artifact | Evidence |
| --- | --- | --- |
| Packed Base, `svforge create` | Bun `1.4.5`; packed CLI + modules | `scripts/test-user-journey.sh --template base --path create --keep`; Paraglide compile, `svelte-check` (0 errors/warnings), production build, 5 Vitest tests, `svforge verify`, HTTP 200. |
| Packed Base, manual install | Bun `1.4.5`, npm `12.0.2`, pnpm `10.33.2`, Yarn Classic `1.22.22` | `scripts/test-user-journey.sh --template base --path manual`; each completed check/build/5 tests/HTTP smoke. No force or legacy peer-resolution flags. |
| Packed Dashboard, `svforge create` | Bun `1.4.5`; packed CLI/modules + isolated PostgreSQL 17 | `scripts/test-user-journey.sh --template dashboard --path create`; official schema generation, real `drizzle-kit push`, build, `svelte-check` (0 errors/warnings), 58 tests, and setup → redirect → login → `/admin` journey. |
| Direct generated Base + Blog | Bun `1.4.5`, local `sv@1.7.1`, official MDsveX addon and local Blog addon | `bash scripts/test-scaffold.sh base-blog`; installs official MDsveX and Blog together, verifies the existing plugin keeps `.svx` and gains `.md`, then compiles the delivered `.md` post, production build and `svelte-check`. |
| Direct generated Dashboard | Bun `1.4.5`, local `sv@1.7.1`, isolated PostgreSQL 17 | `CI=true TEST_DATABASE_URL=… bash scripts/test-scaffold.sh dashboard`; official `auth:schema`, schema push, 10 Vitest files / 46 tests and `svelte-check` all passed. |
| Blog upgrade safety | Behavioral add-on and upgrade fixtures, current module recipe | Any existing `mdsvex` declaration is left unchanged during add-on install or upgrade, regardless of range syntax or version. The blog addon runs after `sv`'s official `mdsvex` addon when both are selected and uses `sv`'s native AST transformations to extend that existing top-level Vite plugin's extensions to include `.md`, retaining `.svx` and other options; it does not duplicate the plugin. If dynamic or otherwise unsupported configuration prevents a safe AST edit, it leaves the file unchanged and warns the user to enable `.md` manually. Non-plugin consumer configuration, including `preprocess: [mdsvex(...)]`, is untouched. New Kit 3 projects without the dependency use `^1.2.0`; new Kit 2 projects use 0.x. Migration is explicit and no version/config detector is used. |

The workspace currently provides supported PM coverage for the packed Base path across Bun/npm/pnpm/Yarn. The Blog and Dashboard real-database checks were run with Bun; those profiles were not repeated across all four managers. Kit 2 remains a compatibility-preservation path only, not a certified framework migration. Release-only matrix, Docker builder/consumer and deployment-specific gates remain owned by the existing release workflow; this PR adds no CI job or publication step.

## Support policy

- **Scaffold target:** the current stable SvelteKit major, **Kit 3**, created by the exact `sv` version pinned in the repository root (`sv@1.7.1`). `sv create` emits Kit 3 and keeps the framework configuration in `vite.config.ts` (there is no generated `svelte.config.js`); fresh scaffolds therefore need **no** `sv migrate` step. The release workflow's scaffold and packed-consumer jobs are the blocking certification gates.
- **Template metadata:** the reference manifests under `templates/{base,dashboard}/package.json` target Kit `^3.5.0`, adapter-auto `^9.0.0`, plugin-svelte `^7.3.3`, Svelte `^5.60.2`, Vite `^8.4.1`, TypeScript `^6.0.3`, Skeleton `^5.0.7`, and declare `engines.node >=22.17` (SvelteKit 3's own requirement). The reference `vite.config.ts` uses Kit 3's `sveltekit({ compilerOptions, adapter })` shape; `adapter-node` 6.x is the Kit 3 counterpart for the `long-lived-node` profile.
- **Previous Kit major:** Kit 2 is not a fresh-scaffold target. Existing Kit 2 projects must use Svelte's official `sv migrate sveltekit-3`; `svforge upgrade` only updates SVForge recipes and is not a framework migrator. As of this report, Kit 2 → Kit 3 migration of a project containing the current SVForge overlay is **not certified** because the official migration has reproducible unresolved issues (see below). Do not advertise a successful migration until the resolution criteria are met.
- **Stable versus drift:** the root `package.json` and `bun.lock` pin the exact `sv` CLI used by deterministic CI/release jobs. Generated SvelteKit dependencies use the ranges emitted by `sv create`; package managers resolve them normally and projects should commit their own lockfile. The weekly `.github/workflows/ecosystem-drift.yml` runs the floating ecosystem-drift checks (`sv@latest` and latest ecosystem dependencies). This is distinct from the optional manually dispatched npm `canary` release channel in `publish.yml`. Do not add another scheduled drift workflow.
- **Promotion is human-controlled:** after a canary or manual compatibility run passes, a reviewed PR updates the exact root `sv` pin and lockfile, this report's tested-version row, and any CLI-specific regression tests. Never make a successful `latest` run rewrite stable pins automatically. A release is not compatible merely because an upstream version was announced.

## Archived Kit 3 certification report (2026-10-24)

The historical checks below used Node.js `24.21.0`, Bun `1.3.13`, the published `sv@1.1.1`, and freshly generated projects. The framework packages resolved in the packed base/blog consumer were:

| Package                        | Resolved version |
| ------------------------------ | ---------------: |
| `sv`                           |          `1.1.1` |
| `@sveltejs/kit`                |          `3.1.0` |
| `svelte`                       |         `5.57.2` |
| `vite`                         |          `8.3.5` |
| `@sveltejs/vite-plugin-svelte` |          `7.3.1` |
| `@tailwindcss/vite`            |          `4.3.3` |
| `@sveltejs/adapter-auto`       |          `8.0.0` |
| `@sveltejs/adapter-node`       |          `6.0.0` |
| `svelte-check`                 |          `4.6.0` |
| `typescript`                   |          `6.0.3` |
| `@skeletonlabs/skeleton`       |          `5.0.1` |
| `@skeletonlabs/skeleton-svelte`|          `5.0.1` |

No package-manager `--force` or `--legacy-peer-deps` peer-resolution flags were used. The database profiles use `drizzle-kit push --force` only against disposable PostgreSQL 17 test databases.

| Real project/profile    | Artifact and package manager                                                                          | Result                                                                                                                                                 |
| ----------------------- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `base`                  | `npm pack` of SVForge CLI/add-on; Bun `1.3.13`, npm `11.19.0`, pnpm `10.12.1`, Yarn Classic `1.22.22` | All four install paths passed `svelte-check`, production build, 5 Vitest tests and an HTTP 200 smoke.                                                  |
| `base + blog/mdsvex`    | `npm pack` of SVForge and `@svforge/blog`; Bun                                                        | Passed SVForge doctor/check, `svelte-check` (0 errors/warnings), build and 5 tests.                                                                    |
| `dashboard`             | `npm pack` golden path with current SVForge and all module artifacts; Bun + disposable PostgreSQL 17  | Passed `svforge verify` (doctor, design check, Svelte check, build, tests), 57 tests and the setup/login/admin HTTP journey.                           |
| `dashboard-foundations` | Real `sv create` → compiled local addon packages → install; Bun + disposable PostgreSQL 17            | Passed schema push, build, Svelte check and 57 tests. This supplements the packed full-dashboard run; it is not counted as the packed-artifact result. |

The four package-manager runs cover the packed `base` path; the blog and database profiles were exercised with Bun. This is a targeted certification set, not a claim that every profile was run under every manager. The release workflow already covers the blocking profile matrix and consumer tarballs; this issue does not add a second cron or an exhaustive PR matrix.

### Commands used

From the repository root, after `bun install --frozen-lockfile --ignore-scripts` and `bun run build:all`:

```sh
# Packed base consumer, repeat with SF_PM=npm, SF_PM=pnpm, SF_PM=yarn
SF_PM=bun bash scripts/test-user-journey.sh --template base --sv 1.1.1

# Real generated project with the compiled blog add-on
SV_CMD='bunx sv@1.1.1' SF_PM=bun bash scripts/test-scaffold.sh base-blog

# Real dashboard and representative PostgreSQL/module profile; point these
# commands only at a fresh disposable PostgreSQL 17 test database.
CI=true TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5434/sf_dashboard_test \
  SV_CMD='bunx sv@1.1.1' SF_PM=bun bash scripts/test-scaffold.sh dashboard
CI=true TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5434/sf_dashboard_test \
  SV_CMD='bunx sv@1.1.1' SF_PM=bun bash scripts/test-scaffold.sh dashboard-foundations

# Packed full dashboard + all module artifacts (same disposable DB requirement)
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5434/sf_dashboard_test \
  SF_PM=bun bash scripts/test-user-journey.sh --template dashboard --path create --sv 1.1.1
```

The packed base/blog path can be reproduced with the following steps after `bun run build:all`:

```sh
REPO=$PWD
WORK=$(mktemp -d)
trap 'cd "$REPO"; rm -rf "$WORK"' EXIT
SOURCE=$(node scripts/user-journey.mjs source --dest "$WORK/addons" --sv 1.1.1)
SV="$WORK/addons/node_modules/.bin/sv"
CLI_TARBALL=$(find "$WORK/addons/packs" -maxdepth 1 -name 'svforge-*.tgz' | head -1)
CLI=$(node scripts/user-journey.mjs install-cli --tarball "$CLI_TARBALL" --dest "$WORK/cli")
mkdir -p "$WORK/project"
cd "$WORK/project"
"$SV" create app --template minimal --types ts --no-install --no-add-ons --no-download-check
cd app
"$SV" add "$SOURCE=template:base+testing:vitest+hooks:none" --install bun --no-download-check
mkdir -p "$WORK/blog-packs" "$WORK/addons/registry/blog"
(cd "$REPO/packages/blog" && npm pack --pack-destination "$WORK/blog-packs" --json --ignore-scripts)
tar -xzf "$(find "$WORK/blog-packs" -name '*.tgz' | head -1)" \
  -C "$WORK/addons/registry/blog" --strip-components=1
"$SV" add "file:$WORK/addons/registry/blog" --install bun --no-download-check
"$CLI" doctor
"$CLI" check
bun run check
bun run build
bun run test
```

The user-journey helper uses the equivalent packed-artifact path for SVForge and for the full module set.

## Kit 3 integration notes

A fresh `sv@1.1.1 create` emits `vite.config.ts`, package import mappings for `#lib`, and no `svelte.config.js`. SVForge and module templates use explicit-extension `#lib` imports, and the add-on no longer passes the deprecated `alias` option to `sveltekit()`. Real generated Base and Dashboard projects passed build and `svelte-check`; Base also passed Vitest and HTTP smoke, while Dashboard passed 45 Vitest tests and a `/login` dev-server smoke. The Dashboard dev log contained no `config_option_deprecated_alias` warning. Base UI add-ons and the packed `sv add` / `svforge create` consumer paths also passed. Generated Base and Dashboard configs passed the `#lib` ESM package-import resolution regression. If a project already maps `#lib/*` somewhere other than `./src/lib/*`, `sv add` now stops before writing SvelteForge files and asks the user to resolve the conflict rather than silently overriding the mapping. Vitest configs map `#lib` explicitly and retain `$lib` as a test fallback for Kit 2 projects.

Paraglide's generated `src/hooks.ts` and `src/hooks.server.ts` are exercised by current-major `svelte-check` and builds. Existing Kit 2 projects retain their native `$lib` behavior; `sv add` adds a `#lib/*` package-import mapping without injecting Kit 3's deprecated plugin alias, and module patches recognize both old `$lib` imports and new `#lib` imports for idempotency. A real Kit 2.57.0 project created by `sv@0.15.4` accepted the add-on, built successfully, and passed its 5 Vitest tests; its `svelte-check` still failed on the generated hook types, so this is compatibility evidence, not a full Kit 2 certification. `sv migrate sveltekit-3` also changes `svelte.config.js` → Vite configuration, `$lib` → `#lib`, environment APIs and adapter expectations. Review its generated `MIGRATION_TASKS.md`, especially environment, hook and adapter behavior; an exit code of zero from the migrator alone is not a completed migration.

## Kit 2 migration probe and blocker

A real Kit 2.70.3 minimal project was created with published `sv@0.15.4`, then the current SVForge npm tarball was added. Before migration its resolved versions were Svelte `5.57.2`, Vite `8.3.4`, `@sveltejs/vite-plugin-svelte` `7.3.1`, `svelte-check` `4.7.6`, and TypeScript `6.0.3`. A user-owned comment was inserted after `sv add`. The published `sv@1.1.1 migrate sveltekit-3 --tasks all --no-install --no-git-check --confirm` completed, updated the package range to Kit 3, and preserved the comment. A normal `npm install` resolved Kit 3.0.1 without peer-dependency overrides; Svelte, Vite, plugin, svelte-check and TypeScript remained at the versions above.

### Reproducing the migration probe

After `bun install --frozen-lockfile --ignore-scripts` and `bun run build:all` in the repository, these commands create the Kit 2 project and add the packed SVForge artifact. Run them in a disposable directory; the checks below intentionally include failures described in the report.

```sh
REPO=$PWD
TMP=$(mktemp -d)
trap 'cd "$REPO"; rm -rf "$TMP"' EXIT
npm install --prefix "$TMP/sv2" --no-save --no-package-lock --ignore-scripts sv@0.15.4
"$TMP/sv2/node_modules/.bin/sv" create "$TMP/app" --template minimal --types ts --no-install --no-add-ons --no-download-check
SOURCE=$(node scripts/user-journey.mjs source --dest "$TMP/addon" --sv 1.1.1)
SV="$TMP/addon/node_modules/.bin/sv"
cd "$TMP/app"
"$SV" add "$SOURCE=template:base+testing:vitest+hooks:none" --install npm --no-download-check
echo '<!-- user-owned marker: preserve me -->' >> src/routes/+page.svelte
"$SV" migrate sveltekit-3 --cwd "$TMP/app" --tasks all --no-install --no-git-check --confirm
npm install --no-audit --no-fund
grep -Fq 'user-owned marker: preserve me' src/routes/+page.svelte
npm run check       # reproduced failure: extensionless #lib/paraglide imports
npm run build       # passed
```

Use the same packed CLI for SVForge's post-migration diagnostics:

```sh
CLI_TARBALL=$(find "$TMP/addon/packs" -maxdepth 1 -name 'svforge-*.tgz' | head -1)
CLI=$(cd "$REPO" && node scripts/user-journey.mjs install-cli --tarball "$CLI_TARBALL" --dest "$TMP/cli")
"$CLI" doctor
"$CLI" check
set +e
"$CLI" upgrade base --dry-run  # reports migration conflicts; applies nothing
UPGRADE_STATUS=$?
set -e
test "$UPGRADE_STATUS" -eq 1
grep -Fq 'user-owned marker: preserve me' "$TMP/app/src/routes/+page.svelte"
```

This is **not a passing migration certification**:

- `npm run build`, `svforge doctor`, and `svforge check` passed after migration.
- `npm run check` failed on unresolved extensionless `#lib/paraglide/runtime` and `#lib/paraglide/server` imports left by the official `lib-alias` migration, with related implicit hook parameter diagnostics. This matches the open upstream Svelte CLI migration reports [#1392](https://github.com/sveltejs/cli/issues/1392) and [#1410](https://github.com/sveltejs/cli/issues/1410); do not patch the generated user project in SVForge or report this as green.
- `svforge upgrade base --dry-run` made no changes and reported recipe conflicts for files changed by migration. Its non-zero conflict result is expected to require review, not permission to overwrite migrated/user files.
- The Kit 2 project had existing generated build state. The stale Kit 2 declarations described in upstream [#1410](https://github.com/sveltejs/cli/issues/1410) are another reason to keep this migration path uncertified until the official task handles ordinary in-place projects.

### Criteria to promote Kit 2 migration support

On the same real Kit 2 + packed SVForge fixture, rerun the official migration after the upstream issues are resolved. Require: user-owned files remain byte-identical except for explicitly intended official transforms; generated `#lib` imports resolve; manual instructions are reviewed; the package-manager lockfile is updated without force flags; `svelte-check`, build and relevant tests pass; `svforge doctor` and `svforge check` pass; and `svforge upgrade --dry-run` reports conflicts without modifying files. Record the exact CLI/framework versions and update this report in a reviewed PR before claiming support.
