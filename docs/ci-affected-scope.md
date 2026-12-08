# CI affected scope

The affected-scope report keeps pull-request validation proportional for documentation/artifact-only and tests-only changes. Unknown, global, release-metadata, and workspace changes retain conservative validation. Workspace changes run the complete package build and complete test suite; tests are never deferred or omitted.

## Removing redundant package builds

The quality job builds all packages before the fast generated scaffold lint. Both Base and Dashboard lint profiles consume the resulting package `dist` directories. They now set the existing `SF_REUSE_PACKAGE_DIST=true` switch so `scripts/test-scaffold.sh` verifies the build outputs exist and skips rebuilding SVForge. The generated consumer lint still runs for both profiles.

The full release scaffold matrix continues to consume the exact-SHA archived package outputs, and its artifact proof and publication workflow are unchanged. Ordinary pull-request and main jobs do not transfer artifacts.

## Validation policy

`ci:targeted` reduced-build planning and the experimental test-to-dist dependency analyzer have been removed: previous hosted comparisons ran the full build and all tests without reducing work. Workspace changes now use the existing `build:all` and complete Vitest commands. Documentation/artifact-only changes retain their existing skip behavior, and tests-only changes still build all packages while running the changed tests.
