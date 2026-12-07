# Scoping CI builds with a complete dist-dependency model (#656)

This page documents the fail-closed model for selecting workspace builds and tests. The default CI policy remains unchanged: workspace changes use full validation unless `ci:targeted` is explicitly selected; `ci:full` forces full validation. Tests are never omitted to make a reduced build pass.

## Why builds must account for dist consumers

Repository tests inspect built workspace output, package entry points, generated metadata, and packed packages. A test that reads an artifact omitted from the build can pass or fail for the wrong reason. `scripts/affected-scope.mjs` therefore combines the existing workspace dependency graph with a test-to-dist dependency scan. Any uncertain dependency escalates to a full build.

The repository inventory currently reports **79 dist-consuming test files: 76 unbounded and 3 bounded**. The unbounded tests include dynamic package enumeration, non-literal imports, package-manager/CLI subprocesses, guarded assertions, and dist paths that cannot be mapped confidently. This inventory is computed from test files and their local helper imports; it is not a curated exclusion list.

## Dependency analysis and fallback

`distRequirementsForFile()` follows relative imports through tests, scripts, and workspace source files. Workspace source is not automatically artifact-free: TypeScript AST import declarations are inspected for imports of `@svforge/*` packages, whose public entrypoints can resolve to built output. Literal package subpath imports are mapped to their owning workspace too.

The analysis fails closed for non-literal dynamic imports or `require`, uncertain package-manager/CLI subprocesses, guarded dist assertions, unresolved local imports, unbounded enumeration/packaging, and dist references without an identifiable workspace. A build-scope check or explanatory comment does not exempt other operations in that file. In particular, no test is trusted solely because it declares `@no-built-artifacts`, and generated-module helpers are followed like other local dependencies.

Regression tests cover the three reported false negatives: a test importing workspace source whose dependency imports an addon package; a guarded dist import alongside an unrelated variable import; and a helper with an `@no-built-artifacts` comment that imports an addon package. Existing `structure`, `cli-create`, and `package-entry` coverage remains in place. The former scope-aware shortcuts are removed: inventory guards that cannot be proven bounded remain global.

## Build and test planning

`partitionBuildSet()` allows a reduced build only when every selected test's bounded artifact requirements are inside the changed-workspace build order. Any global or uncertain consumer escalates the whole run to full build + full tests. The test selection is never reduced to avoid a failing dependency check. `scripts/ci/affected-step.mjs` translates this plan into the existing CI outputs and keeps the existing check names.

## Current limitation and measurement

The model is deliberately conservative. At present, 76 inventory tests remain unbounded, so an affected selection containing any of them must still use the full build. A reduced build has **not** been demonstrated for the updated resolver; there is no same-SHA comparative measurement to report. Do not treat earlier probe counts or CI runs as proof for this revision.

If a real isolated-addon selection continues to include global consumers, keep the full fallback and record that result. Do not move mandatory tests to a separate schedule, add filename exemptions, or weaken repository-wide assertions to manufacture a reduced-build result. Reassess the optimization if making the analysis precise would add more complexity than it removes.

## Existing same-SHA measurement workflow

The CI workflow supports explicit `full` and `targeted` dispatches for measurement without changing the default policy. For a meaningful comparison, dispatch both runs against the same probe SHA and pass the exact base SHA to the targeted run. Record the selected build set, tests actually executed, fallback reason, and wall time in the existing PR. Keep lint, typecheck, audits, generated-manifest checks, and release validation intact.
