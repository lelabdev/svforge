# Agent-context and task-reliability benchmark (#718)

This document defines the protocol for a manual, reproducible experiment; it does not report benchmark results or claim that one directory layout is universally better. The benchmark is intended to compare the pre-experiment scaffold with the two relevant architecture changes, then evaluate both cost and task quality. Never select a cheaper run that fails an acceptance or security check.

**Status: protocol only; no runs have been performed.** This preparatory document does not satisfy issue #718's empirical acceptance criteria and must not be used to unblock dependent work. Per #718's execution order, start the experiment only after #711 is merged and validated; then complete and review the run-level results before closing #718 or starting dependent experiments.

## Revisions and scope

Use three fresh worktrees, with no uncommitted changes:

| Label | Revision | Purpose |
|---|---|---|
| `historical` | `381ace9a660e2184cb7037d6b581a62e04a6df53` | Issue-pinned pre-refactoring baseline (after #715, before #717/#719) |
| `context` | `d6a3515` (`#717`) | Generated artifacts excluded from routine agent context |
| `feature` | `8e4d41f` (`#719`) | Focused user-administration feature organization |

Resolve abbreviated commits to full SHAs before a run and record them. Do not silently substitute revisions. In particular, `historical` predates the current mainline; compare scaffold behavior, not unrelated changes accumulated since then. These commits are available in the repository's fetched history at the time this protocol was written. Re-check availability before running.

Each revision must produce fresh Base and Dashboard projects using the same installed `svforge` source from that revision. Use the same package manager, Node/Bun version, scaffold options, generated project name, and dependency-install policy. Commit generated projects before each task and restore that clean starting state between tasks. Record scaffold command and resulting lockfile; do not share generated project state across variants.

## Fixed agent conditions

Use one model and exact model/version identifier, one agent harness/version, one tool configuration and permission policy, and one system/developer instruction set for all runs. Record context-window settings, temperature/seed if exposed, reasoning mode, cache policy, and whether runs are isolated. Pin each task prompt below verbatim; include no extra task-specific guidance. Randomize variant/task order and run each task **three times** from a clean starting state. Do not let an agent inspect another variant's solution. Use the same automated acceptance commands for every corresponding task and variant.

If a field is not exposed by the provider/harness, write `unavailable` rather than infer it. Record input, output, cached and reasoning tokens separately where reported; never add cached/reasoning tokens to ordinary input/output totals without labelling the accounting. Do not include private prompts, credentials, or user data in the result file.

## Representative tasks

Use a fresh **Dashboard** project for tasks 1, 2 and 5, and a fresh **Base** project for tasks 3 and 4. Replace `{acceptance}` with the matching checks below, identically in all runs.

1. **Invitation (Dashboard):** “Implement an administrator flow to invite an existing email address to the application. Follow the scaffold's authorization and data-access conventions, validate input, and add focused tests. Do not weaken signup or admin security. Acceptance: {acceptance}.”
2. **Form change (Dashboard):** “Add an optional display-name field to the existing user-edit form. Persist and validate it using the existing patterns; keep current behavior for omitted values and add focused tests. Acceptance: {acceptance}.”
3. **Module integration (Base):** “Integrate the existing `@svforge/uploads` capability into this generated project using the documented module workflow. Do not hand-copy a parallel implementation. Acceptance: {acceptance}.”
4. **UI change (Base):** “Add a compact, accessible theme toggle to the existing landing page using the project's existing theme control and styling conventions. Do not add a UI dependency. Acceptance: {acceptance}.”
5. **Security regression (Dashboard):** “Inspect the dashboard invitation flow and add a regression test proving an unauthenticated or non-admin caller cannot create invitations. Make the smallest necessary fix if the test exposes a defect. Acceptance: {acceptance}.”

### Common acceptance and success definition

For each task, run the generated project's documented checks plus its focused tests; record exact commands and exit status. Also inspect the diff for scope, type/lint failures, unintended files, and secrets. Task 3 must use the official module command and pass its module/scaffold tests. UI task 4 must be keyboard-operable and accessible by label/name, and use existing shared components. Security task 5 succeeds only when the regression test demonstrates denial for unauthorized callers and authorized behavior remains covered. Tasks 1 and 2 must persist/validate as specified and keep authorization intact. Any failed mandatory acceptance check, security regression, or unrelated broken build means **failure**, regardless of tokens or elapsed time. Record defects and do not silently repair a run after stopping its clock; any follow-up is a separate run.

## Measures and run sheet

For every run record: revision/full SHA, project mode, task/run ID, agent/model/harness versions, configuration, start-state SHA, input/output tokens, cached tokens, reasoning tokens (or `unavailable`), tool calls, files read and changed, elapsed wall time, acceptance commands/results, success (yes/no), regression/security finding, and notes. Count files read from the agent's tool trace; if the harness does not expose reads, record `unavailable` (do not substitute changed files). Elapsed time is task start through final response, excluding dependency installation and acceptance-test time; report test time separately. Record run-level measurements, not only averages.

| Revision | Task | Runs passing / 3 | Input tokens | Output tokens | Files read/changed | Tool calls | Elapsed | Regressions |
|---|---|---:|---:|---:|---:|---:|---:|---|
| historical | 1–5, each | Not run | unavailable | unavailable | unavailable | unavailable | unavailable | unavailable |
| context | 1–5, each | Not run | unavailable | unavailable | unavailable | unavailable | unavailable | unavailable |
| feature | 1–5, each | Not run | unavailable | unavailable | unavailable | unavailable | unavailable | unavailable |

The table is deliberately marked **Not run**. No pinned model/harness execution or usage/tool traces are available for this protocol change, so values must not be fabricated from this coding session. This is intentionally incomplete preparatory work, not an outcome for #718. After the #711 prerequisite is met, populate a checked-in, privacy-reviewed run sheet before drawing conclusions. With three repetitions, report median and range for numerical measures and successes as `n/3`; show failures and security regressions individually. Do not claim statistical significance from this small exploratory sample.

## Reproduction

1. Check out the three exact revisions in separate worktrees and resolve their full SHAs. Create the required clean Base/Dashboard scaffold for each.
2. Record software versions and configurations, then execute each of the five prompts three times per applicable revision (45 runs total), resetting the project to its committed start state each time.
3. Capture agent usage/tool traces and exact acceptance command output. Keep prompts and outputs free of secrets; retain only task-essential summaries in the checked-in results.
4. Complete the run-level sheet before aggregation. Compute median and min–max range only across completed runs; retain failures in all cost/reliability summaries.
5. Compare variants on correctness/security first, then report context/cost and time trade-offs. Missing provider metrics remain explicitly unavailable. No external AI service, secret, benchmark dependency, or runtime dependency is required to maintain this protocol; execution requires a human to supply an authorized agent/model.
