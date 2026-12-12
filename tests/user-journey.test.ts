import { describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';

const {
	addonSpec,
	assertPackagedEntrypoints,
	extractAddon,
	goldenPathCreateArgs,
	installPackedCli,
	installPublishedCli,
	installSv,
	packLocalAddon,
	packModuleSet,
	parseUserJourneyArgs,
	resolveSource,
	resolveSvVersion
} = await import('../scripts/user-journey.mjs');

type Run = typeof import('node:child_process').execFileSync;
const noopRun = (() => {}) as unknown as Run;

/** Create a minimal addon package whose tarball only contains `files`. */
function fixtureAddon(pkg: string, { includeEntrypoints = true }: { includeEntrypoints?: boolean } = {}) {
	mkdirSync(join(pkg, 'dist'), { recursive: true });
	mkdirSync(join(pkg, 'bin'), { recursive: true });
	writeFileSync(join(pkg, 'bin', 'cli.mjs'), '#!/usr/bin/env node\n');
	if (includeEntrypoints) {
		writeFileSync(join(pkg, 'dist', 'index.js'), 'export {};\n');
		writeFileSync(join(pkg, 'dist', 'index.d.ts'), 'export {};\n');
	}
	writeFileSync(
		join(pkg, 'package.json'),
		`${JSON.stringify(
			{
				name: 'fixture-addon',
				version: '0.0.1',
				type: 'module',
				bin: { 'fixture-addon': './bin/cli.mjs' },
				exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
				files: includeEntrypoints ? ['dist/', 'bin/'] : ['bin/']
			},
			null,
			2
		)}\n`
	);
	return pkg;
}

/** A repository checkout with NO installed tooling (no node_modules). */
function journeyRoot(root: string) {
	writeFileSync(
		join(root, 'package.json'),
		`${JSON.stringify({ name: 'repo', private: true, devDependencies: { sv: '^1.1.0' } }, null, 2)}\n`
	);
	fixtureAddon(join(root, 'packages', 'svforge'));
	return root;
}

describe('external user journey smoke test (#462, #465)', () => {
	it('defaults to a local run of both journeys and keeps explicit selections', () => {
		expect(parseUserJourneyArgs([])).toEqual({ mode: 'local', version: null, templates: ['base', 'dashboard'] });
		expect(parseUserJourneyArgs(['--published', '2.0.1'])).toEqual({ mode: 'published', version: '2.0.1', templates: ['base', 'dashboard'] });
		expect(parseUserJourneyArgs(['--template', 'base'])).toEqual({ mode: 'local', version: null, templates: ['base'] });
		expect(parseUserJourneyArgs(['--published', '2.0.1', '--template', 'dashboard', '--template', 'base'])).toEqual({
			mode: 'published',
			version: '2.0.1',
			templates: ['dashboard', 'base']
		});
	});

	it('rejects an unknown argument instead of silently running the wrong journey', () => {
		expect(() => parseUserJourneyArgs(['--nope'])).toThrow(/Unknown argument/);
	});

	it('rejects --published without an exact version instead of falling back to latest', () => {
		expect(() => parseUserJourneyArgs(['--published'])).toThrow(/requires an exact version/);
		expect(() => parseUserJourneyArgs(['--published', '--template', 'base'])).toThrow(/requires an exact version/);

		const root = mkdtempSync(join(tmpdir(), 'svforge-journey-no-version-'));
		try {
			journeyRoot(root);
			expect(() => resolveSource(['--published', '--dest', join(root, 'scratch')], { root, run: noopRun })).toThrow(
				/requires an exact version/
			);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('builds the documented add-on specifier for a local tarball and an npm version', () => {
		expect(addonSpec({ source: 'file:/tmp/registry/svforge', template: 'base' })).toBe(
			'file:/tmp/registry/svforge=template:base+testing:vitest+hooks:none'
		);
		expect(addonSpec({ source: 'svforge@2.0.1', template: 'dashboard' })).toBe(
			'svforge@2.0.1=template:dashboard+testing:vitest+hooks:none'
		);
		expect(addonSpec({ source: 'svforge@2.0.1', template: 'base', hooks: 'lefthook' })).toBe(
			'svforge@2.0.1=template:base+testing:vitest+hooks:lefthook'
		);
	});

	it('keeps the CI CLI pin, package peer, and supported major in sync', () => {
		const rootPackage = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));
		const addonPackage = JSON.parse(readFileSync(join(process.cwd(), 'packages/svforge/package.json'), 'utf8'));
		const pinnedVersion = resolveSvVersion();
		const [major, minor] = pinnedVersion.split('.');
		const supportedRange = `^${major}.${minor}.0`;

		expect(pinnedVersion).toBe('1.10.0');
		expect(rootPackage.devDependencies.sv).toBe(pinnedVersion);
		expect(addonPackage.devDependencies.sv).toBe(supportedRange);
		expect(addonPackage.peerDependencies.sv).toBe(supportedRange);

		for (const entry of readdirSync(join(process.cwd(), 'packages'), { withFileTypes: true })) {
			const packagePath = join(process.cwd(), 'packages', entry.name, 'package.json');
			if (!entry.isDirectory() || !existsSync(packagePath)) continue;
			const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
			if (pkg.peerDependencies?.sv) {
				expect(pkg.peerDependencies.sv, `${pkg.name} peer dependency`).toBe(supportedRange);
				expect(pkg.devDependencies?.sv, `${pkg.name} test CLI`).toBe(supportedRange);
			}
		}
	});

	it('reads the pinned sv version instead of any checkout binary', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-sv-version-'));
		try {
			writeFileSync(join(root, 'package.json'), `${JSON.stringify({ devDependencies: { sv: '^1.1.0' } })}\n`);
			expect(resolveSvVersion(root)).toBe('1.1.0');
			expect(resolveSvVersion(root, { override: 'latest' })).toBe('latest');

			writeFileSync(join(root, 'package.json'), `${JSON.stringify({ devDependencies: {} })}\n`);
			expect(() => resolveSvVersion(root)).toThrow(/does not pin/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('installs the packed svforge CLI through npm into an external prefix', () => {
		const calls: { cmd: string; args: string[] }[] = [];
		const run = ((cmd: string, args: string[]) => {
			calls.push({ cmd, args });
		}) as unknown as Run;

		const bin = installPackedCli('/tmp/svforge-2.1.1.tgz', '/tmp/svforge-cli', { run });

		expect(calls).toHaveLength(1);
		expect(calls[0].cmd).toBe('npm');
		expect(calls[0].args).toEqual([
			'install',
			'--prefix',
			'/tmp/svforge-cli',
			'--no-save',
			'--no-package-lock',
			'--ignore-scripts',
			'/tmp/svforge-2.1.1.tgz'
		]);
		expect(bin).toBe('/tmp/svforge-cli/node_modules/.bin/svforge');
	});


	it('installs the exact published CLI in an absolute prefix, never via cwd-sensitive npx (#617)', () => {
		const calls: { cmd: string; args: string[] }[] = [];
		const run = ((cmd: string, args: string[]) => {
			calls.push({ cmd, args });
		}) as unknown as Run;
		const bin = installPublishedCli('2.2.4', '/tmp/svforge-exact-cli', { run });
		expect(bin).toBe('/tmp/svforge-exact-cli/node_modules/.bin/svforge');
		expect(calls).toHaveLength(1);
		expect(calls[0]).toEqual({
			cmd: 'npm',
			args: ['install', '--prefix', '/tmp/svforge-exact-cli', '--no-save', '--no-package-lock', '--ignore-scripts', 'svforge@2.2.4']
		});
		expect(() => installPublishedCli('latest', '/tmp/cli', { run })).toThrow(/exact npm version/);
		expect(() => installPublishedCli('^2.2.4', '/tmp/cli', { run })).toThrow(/exact npm version/);
		const journey = readFileSync(join(process.cwd(), 'scripts/test-user-journey.sh'), 'utf8');
		expect(journey).toContain('install-cli --published "$VERSION"');
		expect(journey).not.toContain('SVFORGE_CLI=(npx');
	});

	it('runs one installed CLI binary from two different app directories (#617)', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-cli-repeat-'));
		try {
			const pkg = fixtureAddon(join(root, 'package'));
			const manifest = JSON.parse(readFileSync(join(pkg, 'package.json'), 'utf8'));
			manifest.name = 'svforge';
			manifest.bin = { svforge: './bin/cli.mjs' };
			writeFileSync(join(pkg, 'package.json'), JSON.stringify(manifest));
			writeFileSync(join(pkg, 'bin/cli.mjs'), '#!/usr/bin/env node\nconsole.log("cli-ok")\n', { mode: 0o755 });
			const tarball = packLocalAddon(pkg, join(root, 'packs'));
			const bin = installPackedCli(tarball, join(root, 'cli'));
			for (const dir of ['base-create', 'dashboard-create']) {
				const cwd = join(root, dir);
				mkdirSync(cwd);
				const result = spawnSync(bin, ['--version'], { cwd, encoding: 'utf8' });
				expect(result.status, result.stderr).toBe(0);
				expect(result.stdout.trim()).toBe('cli-ok');
			}
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 30_000);

	it('acquires sv externally into the scratch prefix', () => {
		const scratch = mkdtempSync(join(tmpdir(), 'svforge-sv-scratch-'));
		try {
			const calls: { cmd: string; args: string[] }[] = [];
			const run = ((cmd: string, args: string[]) => {
				calls.push({ cmd, args });
			}) as unknown as Run;
			const bin = installSv(scratch, '1.1.0', { run });
			expect(calls).toHaveLength(1);
			expect(calls[0].cmd).toBe('npm');
			expect(calls[0].args).toContain('sv@1.1.0');
			expect(calls[0].args).toContain('--prefix');
			expect(bin).toBe(join(scratch, 'node_modules', '.bin', 'sv'));
		} finally {
			rmSync(scratch, { recursive: true, force: true });
		}
	});

	it('packs a local addon and extracts the published file set from the tarball', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-journey-fixture-'));
		try {
			const pkg = fixtureAddon(join(root, 'addon'));
			const tarball = packLocalAddon(pkg, join(root, 'packs'));
			expect(tarball.endsWith('.tgz')).toBe(true);
			const extracted = extractAddon(tarball, join(root, 'registry', 'fixture-addon'));
			expect(assertPackagedEntrypoints(extracted)).toContain('bin/cli.mjs');
			expect(assertPackagedEntrypoints(extracted)).toContain('dist/index.js');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 30_000);

	it('fails when a declared entry point is missing from the packed tarball', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-journey-missing-'));
		try {
			const pkg = fixtureAddon(join(root, 'addon'), { includeEntrypoints: false });
			const tarball = packLocalAddon(pkg, join(root, 'packs'));
			const extracted = extractAddon(tarball, join(root, 'registry', 'fixture-addon'));
			expect(() => assertPackagedEntrypoints(extracted)).toThrow(/dist\/index\.js/);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 30_000);

	it('resolves the local artifact from a scratch prefix without any checkout tooling', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-journey-root-'));
		try {
			journeyRoot(root);
			const scratch = join(root, 'scratch');
			expect(existsSync(join(root, 'node_modules'))).toBe(false);

			const source = resolveSource(['--dest', scratch], { root, run: noopRun });
			expect(source).toBe(`file:${join(scratch, 'registry', 'svforge')}`);
			expect(existsSync(join(scratch, 'registry', 'svforge', 'dist', 'index.js'))).toBe(true);
			// The repository checkout stays untouched: no node_modules is created there.
			expect(existsSync(join(root, 'node_modules'))).toBe(false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 30_000);

	it('tests the exact published version and never falls back to a checkout spec', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-journey-published-'));
		try {
			journeyRoot(root);
			const scratch = join(root, 'scratch');
			expect(resolveSource(['--published', '2.0.1', '--dest', scratch], { root, run: noopRun })).toBe('svforge@2.0.1');
			expect(resolveSource(['--published', '2.0.1', '--sv', 'latest', '--dest', scratch], { root, run: noopRun })).toBe('svforge@2.0.1');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('runs the local packed journey once in main CI and the exact published version after release', () => {
		const ci = readFileSync(join(process.cwd(), '.github', 'workflows', 'ci.yml'), 'utf8');
		const publish = readFileSync(join(process.cwd(), '.github', 'workflows', 'publish.yml'), 'utf8');
		const local = ci.indexOf('bash scripts/test-user-journey.sh --hooks lefthook');
		const published = publish.indexOf('scripts/test-user-journey.sh --published');
		const publishStep = publish.indexOf('name: Publish with Changesets');

		expect(local).toBeGreaterThan(-1);
		expect(ci).toContain("if: needs.quality.outputs.release_candidate == 'true'");
		expect(ci).toContain("SF_REUSE_PACKAGE_DIST: 'true'");
		expect(published).toBeGreaterThan(publishStep);
		// Post-publish mode must read the exact version from the release plan.
		expect(publish).toMatch(/release-plan\.json/);
		expect(publish).toMatch(/--published "\$VERSION"/);
	});

	it('runs the official foundation before the SVForge add and proves the fail-closed guard (#669)', () => {
		const journey = readFileSync(join(process.cwd(), 'scripts', 'test-user-journey.sh'), 'utf8');
		const at = (marker: string) => {
			const index = journey.indexOf(marker);
			expect(index, `journey script must contain: ${marker}`).toBeGreaterThanOrEqual(0);
			return index;
		};

		// Base: guard first, then the official Paraglide add-on, then SVForge.
		// A non-TTY canary would answer "No" to sv's dirty-tree verification (the
		// official add-ons just wrote files), so each documented SVForge add must
		// bypass it explicitly.
		for (const marker of ['base: sv add (documented install)', 'dashboard: sv add (documented install)']) {
			const start = at(marker);
			const nextStep = journey.indexOf('step "', start + marker.length);
			const section = journey.slice(start, nextStep === -1 ? undefined : nextStep);
			expect(section, `${marker} must pass --no-git-check`).toContain('--no-git-check');
		}

		const baseGuard = at('base: direct add fails closed without the official foundation (#669)');
		const baseOfficial = at('base: official Paraglide add-on (#547)');
		const baseInstall = at('base: sv add (documented install)');
		expect(baseGuard).toBeLessThan(baseOfficial);
		expect(baseOfficial).toBeLessThan(baseInstall);
		expect(journey).toContain('base: fail-closed add did not state that nothing was written');
		expect(journey).toContain("grep -q 'paraglide=languageTags'");

		// Dashboard: official Paraglide → Drizzle → Better Auth → SVForge.
		const dashboardGuard = at('dashboard: direct add fails closed without the official foundation (#669)');
		const dashboardOfficial = at('dashboard: official Paraglide + Drizzle + Better Auth (#547)');
		const dashboardInstall = at('dashboard: sv add (documented install)');
		expect(dashboardGuard).toBeLessThan(dashboardOfficial);
		expect(dashboardOfficial).toBeLessThan(dashboardInstall);
		const paraglide = at('paraglide=languageTags:en,fr+demo:no');
		const drizzle = at('drizzle=database:postgresql+client:postgres.js+docker:no');
		const betterAuth = at('better-auth=demo:');
		expect(paraglide).toBeLessThan(drizzle);
		expect(drizzle).toBeLessThan(betterAuth);
	});

	it('generates the official auth schema before the dashboard push and build (#669)', () => {
		const journey = readFileSync(join(process.cwd(), 'scripts', 'test-user-journey.sh'), 'utf8');
		const at = (marker: string) => {
			const index = journey.indexOf(marker);
			expect(index, `journey script must contain: ${marker}`).toBeGreaterThanOrEqual(0);
			return index;
		};

		// The official add-on ships a schema STUB; pushing or building before
		// `auth:schema` fails on missing user/session exports.
		const schema = at('run auth:schema');
		const push = at('drizzle-kit push --force');
		const build = at('step "dashboard: build + test"');
		expect(schema).toBeLessThan(push);
		expect(schema).toBeLessThan(build);
		expect(journey).toContain('auth:schema did not generate the SVForge role column');
	});

	it('documents direct automatic official-addon composition in the detailed guide (#645, #669)', () => {
		// Direct sv add is now the supported path; svforge create remains the
		// simplest one-command route for users who prefer project scaffolding.
		const root = readFileSync(join(process.cwd(), 'README.md'), 'utf8');
		const pkg = readFileSync(join(process.cwd(), 'packages', 'svforge', 'README.md'), 'utf8');
		const guide = readFileSync(join(process.cwd(), 'packages', 'svforge', 'docs', 'usage-guide.md'), 'utf8');
		expect(root).toContain('npx svforge create my-app --template base');
		expect(pkg).toContain('npx svforge create my-app --template base');
		expect(root).toContain('packages/svforge/docs/usage-guide.md');
		expect(guide).toContain('Direct `sv add` automatically resolves the official integrations');
		expect(guide).toContain('npx sv add svforge=template:base+testing:vitest');
		expect(guide).toContain('npx sv add svforge=template:dashboard+testing:vitest');
		expect(guide).toContain('already-applied official changes are not rolled back');
		expect(guide).toContain('npm run auth:schema');
	});

	it('keeps the heavy journey out of PR CI and exercises Lefthook in the release journey (#413)', () => {
		const ci = readFileSync(join(process.cwd(), '.github', 'workflows', 'ci.yml'), 'utf8');
		const publish = readFileSync(join(process.cwd(), '.github', 'workflows', 'publish.yml'), 'utf8');
		const journey = readFileSync(join(process.cwd(), 'scripts', 'test-user-journey.sh'), 'utf8');
		const release = readFileSync(join(process.cwd(), 'docs', 'RELEASE.md'), 'utf8');

		expect(ci).toContain('bash scripts/test-user-journey.sh --hooks lefthook');
		expect(ci).toContain("if: needs.quality.outputs.release_candidate == 'true'");
		expect(publish).not.toContain('bash scripts/test-user-journey.sh --hooks lefthook');
		expect(publish).toContain('bash scripts/test-user-journey.sh --path create');
		expect(publish).not.toContain('bash scripts/test-user-journey.sh --path create --hooks none');
		expect(release).toContain('exact tarball produced by `npm pack`');
		expect(release).toContain('no TTY');
		expect(release).toContain('hooks:none');
		expect(journey).toContain('strict Lefthook must block this commit');
		expect(journey).toContain('Lefthook allowed a commit containing a strict design-system warning');
	});
});

describe('golden path one-command creator (#470)', () => {
	it('builds the exact non-interactive svforge create argv per template', () => {
		// A base project: an opt-in module, no runtime requirement.
		expect(goldenPathCreateArgs({ dir: 'app', template: 'base' })).toEqual([
			'create',
			'app',
			'--template',
			'base',
			'--pm',
			'bun',
			'--testing',
			'vitest',
			'--modules',
			'ui_toast',
			'--yes'
		]);

		// A dashboard project: the complete canonical set implies the runtime.
		const dashboard = goldenPathCreateArgs({ dir: 'app', template: 'dashboard' });
		expect(dashboard).toEqual(expect.arrayContaining(['--modules', 'all', '--runtime', 'long-lived-node', '--yes']));
		expect(dashboard).not.toContain('--hooks');
	});

	it('omits hooks by default and forwards an explicit choice', () => {
		const defaultArgs = goldenPathCreateArgs({ dir: 'app', template: 'base' });
		expect(defaultArgs).not.toContain('--hooks');

		const explicit = goldenPathCreateArgs({ dir: 'app', template: 'base', hooks: 'lefthook' });
		expect(explicit.slice(explicit.indexOf('--hooks'), explicit.indexOf('--hooks') + 2)).toEqual(['--hooks', 'lefthook']);
	});

	it('carries the explicit add-on source — packed artifacts or the exact published version', () => {
		const local = goldenPathCreateArgs({ dir: 'app', template: 'base', addonRoot: '/tmp/registry' });
		expect(local).toContain('--addon-root');
		expect(local).toContain('/tmp/registry');
		expect(local).not.toContain('--addon-version');

		const published = goldenPathCreateArgs({ dir: 'app', template: 'dashboard', addonVersion: '2.0.1' });
		expect(published).toContain('--addon-version');
		expect(published).toContain('2.0.1');
		// Post-publish must never fall back to an implicit `latest`.
		expect(published.join(' ')).not.toMatch(/@latest/);
	});

	it('carries the release compatibility manifest for post-publish validation', () => {
		const args = goldenPathCreateArgs({ dir: 'app', template: 'dashboard', compatManifest: '/tmp/svforge-compat.json' });
		expect(args).toContain('--compat-manifest');
		expect(args).toContain('/tmp/svforge-compat.json');
		expect(args).not.toContain('--addon-version');
	});

	it('packs and extracts every module add-on into the addon-root registry', () => {
		const root = mkdtempSync(join(tmpdir(), 'svforge-golden-root-'));
		try {
			// A repository checkout with two module packages, no node_modules.
			writeFileSync(
				join(root, 'package.json'),
				`${JSON.stringify({ name: 'repo', private: true, devDependencies: { sv: '^1.1.0' } }, null, 2)}\n`
			);
			fixtureAddon(join(root, 'packages', 'svforge'));
			fixtureAddon(join(root, 'packages', 'dnd'));
			fixtureAddon(join(root, 'packages', 'ui_toast'));

			const registry = packModuleSet({ root, destination: join(root, 'scratch') });
			expect(registry).toBe(join(root, 'scratch', 'registry'));
			// svforge is packed separately by resolveSource — skipped here.
			expect(existsSync(join(registry, 'svforge'))).toBe(false);
			expect(existsSync(join(registry, 'dnd', 'bin', 'cli.mjs'))).toBe(true);
			expect(existsSync(join(registry, 'ui_toast', 'dist', 'index.js'))).toBe(true);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 60_000);

	it('wires the pre-publish golden path before publication and the exact published version after it (#470)', () => {
		const ci = readFileSync(join(process.cwd(), '.github', 'workflows', 'ci.yml'), 'utf8');
		const publish = readFileSync(join(process.cwd(), '.github', 'workflows', 'publish.yml'), 'utf8');
		const localJourney = ci.indexOf('Golden path (local package)');
		const releaseProof = publish.indexOf('scripts/stable-release-proof.mjs');
		const postPublish = publish.indexOf('Golden path (published)');
		expect(localJourney).toBeGreaterThan(-1);
		expect(releaseProof).toBeGreaterThan(-1);
		expect(postPublish).toBeGreaterThan(-1);
		// The exact-SHA CI proof must pass before publication; only published
		// artifact validation remains in the dispatch workflow.
		expect(ci).toContain("if: needs.quality.outputs.release_candidate == 'true'");
		expect(postPublish).toBeGreaterThan(releaseProof);
		// Post-publish resolves the EXACT per-package versions from the release
		// plan's compatibility manifest — never a single shared version (#470).
		expect(publish).toContain('plan.compatibility');
		expect(publish).toContain('--compat-manifest /tmp/svforge-compat.json');
	});
});
