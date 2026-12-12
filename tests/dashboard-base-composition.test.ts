import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { applyBaseMode, reconcileScaffoldFrameworkDependencies } from '../packages/svforge/src/modes/base';
import { applyDashboardMode } from '../packages/svforge/src/modes/dashboard';
import { baseFiles, baseRootFiles, dashboardFiles, dashboardRootFiles } from '../packages/svforge/src/templates';
import { seedOfficialFoundationOnDisk } from './helpers/official-foundation';
import { ROOT } from './helpers';

/**
 * #674 — Dashboard must be the canonical Base scaffold + additive Dashboard
 * capabilities, not a second hand-maintained copy of Base.
 *
 * This is the deterministic audit the issue asks for: it renders both modes
 * into temp projects, then fails on any UNEXPLAINED difference between shared
 * artifacts or shared dependency versions. Every allowed difference is listed
 * below with its owner, so the list can only change deliberately.
 */

const DOC = join(ROOT, 'packages/svforge/docs/dashboard-composition.md');

/** Shared files Dashboard is allowed to deliver differently, and why. */
const SHARED_OVERRIDES: Record<string, string> = {
	'.svforge-versions.json': 'Upgrade baseline: records what THIS mode delivered (#327).',
	'.svforge.json': 'Project manifest: template and module list differ by mode.',
	'AGENTS.md': 'Mode-specific agent guidance (Dashboard adds auth/DB contracts).',
	'llms.txt': 'Mode-specific component/pattern map.',
	'package.json': 'Dashboard adds its own scripts and dependencies (auth, DB, setup).',
	'src/app.d.ts': 'Official Better Auth add-on owns the App namespace (#547).',
	'src/lib/components/svforge/ui/index.ts': 'Dashboard barrel re-exports its extra components (additive).',
	'src/lib/icons/core.ts': 'Dashboard icon barrel adds admin icons (additive).',
	'src/routes/+layout.svelte': 'Dashboard root layout replaces the Base navbar/footer shell.',
	'src/routes/+layout.ts': 'Dashboard disables prerendering (#439).',
	'vitest.config.ts': 'Dashboard test config: sequential DB execution at the project root (#186).'
};

/**
 * Shared dependency versions that still diverge between the two modes.
 * Phase 3 of #674 removes them: the audit fails as soon as this list and the
 * real divergence map disagree, so a fix cannot land without updating it.
 */
const KNOWN_VERSION_DIVERGENCES: Record<string, { base: string; dashboard: string; reason: string }> = {
	// #674 phase 3 harmonised the last one (Vitest): there is no remaining
	// exception. New drift fails the audit and must be justified here.
};

type Declared = { deps: Record<string, string>; devDeps: Record<string, string> };

/** `sv` stand-in: writes files like the real engine and RECORDS dependencies. */
function svWithDeclarations(root: string) {
	writeFileSync(join(root, 'package.json'), JSON.stringify({
		dependencies: {
			'@sveltejs/kit': '^3.5.2',
			svelte: '^5.60.2',
			'@skeletonlabs/skeleton': '^5.0.7',
			'@skeletonlabs/skeleton-svelte': '^5.0.7'
		}
	}));
	const declared: Declared = { deps: {}, devDeps: {} };
	const sv = {
		root,
		dependency: (name: string, version: string) => {
			declared.deps[name] = version;
		},
		devDependency: (name: string, version: string) => {
			declared.devDeps[name] = version;
		},
		file: (path: string, transform: (content: string) => string) => {
			const destination = join(root, path);
			mkdirSync(dirname(destination), { recursive: true });
			let current: string;
			try {
				current = readFileSync(destination, 'utf8');
			} catch {
				current = path === 'package.json' ? '{"scripts":{}}' : '';
			}
			const edited = transform(current);
			if (edited === '') return;
			writeFileSync(destination, edited);
		}
	};
	return { declared, sv: sv as unknown as Parameters<typeof applyBaseMode>[0] };
}

function walk(dir: string, base = dir): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		if (entry === 'node_modules' || entry === '.svelte-kit') continue;
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...walk(full, base));
		else out.push(full.slice(base.length + 1));
	}
	return out;
}

function renderBothModes(hooks: 'none' | 'lefthook' = 'none') {
	const baseDir = mkdtempSync(join(tmpdir(), 'sf-674-base-'));
	const dashDir = mkdtempSync(join(tmpdir(), 'sf-674-dash-'));
	try {
		const base = svWithDeclarations(baseDir);
		applyBaseMode(base.sv, baseFiles, baseRootFiles, hooks);

		seedOfficialFoundationOnDisk(dashDir);
		const officialOwned = {
			appTypes: readFileSync(join(dashDir, 'src/app.d.ts'), 'utf8'),
			hooks: readFileSync(join(dashDir, 'src/hooks.server.ts'), 'utf8')
		};
		const dash = svWithDeclarations(dashDir);
		// Exactly the production path since #674 phase 2: the Dashboard mode
		// performs the canonical Base delivery itself, then its own overlay.
		applyDashboardMode(dash.sv, baseFiles, dashboardFiles, 'vitest', dashboardRootFiles, 'npm', hooks);

		const basePaths = walk(baseDir);
		const dashPaths = new Set(walk(dashDir));
		const missing = basePaths.filter((path) => !dashPaths.has(path));
		const differing = basePaths.filter(
			(path) => dashPaths.has(path) && readFileSync(join(baseDir, path), 'utf8') !== readFileSync(join(dashDir, path), 'utf8')
		);

		const sharedVersions = (): Record<string, { base: string; dashboard: string }> => {
			const out: Record<string, { base: string; dashboard: string }> = {};
			for (const field of ['deps', 'devDeps'] as const) {
				for (const [name, version] of Object.entries(base.declared[field])) {
					const other = dash.declared[field][name];
					if (other !== undefined && other !== version) out[name] = { base: version, dashboard: other };
				}
			}
			return out;
		};

		const tracked = (
			JSON.parse(readFileSync(join(dashDir, '.svforge-versions.json'), 'utf8')) as {
				dashboard: { fileChecksums: Record<string, string> };
			}
		).dashboard.fileChecksums;
		// #674: the upgrade baseline is computed once, from the delivered files.
		// Verify it here — the temp project is removed when this helper returns.
		const trackingViolations = Object.entries(tracked)
			.filter(([path, checksum]) => {
				const absolute = join(dashDir, path);
				if (!existsSync(absolute)) return true;
				return createHash('sha256').update(readFileSync(absolute)).digest('hex') !== checksum;
			})
			.map(([path]) => path);

		return {
			basePaths,
			dashPaths: [...dashPaths],
			missing,
			differing,
			declared: { base: base.declared, dashboard: dash.declared },
			sharedVersions: sharedVersions(),
			officialOwned,
			deliveredHooks: readFileSync(join(dashDir, 'src/hooks.server.ts'), 'utf8'),
			deliveredAppTypes: readFileSync(join(dashDir, 'src/app.d.ts'), 'utf8'),
			tracked,
			trackingViolations
		};
	} finally {
		rmSync(baseDir, { recursive: true, force: true });
		rmSync(dashDir, { recursive: true, force: true });
	}
}

/** Render one mode and expose the Git-hook artifacts the option controls. */
function renderMode(mode: 'base' | 'dashboard', hooks: 'none' | 'lefthook') {
	const dir = mkdtempSync(join(tmpdir(), `sf-674-${mode}-${hooks}-`));
	try {
		if (mode === 'dashboard') seedOfficialFoundationOnDisk(dir);
		const recorder = svWithDeclarations(dir);
		if (mode === 'base') applyBaseMode(recorder.sv, baseFiles, baseRootFiles, hooks);
		else applyDashboardMode(recorder.sv, baseFiles, dashboardFiles, 'vitest', dashboardRootFiles, 'npm', hooks);
		const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as {
			scripts?: Record<string, string>;
		};
		return {
			paths: walk(dir),
			hasLefthookConfig: existsSync(join(dir, '.lefthook.yml')),
			prepare: pkg.scripts?.prepare ?? '',
			devDeps: recorder.declared.devDeps
		};
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

const rendered = renderBothModes();

describe('Dashboard is the Base scaffold plus additive capabilities (#674)', () => {
	it('delivers every Base file', () => {
		expect(rendered.basePaths.length).toBeGreaterThan(50);
		expect(rendered.missing, `Base files missing from Dashboard: ${rendered.missing.join(', ')}`).toEqual([]);
	});

	it('differs from Base only in the documented overrides', () => {
		expect(rendered.differing.sort()).toEqual(Object.keys(SHARED_OVERRIDES).sort());
	});

	it('delivers every Base dependency to Dashboard', () => {
		// The reviewer follow-up on #675: version parity alone would not notice a
		// Base dependency that Dashboard silently stops declaring.
		const baseDeps = { ...rendered.declared.base.deps, ...rendered.declared.base.devDeps };
		const dashDeps = { ...rendered.declared.dashboard.deps, ...rendered.declared.dashboard.devDeps };
		const dropped = Object.keys(baseDeps).filter((name) => dashDeps[name] === undefined);
		expect(dropped, `Base dependencies missing from Dashboard: ${dropped.join(', ')}`).toEqual([]);
	});

	it('keeps one dependency authority for shared packages', () => {
		// The divergence map must match the documented exceptions EXACTLY: a fix
		// (or a new drift) fails here until the list is updated deliberately.
		const expected = Object.fromEntries(
			Object.entries(KNOWN_VERSION_DIVERGENCES).map(([name, entry]) => [
				name,
				{ base: entry.base, dashboard: entry.dashboard }
			])
		);
		expect(rendered.sharedVersions).toEqual(expected);
	});

	it('documents every override and every known divergence', () => {
		const doc = readFileSync(DOC, 'utf-8');
		for (const path of Object.keys(SHARED_OVERRIDES)) {
			expect(doc, `dashboard-composition.md must explain "${path}"`).toContain(path);
		}
		for (const [name, entry] of Object.entries(KNOWN_VERSION_DIVERGENCES)) {
			expect(doc, `dashboard-composition.md must record the ${name} divergence`).toContain(name);
			expect(doc).toContain(entry.reason.split(' ')[0]);
		}
	});

	it('reconciles current sv Kit 3 defaults with the certified scaffold stack without downgrading user choices', () => {
		const generated = {
			dependencies: {
				'@inlang/paraglide-js': '^3.5.0',
				'@skeletonlabs/skeleton-svelte': '^5.0.0'
			},
			devDependencies: {
				'@inlang/paraglide-js': '^3.2.2',
				'@skeletonlabs/skeleton-svelte': '^5.0.7',
				'@sveltejs/kit': '^3.2.0',
				'@sveltejs/vite-plugin-svelte': '^7.3.1',
				'@sveltejs/adapter-auto': '^8.0.1',
				svelte: '^5.57.3',
				vite: '^8.3.8',
				'svelte-check': '^4.7.8'
			}
		};
		const actual = JSON.parse(reconcileScaffoldFrameworkDependencies(JSON.stringify(generated)));
		expect(actual.devDependencies['@sveltejs/kit']).toBe('^3.5.2');
		expect(actual.devDependencies['@sveltejs/vite-plugin-svelte']).toBe('^7.3.3');
		expect(actual.devDependencies['@sveltejs/adapter-auto']).toBe('^10.0.0');
		expect(actual.devDependencies.svelte).toBe('^5.60.2');
		expect(actual.devDependencies.vite).toBe('^8.4.2');
		expect(actual.devDependencies['svelte-check']).toBe('^4.8.0');
		expect(actual.dependencies['@skeletonlabs/skeleton-svelte']).toBe('^5.0.7');
		expect(actual.devDependencies['@skeletonlabs/skeleton-svelte']).toBeUndefined();
		expect(actual.devDependencies['@inlang/paraglide-js']).toBeUndefined();

		const alreadyNewer = JSON.parse(reconcileScaffoldFrameworkDependencies(JSON.stringify({
			devDependencies: { '@sveltejs/kit': '^3.5.0', svelte: '^5.61.0', vite: '^8.5.0' }
		})));
		expect(alreadyNewer.devDependencies.svelte).toBe('^5.61.0');
		expect(alreadyNewer.devDependencies.vite).toBe('^8.5.0');
	});

	it('rejects unsupported Kit 2 projects instead of rewriting their framework dependencies', () => {
		const kit2 = { dependencies: {}, devDependencies: { '@sveltejs/kit': '^2.70.0', svelte: '^5.57.3' } };
		expect(() => reconcileScaffoldFrameworkDependencies(JSON.stringify(kit2))).toThrow(/Unsupported @sveltejs\/kit range/);
	});

	it('keeps the reference manifests and the uploads testpack honest about their versions', () => {
		const manifest = (template: string) => {
			const path = join(ROOT, `packages/svforge/templates/${template}/package.json`);
			const pkg = JSON.parse(readFileSync(path, 'utf-8')) as {
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			};
			return { ...pkg.dependencies, ...pkg.devDependencies } as Record<string, string>;
		};

		// The hand-maintained template manifests mirror what the composer declares
		// for that mode — otherwise they are a second, silent source of truth.
		const base = manifest('base');
		const dashboard = manifest('dashboard');
		for (const field of ['deps', 'devDeps'] as const) {
			for (const [name, version] of Object.entries(rendered.declared.base[field])) {
				if (base[name] !== undefined) expect(base[name], `templates/base package.json ${name}`).toBe(version);
			}
			for (const [name, version] of Object.entries(rendered.declared.dashboard[field])) {
				if (dashboard[name] !== undefined) expect(dashboard[name], `templates/dashboard package.json ${name}`).toBe(version);
			}
		}

		// The optional uploads testpack must not drag in a different Vitest than
		// the mode it installs into (phase 3 removes the remaining exception).
		const uploads = readFileSync(join(ROOT, 'packages/uploads/src/index.ts'), 'utf-8');
		const match = uploads.match(/devDependency\('vitest',\s*'([^']+)'\)/);
		expect(match, 'uploads testpack declares a Vitest version').not.toBeNull();
		expect(match![1]).toBe(rendered.declared.dashboard.devDeps.vitest);
	});

	it('computes the upgrade baseline once, from the delivered files', () => {
		// The canonical delivery + the Dashboard overlay are recorded in ONE
		// baseline: every tracked path exists and matches its SHA-256.
		expect(Object.keys(rendered.tracked).length).toBeGreaterThan(50);
		expect(rendered.trackingViolations, `stale or missing tracked files: ${rendered.trackingViolations.join(', ')}`).toEqual(
			[]
		);
		// Official-owned files are delivered by the add-ons, never tracked as ours.
		expect(rendered.tracked['src/app.d.ts']).toBeUndefined();
		expect(rendered.tracked['src/hooks.server.ts']).toBeUndefined();
	});

	it('forwards the Lefthook selection to BOTH modes (#674 review B-01)', () => {
		for (const mode of ['base', 'dashboard'] as const) {
			const on = renderMode(mode, 'lefthook');
			expect(on.hasLefthookConfig, `${mode}: .lefthook.yml`).toBe(true);
			expect(on.prepare, `${mode}: prepare script`).toContain('lefthook install');
			expect(on.devDeps.lefthook, `${mode}: lefthook dependency`).toBe('^2.3.1');

			const off = renderMode(mode, 'none');
			expect(off.hasLefthookConfig, `${mode}: no .lefthook.yml by default`).toBe(false);
			expect(off.prepare, `${mode}: no prepare script by default`).toBe('');
			expect(off.devDeps.lefthook, `${mode}: no lefthook dependency by default`).toBeUndefined();

			// Enabling the option may only ADD the hook artifacts — the rest of the
			// generated project must stay identical (no unrelated drift).
			const added = on.paths.filter((path) => !off.paths.includes(path)).sort();
			expect(added, `${mode}: files added by the Lefthook option`).toEqual(['.lefthook.yml']);
			const addedDeps = Object.keys(on.devDeps).filter((name) => off.devDeps[name] === undefined);
			expect(addedDeps, `${mode}: dependencies added by the Lefthook option`).toEqual(['lefthook']);
		}
	});

	it('keeps the shared Base→Dashboard contract identical for both hook modes', () => {
		const withoutHooks = renderBothModes('none');
		const withHooks = renderBothModes('lefthook');

		expect(withHooks.missing).toEqual([]);
		expect(withHooks.differing.sort()).toEqual(withoutHooks.differing.sort());
		expect(withHooks.sharedVersions).toEqual(withoutHooks.sharedVersions);
		expect(withHooks.trackingViolations).toEqual([]);
	});

	it('extends the official-owned wiring instead of overwriting it', () => {
		// #547: the official Better Auth/Drizzle add-on owns these files. The
		// Dashboard composition must keep the official contract and only ADD its
		// own policy on top — never re-emit the Base copies.
		expect(rendered.deliveredAppTypes).toBe(rendered.officialOwned.appTypes);
		for (const marker of ['svelteKitHandler', 'auth.api.getSession', 'handleSvforgePolicy', 'paraglideMiddleware']) {
			expect(rendered.deliveredHooks, `hooks.server.ts must keep ${marker}`).toContain(marker);
		}
	});
});
