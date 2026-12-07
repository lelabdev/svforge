# Release process

Changesets owns package version selection and package changelog generation.
After Changesets are merged to `main`,
`.github/workflows/version-packages.yml` creates or updates a **human-reviewed
Version Packages PR**. It never publishes packages. The PR includes independent
package versions, generated changelog entries, the refreshed compatibility
manifest, regenerated upgrade notes, and `.changeset/release-candidates.json`.
That reviewed manifest records the version-bumped packages plus first-time
package versions absent from npm, and remains stable across retries. GitHub
Actions must be allowed to create pull requests in the repository's Actions
settings; this change does not alter repository-wide permissions.

Stable npm publication is **never triggered by merging a PR**. After a maintainer
merges the bot-created `Version Packages` PR from `changeset-release/main`
into `main`, the exact merge commit receives the full main CI validation plus
release-only scaffold, packed-artifact journey, and documentation checks. Those
supplemental checks run once for that commit, not on ordinary merges. A
maintainer then independently dispatches `.github/workflows/publish.yml` on
`main`: select `channel=stable`, supply the merged `release_pr` number, and
enter the exact confirmation `publish-stable`. The workflow verifies that PR,
then queries the GitHub Actions API for job evidence and the built dist artifact
from completed **main push CI runs for the same immutable merge SHA**. PR,
dispatch, and newer-SHA runs cannot authorize publication. When exact proof and
dist are available, it reuses them; for an older approved SHA or incomplete /
expired evidence, it runs only the missing gates and/or rebuilds the exact-SHA
dist before publication. It then preflights tarballs and invokes the Changesets CLI directly using npm Trusted
Publishing (OIDC), with no persistent npm token. GitHub Release creation remains
separately gated. Only after the exact-version consumer, published user journey,
and compatibility-manifest golden path all pass does a separate finalizer
verify exact npm versions, push `package@version` tags, and create GitHub
Releases from package changelogs. Ordinary merges never publish stable packages.

After Changesets reports a successful npm publish, the workflow **must** verify the
exact versions are visible from the public registry before running the clean
consumer install, published user journey, and golden path. Registry metadata can
lag npm's publish acknowledgment because npm scans newly published packages
before they become installable (typically around five minutes, sometimes 15+
minutes). The visibility gate checks fresh npm metadata (with an isolated
temporary cache for every probe) for up to approximately **30 minutes**.
Only E404/ETARGET or a stale version response may be retried; unexpected
npm/authentication/network/parsing failures still fail immediately. A timeout
fails the workflow without claiming the release was not published; check the
exact package versions and their scan/review state in npmjs.com before
retrying the original approved release PR. Do not bump the package versions
or create a new release PR solely because npm visibility was delayed.

The gate also fetches the **exact tarball** named by that metadata and verifies
its mandatory sha512 `dist.integrity` and complete gzip structure before installing (#628): npm can expose
version metadata while `<name>-<version>.tgz` still answers 404, which failed an
already-published release. Only a verified 404/410 of the expected tarball URL is
retried; a checksum mismatch, an invalid artifact, an unexpected HTTP status or a
network/auth error fails immediately, and the URL is never guessed. Recovery uses
the same approved, already-merged `Version Packages` PR, not a new version.

## Release policy: grouped stable releases, optional numbered canaries (#572)

**Issues and pull requests are units of work, not releases.** Multiple reviewed
PRs and their Changesets accumulate on `main`; `Version Packages` is a
reviewable staging PR. A maintainer can merge it without publishing;
an explicit, confirmed stable workflow dispatch is required to publish. Documentation-only changes that do not alter an npm package do not
need a Changeset or release. A package change uses the appropriate
`patch`, `minor`, or `major` Changeset. Changesets independently calculates
the version for each affected package, updating dependent modules and the
`svforge` compatibility manifest as needed.

The `canary` channel is **optional**, intended to test genuine published npm
artifacts, installability, exports and generated consumer apps ahead of a stable
release. It is not a mandatory gate and not an npm publish per issue or PR.
The intended canary naming scheme is `<prospective-version>-canary.<N>`, e.g.
`2.2.1-canary.1`, `2.2.1-canary.2`, independently per public package.
Canary numbers reflect a *prospective* version, not a commitment to release
that exact stable version: a group of changes originally expected to be
`2.2.1` may legitimately become `2.3.0` or `3.0.0`. Each published
version is immutable. A stable version must be published independently from
its prerelease and only the explicit stable publication may advance `latest`.

Canary publication must be isolated from working-tree manifests and package
changelogs, use an exact revision, and never move `latest`. Verify built
tarballs from an external npm consumer and the generated SvelteKit app before
promoting the `canary` dist-tag. Ensure retry safety, version uniqueness,
rollback of partial dist-tag updates and dependency/compatibility coherence
across the 15 independently versioned packages.

**Authentication:** both stable and canary publication use npm Trusted
Publishing (OIDC), not expiring npm tokens. The GitHub workflow identity
`lelabdev/svforge/.github/workflows/publish.yml` must match the trusted
publisher configured for every package. Since this workflow moves the `canary`
dist-tag only after the published consumer checks pass, enable **Allow npm
dist-tag** in addition to **Allow npm publish**. Canary uses npm 11.21.0,
required for OIDC dist-tag operations.

**Do not merge or dispatch a release solely because a documentation or CI
policy change landed.**

## Stable and canary npm channels

- **Stable / `latest`**: `npm install svforge`. Multiple merged PRs and
  Changesets are grouped in a human-reviewed Version Packages PR. Only its
  merge only stages their versions. To publish, use **Actions → Publish →
  Run workflow** on `main`, choose `channel=stable`, provide the reviewed,
  merged `release_pr` number and enter **`publish-stable`** in `confirmation`.
  The same command resumes a failed or partial release after the fix is merged;
  merging a PR never dispatches the publisher.
- **Canary / `canary`**: `npm install svforge@canary`. In the same
  `.github/workflows/publish.yml`, choose **Run workflow → channel=canary**,
  branch `main`, and type `publish-canary` as confirmation. No stable PR
  merge, extra Git branch or automatic publication per PR is required.
  With no pending Changesets, it fails before any publication. Artifacts are
  versioned using Changesets `snapshot.useCalculatedVersion`, producing
  `2.2.1-canary.1`, `2.2.1-canary.2`, etc. If the Changesets accumulated
  for the eventual stable release warrant a `minor` or `major` instead of
  `patch`, later canaries use that newly calculated prospective version.
  Unchanged public modules retain their exact published stable versions.
- **Staging**: temporary `canary-run-<run-id>` tags isolate published
  artifacts from `canary` until pre-/post-publish consumer tests and the
  golden path pass. Only then is `canary` moved. A failed promotion restores
  prior pointers. The old `dev` tag is no longer updated (existing pointers
  may remain on npm for compatibility). Canary never modifies `latest`.
- **Operations**: `npm view svforge dist-tags --json` inspects `latest` and
  `canary`. On failure, restore only the previous `canary` pointers via
  `npm dist-tag add <package>@<previous-version> canary` (or remove a
  newly-created `canary` tag), and remove leftover `canary-run-<run-id>`
  staging tags. After the stable release consumes pending Changesets,
  another canary requires new Changesets.

### Validations for a canary

The workflow checks out an immutable `main` commit into a disposable
snapshot workspace, runs lint, typecheck, audit, builds and full tests against
the stable source, then computes prospective versions from pending Changesets.
It injects a temporary `svforge` Changeset if addons require an updated
compatibility manifest. Each changed module is built and packed; the external
consumer installation and generated SvelteKit app golden path are checked
before npm publication. Changesets publishes first under the unique staging
tag; post-publication exact-version installation and golden-path checks must
pass before advancing `canary`. No Git tag or GitHub Release is created for
canaries. The source worktree, stable changelogs and `latest` remain untouched.

## Independent versioning

Every workspace owns its version in `packages/*/package.json`. Changesets uses
independent mode (no `fixed` or `linked` groups): a package is versioned only
when selected by its Changeset or by an internal dependency rule. Adoption
leaves existing manifest versions untouched. Version preparation adds any
unchanged package version absent from npm to the candidate manifest so it is
visible in the human-reviewed Version Packages PR. The stable workflow fails
closed if that manifest omits a version `changeset publish` would publish. Do
not reset package versions to the registry during migration. The release plan
validates registry state, artifact contents, and compatibility-manifest
freshness without becoming a second version selector.

Each SVForge release still presents a single coherent distribution: the
unscoped `svforge` package is the public **distribution version** (the one
users install and run), while every `@svforge/*` module keeps its own
independent version. A module that did not change is never republished merely
because `svforge` was.

To keep those two levels coherent, the planner derives a machine-readable
**compatibility manifest** from the actual package manifests (illustrative
version numbers below, not a current release candidate):

```json
{
  "schema": 1,
  "template": { "name": "svforge", "version": "2.1.0" },
  "packages": {
    "svforge": "2.1.0",
    "@svforge/addon-kit": "2.1.0",
    "@svforge/ui_toast": "2.0.1",
    "@svforge/dnd": "2.0.3"
  }
}
```

It is embedded into the published `svforge` CLI during prebuild
(`packages/svforge/src/compat-manifest.ts`), so an ordinary
`svforge create my-app --modules all` installs the exact compatible module
versions shipped with that `svforge` — the user never selects module versions
and the CLI never resolves an implicit `latest`. The same manifest is part of
the release plan, which is what the post-publish golden path validates.
Because the manifest is embedded, a module bump that is not accompanied by a
`svforge` bump would go stale: the planner rejects a release where `svforge`
is already published while a module is being republished
(`assertCompatibilityFreshness`) — bump `svforge` and the manifest ships anew.

The release planner enforces this policy and rejects invalid SemVer, a local
version that is older than the latest published version, or a package without a
matching current entry in its `packages/*/CHANGELOG.md`. Its preflight also
rejects a release where an addon changes without bumping `svforge`, because the
published CLI would otherwise embed an outdated compatibility manifest.
Its machine-readable output follows [`release-plan.schema.json`](./release-plan.schema.json)
and contains:

- the schema version and `independent` versioning policy;
- the exact commit being released;
- the compatibility manifest (distribution version + every module version);
- every package name, version, manifest path and workspace directory;
- local package dependencies and their publication order;
- registry versions and whether the exact local version is already published;
- the changelog path and number of validated package release entries.

Each public workspace has a `CHANGELOG.md` maintained by Changesets and
`@changesets/changelog-github`, which associates release notes with their PRs.
The root `CHANGELOG.md` is retained as a historical archive; its entries are
not version inputs. Package changelogs feed `svforge upgrade` and the release
plan validator. Check them locally with:

```bash
bun run changelog:check
```

Generate the plan locally without contacting npm:

```bash
bun run release:plan
```

Query npm and save the registry-aware plan:

```bash
RELEASE_PLAN=$(mktemp)
trap 'rm -f "$RELEASE_PLAN"' EXIT
node scripts/release-plan.mjs \
  --check-registry \
  --output "$RELEASE_PLAN"
cat "$RELEASE_PLAN"
```

The planner orders local dependencies before their dependents. Independent
packages with no relationship are ordered deterministically, with scoped
`@svforge/*` packages before the unscoped `svforge` package.

The `svforge` package embeds the per-package changelog entries during its
prebuild. `svforge upgrade` prints notes between the installed recipe version
and the target recipe version. Use `--to <version>` to select an explicit
target available in the installed addon.

## Pipeline levels (#413)

Validation cost sits where it belongs:

| Trigger | Runs |
|---------|------|
| **Push to `main`** (`version-packages.yml`) | Changesets creates or updates the human-reviewed **Version Packages** PR. No npm publication or GitHub Release. |
| **Pull request** (`ci.yml`) | install, lint, typecheck, OSV audit, Better Auth stack audit, generated-manifest freshness, build, Vitest. **No PostgreSQL, no scaffold, no user journey.** A new push cancels the previous run. |
| **Push to `main`** (`ci.yml`) | Full quality + one representative Base scaffold. Only the exact merge commit of the bot's `Version Packages` PR also runs the eight remaining scaffold profiles, Base browser smoke, packed-artifact local journey, and release docs check. |
| **Merged Version Packages PR** | Stages candidates on `main`; no npm publishing. Its exact-SHA CI run supplies reusable validation proof and package dist artifacts. |
| **Explicit stable `Publish` dispatch** (`publish.yml`) | Requires `main`, `channel=stable`, the merged `release_pr`, and `confirmation=publish-stable`; validates all required jobs and dist artifact for the exact merge SHA, then performs tarball preflight, npm publication, exact consumer checks, published journeys and golden path. It does not rerun source validation or package builds. |
| **Weekly** (`ecosystem-drift.yml`) | the scaffolds (and the external journey) against the `latest` ecosystem, opening or updating a deduplicated drift issue on failure. No npm publication. |
| **Optional npm canary** (`publish.yml`, `channel=canary`) | explicit `publish-canary` confirmation on `main`; isolated numbered Changesets snapshots, packed/published consumer checks and golden-path validation, then `canary` tag promotion via OIDC. No ordinary PR, push, schedule or `latest` publication. |

## Release documentation gate

The main CI run for the exact merged `Version Packages` commit runs `node scripts/check-release-docs.mjs --check-upstream` as a blocking release-only job. The two bundled offline Svelte and
Skeleton references must match the SHA-256 hashes recorded in
`packages/svforge/docs/llms-snapshots.json`, the supported dependency
ranges and exact `sv` CLI pin, and be less than 90 days old.
Errors block publication for newly reviewed releases. Previously approved
release commits without this lock retain their original checks, so recovery
remains possible. Changes on the public documentation sites are reported as
warnings, not silently copied into a release or used to block an immutable
release retry.

To refresh the **two** snapshots, review their compatibility with the pinned
Svelte/Skeleton versions and run
`bash packages/svforge/scripts/fetch-llms-docs.sh` on a development
branch. Commit and review both updated reference files and their
version/integrity lock in a PR. Never refresh these files automatically during
production publishing. The full offline reference is retained until a
smaller, version-scoped replacement has been tested against generated agents.

## Workflow gates

On a merged Version Packages commit, `ci.yml` runs full source validation and
archives package `dist` directories. The existing `main-smoke` consumes that
artifact as the Base release profile (including its browser smoke); the eight
remaining scaffold profiles and packed local journeys reuse it. Stable
`publish.yml` first queries the GitHub Actions API for exact-SHA evidence. If
checks or dist are missing/expired, its recovery path reuses successful checks
and runs only missing validation/build work against the reviewed source SHA.
Before publication, the publisher:

1. verifies the merged release PR, exact-SHA CI run, required job conclusions,
   and matching package-dist artifact;
2. installs the pinned Bun and Node versions and restores those exact package
   outputs—no package rebuild or full source-test replay;
3. validates npm CLI 11.5.1+ and the GitHub OIDC publishing environment (no
   `npm whoami`);
4. generates the commit/version/registry plan and checks its publishable
   versions against the reviewed Version Packages candidate manifest;
5. checks existing registry versions and lets npm validate Trusted Publisher
   package-write permissions during publication (OIDC does not authorize
   `npm access list packages` or `npm whoami`);
6. runs `npm pack --dry-run --json --ignore-scripts` for every package and
   verifies exports, JavaScript, declarations, README, LICENSE, and packaged
   paths;
7. publishes only Changesets-selected versions through its CLI, with GitHub
   Release creation disabled and lifecycle scripts disabled because package
   outputs were already built and tarball-preflighted;
8. installs every exact published version in a clean TypeScript consumer and
   runs `tsc --noEmit` to validate exports and declarations;
9. reruns the user journey against the exact published `svforge` version and
   the golden path against the compatibility manifest's exact per-package
   versions;
10. only after all post-publication checks pass, verifies changed versions on
    npm, pushes their package tags, and creates GitHub Releases from matching
    package changelogs. The finalizer is idempotent.

The release-only prepublication validation on the immutable source SHA is
normally performed once by main CI: Base via `main-smoke`, the eight remaining
scaffold profiles (with PostgreSQL for DB profiles), packed-artifact journeys,
and release documentation. The publisher reuses successful checks and build
outputs on retries. For older approved releases lacking these jobs/artifacts,
or when evidence/artifacts have expired, recovery runs only the missing work
against that same SHA; publication remains blocked until every required gate
succeeds. It never trusts PR CI, a dispatch run's unrelated source SHA, a newer
commit, or a partial set of passing jobs. Canary remains an independent,
explicit path with its existing validations.

The stable publisher uses a repository-global, non-cancelling concurrency
group. Only a manual `workflow_dispatch` on `main` with the channel-specific
confirmation can run publication. Stable dispatch verifies the identity and
immutable merge commit of a bot-authored, merged `Version Packages` PR;
merging any PR (including `Version Packages`) never publishes. The Changesets action does not push tags or create GitHub Releases;
the post-validation finalizer does so only for the changed, registry-verified
versions. Third-party actions are pinned to commit SHAs.

## Resuming a failed release

After an authentication/workflow fix, **do not rerun the previous GitHub Actions
attempt**: that run uses its original workflow commit and publishing logic.
Launch a fresh dispatch from `main` after the fix is merged. Run `Publish` on
`main` with **Run workflow**, choosing `channel=stable`, entering the reviewed
merged release PR number and exact `confirmation: publish-stable`. The workflow
loads proof/recovery code from the current dispatch, while package sources and
version authorization stay pinned to the original approved merge SHA. If exact
main CI proof and an unexpired dist artifact exist, it reuses them. Otherwise,
it reuses any successful checks for that SHA and runs the missing validations
and/or one exact-SHA build. This also supports previously approved releases
whose original CI predates the release-only jobs or artifacts; the historical
#658 Dashboard smoke adjustment and pre-doc-lock fallback remain limited to the
same previously reviewed commits/contents. No retry changes the approved
version or source SHA. Publication cannot start until recovery succeeds.

The publish job checks out the **immutable reviewed release commit** for the
package sources, but loads the release planner and compatibility checks from
the **new dispatch commit on `main`**. This permits reviewed CI hotfixes
without republishing packages from a different source revision. A published
`svforge` distribution may coexist temporarily with unpublished modules
**only if its exact version and every pending module are present in the same
reviewed `.changeset/release-candidates.json`**; otherwise the compatibility
guard still blocks the release. Changelogs describe changes, but are not used
to authorize a retry. Packages remain independently versioned.

The post-publication consumer smoke test checks each exact version and its
metadata-advertised tarball with up to 60 probes, ten seconds apart. A missing
version or exact tarball HTTP 404/410 may be retried. Invalid gzip, mismatched
SHA-512 integrity, authorization and unexpected network/registry failures stay
blocking. After registry availability is confirmed, a fresh consumer install
and TypeScript resolution test run. The post-publish dashboard journey uses
its own PostgreSQL service, matching the pre-publish validation.

Changesets checks the registry before publishing. A partial publish failure
stops the job before post-publication checks, tags, or GitHub Releases. On a
rerun, Changesets skips exact versions already published and publishes the
remaining versions. If consumer or golden-path validation fails, no release
announcement is made. A later rerun validates the exact artifacts again before
the finalizer resumes; existing tags/releases are verified and never duplicated.
The release plan is regenerated from the same merged PR commit, while the
reviewed candidate manifest preserves the original publish set across retries.
This lets finalization announce packages published by an earlier partial
attempt without publishing or announcing any unselected version.

An unchanged version produces no publication or release announcement.

## Authentication and permissions

Stable npm publishing uses **Trusted Publishing (OIDC)**: no `NPM_TOKEN`, no
long-lived npm credentials, and no token rotation. A GitHub-hosted publish job
is granted `id-token: write` and uses Node 24 / npm 11.5.1+; Changesets CLI
invokes npm, which exchanges the workflow identity for a short-lived npm token.
`npm whoami` and `npm access list packages` cannot check OIDC publishing
rights and must not be reintroduced as release gates.

**One-time npm package configuration (requires the npm package owner's login
and 2FA):** for each of the 15 packages, set its Trusted Publisher to:
- Provider: GitHub Actions
- Owner: `lelabdev`
- Repository: `svforge`
- Workflow filename: `publish.yml`
- Environment: none
- Allowed actions: **Allow npm publish** and **Allow npm dist-tag** (both channels share `publish.yml`)

This can be configured from each package's npmjs.com Settings → Trusted
Publishing. Alternatively, after logging into npm locally with npm CLI
11.15.0+, the package owner can configure the entire workspace once:

```bash
for manifest in packages/*/package.json; do
  pkg=$(node -p "require('./$manifest').name")
  npm trust github "$pkg" --repo lelabdev/svforge --file publish.yml --allow-publish --yes
  sleep 2
done
```

An already configured trusted publisher may require inspection before adding
another; do not revoke an existing trust relationship without understanding it.
The account owner must authorize this first trust setup, but **future CI
publications have no npm credentials to manage**. npm verifies authorization
per package on `npm publish`. Do not print, commit, or paste npm credentials.
Both release channels now share the tokenless OIDC workflow; npm CLI
11.21.0+ is required for OIDC dist-tag operations. Configure the same trusted
publisher for both channels rather than creating two unrelated trust entries.

Do not trigger production publication without explicit maintainer authorization.

## Local preflight

Build first, then inspect all package tarballs without publishing:

```bash
bun run build:all
node scripts/release-plan.mjs --preflight
```

The preflight requires each package to contain `README.md`, `package.json`,
`LICENSE`, `dist/index.js`, `dist/index.d.ts`, and every declared export or
binary entry point.

The post-publication consumer smoke test is also available locally with a
registry-aware plan:

```bash
RELEASE_PLAN=$(mktemp)
trap 'rm -f "$RELEASE_PLAN"' EXIT
node scripts/release-plan.mjs --check-registry --output "$RELEASE_PLAN"
node scripts/npm-consumer-smoke.mjs --plan "$RELEASE_PLAN"
```

It installs exact package versions plus a temporary TypeScript compiler with
scripts disabled, generates imports for every package, and runs `tsc --noEmit`
with NodeNext resolution. This validates the real package exports and
TypeScript declarations, not just the existence of a `.d.ts` file. The smoke
test is intentionally run only after publication; unpublished local versions
cannot be tested from npm.

## Published user journey

`scripts/test-user-journey.sh` reproduces the path a **real external user**
follows (#462, hardened in #465). It starts from an empty temporary directory
and acquires the `sv` CLI from the registry into a scratch prefix — it never
reads `$REPO_ROOT/node_modules`:

```bash
bun run test:user-journey                   # pack the current build, run from tarballs
bun run test:user-journey --template base   # one journey only (no PostgreSQL needed)
bash scripts/test-user-journey.sh --published <version>  # the exact published npm version
bash scripts/test-user-journey.sh --sv latest            # acquire the latest `sv` (canary)
```

Local mode runs `npm pack`, extracts the tarball under the scratch prefix and
uses `sv add file:<extracted>` — never `file:<repo>/packages/...` and never
`--dev-root`. `--published` **requires an explicit version** (there is no
`latest` fallback), so the post-publish signal always tests the exact artifact
that was just shipped. A file missing from the npm artifact, a broken
documented install, or a project that cannot build/start therefore fails the
gate instead of being masked by the monorepo checkout. The dashboard journey
needs a reachable PostgreSQL (`TEST_DATABASE_URL`, same contract as the scaffold
suite); run `--template base` locally without one. The work is done in a
temporary directory that is removed at the end of the run (`--keep` to inspect
it).

### One-command golden path (`--path create`, #470)

`--path create` exercises the product promise directly: a single
non-interactive `svforge create ... --yes` instead of the manual
`sv create` → `sv add`. In local mode, the test npm-installs `svforge` from the
exact tarball produced by `npm pack` and invokes its installed bin, alongside a
real externally installed `sv` CLI. The CI runner has no TTY, and the default
path deliberately omits `--hooks`; `svforge create` must resolve that omission
to `hooks:none` for the addon. Explicit hook choices (including
`--hooks lefthook`) remain supported. The journey asserts the generated
`.svforge.json` records the requested template, every requested module (the
`--modules all` set is derived from the canonical registry, not a duplicated
list) and the attested runtime, then runs `svforge verify`, sets up the
PostgreSQL schema, boots the app and replays the dashboard setup/login/admin
flow.

- **Pre-publish** sources the add-ons from the packed artifacts via
  `--addon-root`. That mode **fails closed**: a requested artifact missing from
  the addon-root is an error, never a silent npm fallback, so the gate can only
  validate the CURRENT packaged artifacts.
- **Post-publish** pins the exact per-package versions from the release plan's
  compatibility manifest via `--compat-manifest <plan>`, so a module whose
  version differs from `svforge` is still tested at its own version.

```bash
# pre-publish (blocking), packed CLI + add-ons; CI is non-TTY
bash scripts/test-user-journey.sh --path create
# reproduce the no-TTY default locally (base; dashboard needs TEST_DATABASE_URL)
bash scripts/test-user-journey.sh --path create --template base </dev/null
# explicit hook override remains available
bash scripts/test-user-journey.sh --path create --template base --hooks lefthook </dev/null
# post-publish, exact per-package versions from the release plan
bash scripts/test-user-journey.sh --path create --published <version> --compat-manifest <release-plan.json>
```

Where it runs:

| Workflow | Invocation | Purpose |
|----------|-----------|---------|
| **Stable release** (`publish.yml`) | after the merged Version Packages PR: `bash scripts/test-user-journey.sh --hooks lefthook`, then `--path create` (pre-publish, blocking, non-TTY) | the documented two-step install and the one-command golden path from current packed CLI/add-ons; default hooks omission and explicit Lefthook are covered |
| **Publish, post** (`publish.yml`) | `--published "$VERSION"`, then `--path create --published "$VERSION" --compat-manifest <plan>` | the exact artifact just shipped, at its exact per-package versions |
| **Ecosystem drift** (`ecosystem-drift.yml`) | `SV_VERSION=latest bash scripts/test-user-journey.sh` from the `base` matrix entry | real install path against floating ecosystem `sv`; failures update the drift issue, not npm |
