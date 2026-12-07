import { beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { BETTER_AUTH_ADD_SPEC, DRIZZLE_ADD_SPEC } from '../packages/svforge/src/official-integrations';
import { PARAGLIDE_ADD_SPEC } from '../packages/svforge/src/i18n';

/**
 * REAL-GENERATION regression for #415 and #584.
 *
 * `sv@1.1` creates a Kit 3 project with config options inside
 * `sveltekit({ ... })` in `vite.config.ts`. The regression checks the generated
 * `#lib` package import mapping and ensures no deprecated `alias` plugin
 * option is added. A hardcoded fixture can silently drift from that shape, so this
 * scaffolds a REAL project and applies SVForge through the real CLI (`file:`
 * add-on).
 *
 * `--no-install` keeps it fast and hermetic: `sv create`/`sv add` copy files
 * without resolving dependencies, and the generated config is validated by PARSING it.
 */
const ROOT = process.cwd();
const SV_VERSION = '1.7.1';
const SVFORGE = `file:${join(ROOT, 'packages', 'svforge')}`;
const DND = `file:${join(ROOT, 'packages', 'dnd')}`;

/**
 * Run the PINNED Svelte CLI.
 *
 * The workspace already pins `sv@1.7.1` as a devDependency, so use that exact
 * binary when present: `npm exec --yes --package sv@1.7.1` re-downloads the CLI
 * on every call, and a slow registry stalled this suite past its 120s budget on
 * CI (three consecutive runs) while the identical code passed a minute earlier.
 * The fallback keeps the test usable outside an installed workspace.
 */
function runSv(args: string[], cwd: string): string {
	const localSv = join(ROOT, 'node_modules', '.bin', 'sv');
	const command = existsSync(localSv) ? localSv : null;
	if (command) {
		execFileSync(command, args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
		return '';
	}
	return execFileSync('npm', ['exec', '--yes', '--package', `sv@${SV_VERSION}`, '--', 'sv', ...args], {
		cwd,
		encoding: 'utf8',
		stdio: ['ignore', 'pipe', 'pipe']
	});
}

function ensureBuilt(pkg: string): void {
	const dir = join(ROOT, 'packages', pkg);
	if (!existsSync(join(dir, 'dist', 'index.js'))) {
		execFileSync('bun', ['run', 'build'], { cwd: dir, stdio: 'inherit' });
	}
}

/** Generate a real modern project and apply SVForge through the real CLI. */
function realScaffold(template: string): { root: string; app: string } {
	const root = mkdtempSync(join(tmpdir(), `sf415-${template}-`));
	runSv(
		['create', 'app', '--template', 'minimal', '--types', 'ts', '--no-install', '--no-add-ons', '--no-download-check'],
		root
	);
	const app = join(root, 'app');
	// #547 phase C: the official integrations must run first — SVForge only
	// extends their output (direct add fails closed otherwise).
	runSv(['add', PARAGLIDE_ADD_SPEC, '--no-install', '--no-download-check', '--no-git-check'], app);
	if (template === 'dashboard') {
		runSv(['add', DRIZZLE_ADD_SPEC, '--no-install', '--no-download-check', '--no-git-check'], app);
		runSv(['add', BETTER_AUTH_ADD_SPEC, '--no-install', '--no-download-check', '--no-git-check'], app);
	}
	runSv(['add', `${SVFORGE}=template:${template}+testing:vitest+hooks:none`, '--no-install', '--no-download-check'], app);
	return { root, app };
}

async function syntaxErrors(source: string, fileName: string): Promise<string[]> {
	const ts = await import('typescript');
	const { diagnostics } = ts.transpileModule(source, { fileName, reportDiagnostics: true });
	return (diagnostics ?? [])
		.filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error)
		.map((diagnostic) => String(diagnostic.messageText));
}

describe('modern sv layout generates a valid vite.config.ts (#415, #584)', () => {
	beforeAll(() => {
		ensureBuilt('svforge');
		ensureBuilt('dnd');
	}, 120_000);

	for (const template of ['base', 'dashboard']) {
		it(`generates a loadable config for the real ${template} template`, async () => {
			const { root, app } = realScaffold(template);
			try {
				const config = readFileSync(join(app, 'vite.config.ts'), 'utf8');
				const manifest = JSON.parse(readFileSync(join(app, 'package.json'), 'utf8'));
				const vitestConfig = readFileSync(join(app, 'vitest.config.ts'), 'utf8');
				expect(manifest.devDependencies['@sveltejs/kit']).toMatch(/^\^3\./);
				expect(manifest.imports['#lib/*']).toBe('./src/lib/*');
				writeFileSync(join(app, 'src/lib/esm-resolution-probe.mjs'), "export default 'resolved';\n");
				execFileSync(
					'node',
					['--input-type=module', '-e', "import value from '#lib/esm-resolution-probe.mjs'; if (value !== 'resolved') process.exit(1);"],
					{ cwd: app, stdio: 'pipe' }
				);
				expect(existsSync(join(app, 'svelte.config.js'))).toBe(false);
				// The path-separator regex is byte-identical…
				expect(config).toContain('filename.split(/[/\\\\]/)');
				// …no literal newline landed inside the character class…
				expect(config).not.toMatch(/split\(\/\[\/\\\\\n/);
				// The design checker is not a Vite/build gate.
				expect(config).not.toContain('svforgeDesignSystemPlugin');
				expect(config).toContain('paraglideVitePlugin({');
				expect(config).not.toMatch(/\balias\s*:/);
				expect(vitestConfig).toMatch(/'#lib': (?:fileURLToPath\(new URL\('\.\/src\/lib', import\.meta\.url\)\)|resolve\('src\/lib'\))/);
				expect(vitestConfig).toMatch(/(?:'\$lib': fileURLToPath\(new URL\('\.\/src\/lib', import\.meta\.url\)\)|\$lib: resolve\('src\/lib'\))/);
				// The result PARSES (a broken regex is an unterminated literal).
				expect(await syntaxErrors(config, 'vite.config.ts')).toEqual([]);

			} finally {
				rmSync(root, { recursive: true, force: true });
			}
		}, 120_000);
	}

	it('rejects a conflicting #lib mapping before writing any SVForge files', () => {
		const root = mkdtempSync(join(tmpdir(), 'sf584-conflicting-lib-map-'));
		try {
			runSv(
				['create', 'app', '--template', 'minimal', '--types', 'ts', '--no-install', '--no-add-ons', '--no-download-check'],
				root
			);
			const app = join(root, 'app');
			// The SVForge addon automatically resolves its official foundation
			// dependencies; install Paraglide first so this test isolates the
			// conflicting import-map preflight rather than dependency orchestration.
			runSv(['add', PARAGLIDE_ADD_SPEC, '--no-install', '--no-download-check', '--no-git-check'], app);
			const packagePath = join(app, 'package.json');
			const manifest = JSON.parse(readFileSync(packagePath, 'utf8'));
			manifest.imports['#lib/*'] = './custom/lib/*';
			writeFileSync(packagePath, `${JSON.stringify(manifest, null, 2)}\n`);
			const originalViteConfig = readFileSync(join(app, 'vite.config.ts'), 'utf8');

			let output = '';
			try {
				output = runSv(
					['add', `${SVFORGE}=template:base+testing:vitest+hooks:none`, '--no-install', '--no-download-check'],
					app
				);
			} catch (error) {
				const commandError = error as NodeJS.ErrnoException & { stdout?: Buffer; stderr?: Buffer };
				output = `${commandError.stdout?.toString() ?? ''}\n${commandError.stderr?.toString() ?? ''}`;
			}

			expect(output).toContain('SVForge cannot be applied because package.json imports["#lib/*"]');
			expect(JSON.parse(readFileSync(packagePath, 'utf8'))).toEqual(manifest);
			expect(readFileSync(join(app, 'vite.config.ts'), 'utf8')).toBe(originalViteConfig);
			expect(existsSync(join(app, 'src/lib/components/svforge/primitives/Button.svelte'))).toBe(false);
			expect(existsSync(join(app, '.svforge.json'))).toBe(false);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 120_000);

	it('composes the official Tailwind add-on after SVForge without duplicate base wiring', async () => {
		const { root, app } = realScaffold('base');
		try {
			runSv(['add', 'tailwindcss=plugins:none', '--no-install', '--no-download-check', '--no-git-check'], app);
			const config = readFileSync(join(app, 'vite.config.ts'), 'utf8');
			const stylesheet = readFileSync(join(app, 'src/routes/layout.css'), 'utf8');

			expect(config.match(/tailwindcss\(\)/g)).toHaveLength(1);
			expect(config).not.toContain('svforgeDesignSystemPlugin');
			expect(config.match(/paraglideVitePlugin\(\{/g)).toHaveLength(1);
			expect(config).toContain('sveltekit({');
			expect(stylesheet.match(/@import 'tailwindcss';/g)).toHaveLength(1);
			expect(stylesheet).toContain("@import '@skeletonlabs/skeleton';");
			expect(await syntaxErrors(config, 'vite.config.ts')).toEqual([]);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 120_000);

	it('keeps the config byte-identical when DnD is added and re-added', () => {
		const { root, app } = realScaffold('base');
		try {
			const before = readFileSync(join(app, 'vite.config.ts'), 'utf8');
			runSv(['add', DND, '--no-install', '--no-download-check'], app);
			expect(readFileSync(join(app, 'vite.config.ts'), 'utf8')).toBe(before);
			runSv(['add', DND, '--no-install', '--no-download-check'], app);
			expect(readFileSync(join(app, 'vite.config.ts'), 'utf8')).toBe(before);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	}, 120_000);
});
