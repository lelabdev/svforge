import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = process.cwd();
const readWorkflow = (file: string) => readFileSync(join(ROOT, '.github', 'workflows', file), 'utf8');

const ci = readWorkflow('ci.yml');
const publish = readWorkflow('publish.yml');
const ecosystemDrift = readWorkflow('ecosystem-drift.yml');
const scaffoldScript = readFileSync(join(ROOT, 'scripts', 'test-scaffold.sh'), 'utf8');
const releaseProof = readFileSync(join(ROOT, 'scripts', 'stable-release-proof.mjs'), 'utf8');

const SCAFFOLD_PROFILES = [
	'base',
	'dashboard',
	'dashboard-playwright',
	'base-blog',
	'base-modules',
	'dashboard-foundations',
	'base-ui-modules',
	'dashboard-integrations',
	'create-cli'
];

/** Extract a top-level job block from a workflow file (2-space indented keys). */
function jobBlock(workflow: string, job: string): string {
	const start = workflow.indexOf(`\n  ${job}:\n`);
	if (start === -1) throw new Error(`job ${job} not found in workflow`);
	const rest = workflow.slice(start + 1);
	const next = rest.search(/\n {2}[a-zA-Z][a-zA-Z0-9_-]*:\s*\n/);
	return next === -1 ? rest : rest.slice(0, next);
}

describe('CI pipeline split (#413): fast PR CI, full release gate', () => {
	it('runs only the fast guards on every pull request', () => {
		expect(ci).toContain('bun run lint');
		expect(ci).toContain('bun run typecheck');
		expect(ci).toContain('bun run audit');
		expect(ci).toContain('scripts/better-auth-audit.mjs');
		expect(ci).toContain('scripts/check-generated.mjs');
		expect(ci).toContain("bun run --filter '*' build");
		expect(ci).toContain('bun x vitest run');
	});

	it('keeps release-only Postgres, scaffold and journey jobs off pull requests', () => {
		expect(ci).toContain("if: needs.quality.outputs.release_candidate == 'true'");
		expect(ci).toContain('POSTGRES_DB: sf_dashboard_test');
		expect(jobBlock(ci, 'release-scaffolds')).toContain('needs: [quality, main-smoke]');
		expect(jobBlock(ci, 'release-user-journey')).toContain('needs: quality');
		expect(jobBlock(ci, 'quality')).toContain("if: github.event_name == 'push' && github.ref == 'refs/heads/main'");
	});

	it('runs the representative main smoke even when the unrelated quality job fails', () => {
		const gate = ci.indexOf("github.ref == 'refs/heads/main'");
		const scaffolds = [...ci.matchAll(/test-scaffold\.sh\s+(\S+)/g)].map((match) => match[1]);
		const mainSmoke = jobBlock(ci, 'main-smoke');

		expect(scaffolds).toEqual(['base', 'dashboard', '${{', 'base']);
		expect(gate).toBeGreaterThan(-1);
		expect(ci.indexOf('test-scaffold.sh base') > ci.indexOf('Fast generated Base lint')).toBe(true);
		expect(mainSmoke).toContain('needs: quality');
		expect(mainSmoke).toContain('!cancelled()');
		expect(mainSmoke).toContain('bash scripts/test-scaffold.sh base');
	});

	it('uses affected-scope output to select fast generated scaffold lint', () => {
		expect(ci).toContain("github.event_name == 'pull_request' && '1'");
		expect(ci).toContain("contains(github.event.pull_request.labels.*.name, 'ci:full') && '0'");
		const fastScaffold = ci.slice(ci.indexOf('Fast generated scaffold lint'), ci.indexOf('# Optional reusable Docker builder'));
		expect(fastScaffold).toContain('affected-scope.json');
		expect(fastScaffold).toContain('scope.global');
		expect(fastScaffold).toContain('packageInfo.dir === "svforge"');
		expect(fastScaffold).toContain('SF_LINT_ONLY=true bash scripts/test-scaffold.sh base');
		expect(fastScaffold).toContain('SF_LINT_ONLY=true bash scripts/test-scaffold.sh dashboard');
		expect(fastScaffold).not.toContain('git diff --name-only');
		expect(fastScaffold).not.toContain('grep -Eq');
		expect(scaffoldScript).toContain('SF_LINT_ONLY:-false');
		expect(scaffoldScript).toContain('Scaffold lint-only check passed');
	});

	it('cancels superseded runs per pull request', () => {
		expect(ci).toContain("github.ref == 'refs/heads/main' && github.sha");
		expect(ci).toContain('github.event.pull_request.number || (github.ref');
		expect(ci).toContain('cancel-in-progress: true');
	});

	it('runs remaining stable prepublish validation only for the exact Version Packages merge', () => {
		for (const profile of SCAFFOLD_PROFILES.filter((profile) => profile !== 'base')) {
			expect(ci, profile).toMatch(new RegExp(`^\\s*- ${profile}$`, 'm'));
		}
		expect(jobBlock(ci, 'release-scaffolds')).not.toMatch(/^\s*- base$/m);
		const mainSmoke = jobBlock(ci, 'main-smoke');
		expect(mainSmoke).toContain('Download exact-SHA package dist outputs for release Base smoke');
		expect(mainSmoke).toContain('SF_REUSE_PACKAGE_DIST:');
		expect(mainSmoke).toContain('SF_UI_BROWSER_SMOKE:');
		expect(mainSmoke).toContain('bash scripts/test-scaffold.sh base');
		expect(ci).toContain('commits/$GITHUB_SHA/pulls?per_page=100');
		expect(ci).toContain('Release scaffold (${{ matrix.scaffold }})');
		expect(ci).toContain('bash scripts/test-scaffold.sh ${{ matrix.scaffold }}');
		expect(ci).toContain('bash scripts/test-user-journey.sh --hooks lefthook');
		expect(ci).toContain("SF_REUSE_PACKAGE_DIST: 'true'");
		expect(ci).toContain('Check pinned agent documentation');
		expect(publish).toContain('scripts/stable-release-proof.mjs');
		expect(releaseProof).toContain('actions/runs/${run.id}/jobs?per_page=100');
		expect(ci).toContain('name: stable-release-dist-${{ github.sha }}');
		expect(ci).toContain('overwrite: true');
		expect(publish).toContain('bash scripts/test-user-journey.sh --published "$VERSION"');
		expect(publish).toContain('node scripts/npm-consumer-smoke.mjs');
	});

	it('blocks publication on proof for the exact main CI run, not duplicated release gates', () => {
		expect(publish).toMatch(/needs:\s*\[authorize-release, verify-release\]/);
		const releaseJob = jobBlock(publish, 'publish');
		expect(releaseJob).toContain('needs.verify-release.outputs.ci_run_id');
		expect(releaseJob).not.toContain('Build all packages');
	});

	it('publishes stable releases only after the merged Changesets release PR passes every gate', () => {
		expect(publish).not.toMatch(/^ {2}pull_request:/m);
		expect(publish).toContain('workflow_dispatch:');
		expect(publish).toContain("inputs.channel == 'stable'");
		expect(publish).toContain("inputs.confirmation == 'publish-stable'");
		expect(publish).toContain("github.ref == 'refs/heads/main'");
		expect(publish).not.toMatch(/^\s+push:/m);
		expect(publish).not.toContain('uses: changesets/action@');
		expect(publish).toContain('run: bun run changeset:publish');
		expect(publish).not.toContain('createGithubReleases: true');
		expect(publish).toContain('Validate Changesets publication scope');
		expect(publish).toContain('node scripts/release-candidates.mjs');
		expect(publish).toContain('node scripts/finalize-releases.mjs');
		expect(publish).toContain('--commit "${{ needs.authorize-release.outputs.release_commit }}"');
		expect(publish).toContain('--head "${{ needs.authorize-release.outputs.head_sha }}"');
		expect(publish).toContain('fetch-depth: 0');
		expect(publish).toContain("npm_config_ignore_scripts: 'true'");
		const authJob = jobBlock(publish, 'authorize-release');
		expect(authJob).toContain('github.event_name == \'workflow_dispatch\'');
		expect(authJob).toContain('.merged == true');
		expect(authJob).toContain('git merge-base --is-ancestor');
		expect(authJob).toContain('release-candidates.json');
		const publishJob = jobBlock(publish, 'publish');
		expect(publishJob).toContain('contents: write');
		expect(publishJob).toContain('pull-requests: write');
		expect(publishJob).toContain('id-token: write');
		expect(publishJob).toContain('node-version: 26.14.0');
		// The post-publish dashboard exercises real PostgreSQL schema operations.
		expect(publishJob).toContain('image: postgres:17');
		expect(publishJob).toContain('POSTGRES_DB: sf_dashboard_test');
		expect(publishJob).toContain('5432:5432');
		// A fresh release dispatch uses the current smoke implementation but
		// still builds and publishes packages from the reviewed release commit.
		expect(publishJob).toContain('git show "${{ github.sha }}:scripts/npm-consumer-smoke.mjs" > scripts/npm-consumer-smoke.mjs');
		expect(publishJob).toContain('--wait-for-registry');
		expect(publishJob).toContain('package-manager-cache: false');
		expect(publishJob).not.toContain('NODE_AUTH_TOKEN');
		expect(publishJob).not.toContain('npm whoami');
		expect(publishJob).not.toContain('--check-access');
		expect(publishJob).toContain('ref: ${{ needs.authorize-release.outputs.release_commit }}');
		expect(publishJob.indexOf('Validate Changesets publication scope')).toBeLessThan(publishJob.indexOf('Publish with Changesets'));
		expect(publishJob.indexOf('Preflight release tarballs')).toBeLessThan(publishJob.indexOf('Publish with Changesets'));
		expect(publishJob.indexOf('Publish with Changesets')).toBeLessThan(publishJob.indexOf('Consumer installation smoke test'));
		expect(publishJob.indexOf('Consumer installation smoke test')).toBeLessThan(publishJob.indexOf('User journey smoke test (published)'));
		expect(publishJob.indexOf('User journey smoke test (published)')).toBeLessThan(publishJob.indexOf('Golden path (published)'));
		expect(publishJob.indexOf('Golden path (published)')).toBeLessThan(publishJob.indexOf('Finalize verified package releases'));
		expect(publishJob).not.toContain('if: always()');
		expect(publish).not.toContain('createGithubReleases: true');
		expect(publish).not.toContain("if: steps.changesets.outputs.published");
		expect(publish).not.toContain('release-plan.mjs --plan /tmp/release-plan.json --publish');
	});

	it('keeps weekly latest-ecosystem drift detection separate from npm canaries', () => {
		expect(ecosystemDrift).toContain('bun-version: latest');
		expect(ecosystemDrift).toContain('scripts/canary-issue.mjs');
		expect(ecosystemDrift).toContain("cron: '0 6 * * 1'");
		expect(ecosystemDrift).toContain('workflow_dispatch:');
	});

	it('seeds the scaffold runner package manager before invoking the addon', () => {
		const selectedManager = scaffoldScript.indexOf('packageJson.packageManager = process.argv[2]');
		const addAddon = scaffoldScript.indexOf('$SV_CMD add');

		expect(selectedManager).toBeGreaterThan(-1);
		expect(addAddon).toBeGreaterThan(selectedManager);
	});

	it('keeps design checks on their explicit command and removes build/ESLint enforcement', () => {
		expect(scaffoldScript).toContain('node svforge-check.mjs');
		expect(scaffoldScript).not.toContain('svforge/no-design-violations');
		expect(scaffoldScript).not.toContain('Vite build gate rejects duplicated Skeleton primitives');
	});

	it('runs the Base UI browser smoke through main-smoke for release candidates', () => {
		expect(scaffoldScript).toContain('if [ "$TEMPLATE" = "base" ] && [ "${SF_UI_BROWSER_SMOKE:-}" = "true" ]; then');
		expect(scaffoldScript).toContain('bun add --dev @playwright/test');
		expect(scaffoldScript).toContain('cp "$REPO_ROOT/scripts/ui-browser-smoke.test.mjs" e2e/ui-browser-smoke.test.mjs');
		expect(scaffoldScript).toContain('bunx playwright test --config playwright.ui-smoke.config.mjs --project=chromium');
		expect(jobBlock(ci, 'main-smoke')).toContain('SF_UI_BROWSER_SMOKE: ${{ needs.quality.outputs.release_candidate');
		expect(jobBlock(ci, 'release-scaffolds')).not.toContain("matrix.scaffold == 'base'");
		expect(scaffoldScript).toContain('if [ "$TEMPLATE" = "dashboard-playwright" ] && [ "${CI:-}" = "true" ]; then');
		expect(scaffoldScript).toContain('bunx playwright test e2e/auth.test.ts e2e/user-crud.test.ts e2e/users-dialog.test.ts e2e/navigation.test.ts --project=chromium');
		expect(scaffoldScript).toContain('file:$REPO_ROOT/packages/blog');
		expect(scaffoldScript).toContain('cp "$REPO_ROOT/scripts/ui-browser-contrast.test.mjs" e2e/ui-browser-contrast.test.mjs');
		expect(scaffoldScript).toContain('bunx playwright test e2e/ui-browser-contrast.test.mjs --project=chromium');
	});

	it('reuses the exact main CI dist artifact instead of rebuilding each release matrix runner', () => {
		const quality = jobBlock(ci, 'quality');
		const scaffolds = jobBlock(ci, 'release-scaffolds');
		expect(quality).toContain("bun run --filter '*' build");
		expect(quality).toContain('Archive exact package dist outputs');
		expect(scaffolds).toContain('actions/download-artifact@');
		expect(scaffolds).toContain('SF_REUSE_PACKAGE_DIST: \'true\'');
		expect(scaffolds).not.toContain("bun run --filter '*' build");
		expect(scaffolds).toContain('Restore package dist outputs');
		expect(scaffoldScript).toContain('SF_REUSE_PACKAGE_DIST:-false');

		// The full suite remains a single strict main-CI job, not a second publisher build.
		expect(quality).toContain('bun x vitest run --no-file-parallelism');
		expect(jobBlock(publish, 'publish')).not.toContain('Build all packages');
	});
});
