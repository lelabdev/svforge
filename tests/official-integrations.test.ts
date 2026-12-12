import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import svforgeAddon from '../packages/svforge/src/index';
import {
	DRIZZLE_ADD_SPEC,
	BETTER_AUTH_ADD_SPEC,
	missingOfficialIntegrations,
	officialIntegrationsCompatibilityIssues,
	officialIntegrationsRequiredMessage
} from '../packages/svforge/src/official-integrations';
import { OFFICIAL_FOUNDATION_FILES } from './helpers/official-foundation';

/**
 * #547 phase C — a direct `sv add svforge=…` must never run without the
 * official Paraglide/Drizzle/Better Auth output. The preflight fails closed
 * BEFORE any write and states the supported manual sequence.
 */
const fullProject = (): Map<string, string> => {
	const files = new Map<string, string>(Object.entries(OFFICIAL_FOUNDATION_FILES));
	files.set('project.inlang/settings.json', '{"baseLocale":"fr","locales":["fr","en"]}');
	files.set('src/hooks.ts', "export const reroute = (request) => request.url.pathname;");
	files.set('package.json', JSON.stringify({ dependencies: { 'drizzle-orm': '^0.0.0', 'better-auth': '^1.0.0', postgres: '^3.0.0' } }));
	return files;
};

const inspect = (files: Map<string, string>) => ({
	exists: (path: string) => files.has(path),
	read: (path: string) => files.get(path) ?? ''
});

describe('official-integration preflight (#547 phase C)', () => {
	it('reports every missing artifact on an empty project', () => {
		const missing = missingOfficialIntegrations('', 'base', inspect(new Map()));
		expect(missing).toEqual(['project.inlang/settings.json', 'src/hooks.server.ts', 'src/hooks.ts']);
		const dashboard = missingOfficialIntegrations('', 'dashboard', inspect(new Map()));
		expect(dashboard).toEqual(
			expect.arrayContaining(['src/lib/server/auth.ts', 'src/lib/server/db/index.ts', 'src/env.ts'])
		);
	});

	it('accepts the complete official output for both templates', () => {
		const files = fullProject();
		expect(missingOfficialIntegrations('', 'base', inspect(files))).toEqual([]);
		expect(missingOfficialIntegrations('', 'dashboard', inspect(files))).toEqual([]);
	});

	it('base needs only Paraglide; dashboard additionally needs auth/DB', () => {
		const files = new Map<string, string>();
		for (const path of ['project.inlang/settings.json', 'src/hooks.server.ts', 'src/hooks.ts']) {
			files.set(path, fullProject().get(path) ?? '');
		}
		expect(missingOfficialIntegrations('', 'base', inspect(files))).toEqual([]);
		expect(missingOfficialIntegrations('', 'dashboard', inspect(files))).toEqual([
			'src/lib/server/auth.ts',
			'src/lib/server/db/index.ts',
			'src/env.ts'
		]);
	});

	it('rejects a Paraglide locale selection that omits scaffold-supported copy', () => {
		const files = fullProject();
		files.set('project.inlang/settings.json', '{"locales":["en","de"]}');
		expect(officialIntegrationsCompatibilityIssues('', 'base', inspect(files))).toEqual([
			'project.inlang/settings.json must include both en and fr locales'
		]);
	});

	it('rejects a non-PostgreSQL or non-postgres.js Dashboard foundation', () => {
		const files = fullProject();
		files.set('drizzle.config.ts', "export default { dialect: 'sqlite' };");
		files.set('src/lib/server/db/index.ts', "import { drizzle } from 'drizzle-orm/better-sqlite3';");
		files.set('package.json', JSON.stringify({ dependencies: { 'drizzle-orm': '^0.0.0', 'better-auth': '^1.0.0' } }));
		expect(officialIntegrationsCompatibilityIssues('', 'dashboard', inspect(files))).toEqual([
			'drizzle.config.ts must configure the PostgreSQL dialect',
			'src/lib/server/db/index.ts must use the postgres.js Drizzle client',
			'package.json must declare the postgres client'
		]);
	});

	it('accepts a Postgres.js-backed PostgreSQL Dashboard foundation', () => {
		expect(officialIntegrationsCompatibilityIssues('', 'dashboard', inspect(fullProject()))).toEqual([]);
	});

	it('detects a hooks file that lacks the official handles', () => {
		const files = fullProject();
		files.set('src/hooks.server.ts', 'export const handle = async ({ resolve }) => resolve();');
		expect(missingOfficialIntegrations('', 'base', inspect(files))).toEqual([
			'src/hooks.server.ts (paraglide handle)'
		]);
		expect(missingOfficialIntegrations('', 'dashboard', inspect(files))).toEqual([
			'src/hooks.server.ts (paraglide handle)',
			'src/hooks.server.ts (better-auth handler)'
		]);
	});

	it('states the exact supported sequence, package-manager aware', () => {
		const base = officialIntegrationsRequiredMessage('base', 'bun@1.3.0', ['src/hooks.ts']);
		expect(base).toContain('bunx sv add');
		expect(base).toContain('No SVForge overlay files were written');
		expect(base).toContain('not rolled back');

		const dashboard = officialIntegrationsRequiredMessage('dashboard', 'pnpm@9', [], ['SQLite is unsupported']);
		expect(dashboard).toContain('Incompatible foundation');
		expect(dashboard).toContain('SQLite is unsupported');
		expect(dashboard).toContain(`pnpm dlx sv add "${DRIZZLE_ADD_SPEC}"`);
		expect(dashboard).toContain(`pnpm dlx sv add "${BETTER_AUTH_ADD_SPEC}"`);
		expect(dashboard).toContain('--template dashboard');
	});

	it('declares native dependencies and ordering for Base and Dashboard', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'sf-direct-setup-'));
		try {
			writeFileSync(join(dir, 'package.json'), '{"name":"app","imports":{}}');
			for (const template of ['base', 'dashboard'] as const) {
				for (const alreadyInstalled of [false, true]) {
					const dependencies: string[] = [];
					const order: string[] = [];
					await svforgeAddon.setup?.({
						cwd: dir,
						isKit: true,
						draftOptions: { template },
						dependencyVersion: (pkg: string) => ({ '@sveltejs/kit': '^3.5.2', svelte: '^5.60.2', '@skeletonlabs/skeleton': '^5.0.7', '@skeletonlabs/skeleton-svelte': '^5.0.7' } as Record<string, string>)[pkg] ?? (alreadyInstalled ? '1.0.0' : undefined),
						dependsOn: (id: string) => dependencies.push(id),
						runsAfter: (id: string) => order.push(id),
						unsupported: (reason: string) => { throw new Error(reason); }
					} as never);
					expect(dependencies).toEqual(alreadyInstalled ? [] : template === 'base' ? ['paraglide'] : ['paraglide', 'drizzle', 'better-auth']);
					expect(order).toEqual(template === 'base' ? ['paraglide'] : ['paraglide', 'drizzle', 'better-auth']);
				}
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('rejects a conflicting import map before requesting native dependencies', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'sf-direct-setup-conflict-'));
		try {
			writeFileSync(join(dir, 'package.json'), '{"name":"app","imports":{"#lib/*":"./custom/lib/*"}}');
			const dependencies: string[] = [];
			const unsupported: string[] = [];
			await svforgeAddon.setup?.({
				cwd: dir,
				isKit: true,
				draftOptions: { template: 'base' },
				dependencyVersion: (pkg: string) => ({ '@sveltejs/kit': '^3.5.2', svelte: '^5.60.2' } as Record<string, string>)[pkg],
				dependsOn: (id: string) => dependencies.push(id),
				runsAfter: () => undefined,
				unsupported: (reason: string) => unsupported.push(reason)
			} as never);
			expect(dependencies).toEqual([]);
			expect(unsupported[0]).toContain('package.json imports["#lib/*"]');
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it('cancels the add-on before writing any file', async () => {
		const dir = mkdtempSync(join(tmpdir(), 'sf-direct-'));
		try {
			writeFileSync(join(dir, 'package.json'), '{"name":"app","dependencies":{"@sveltejs/kit":"^3.5.2","svelte":"^5.60.2"},"imports":{}}');
			const writes: string[] = [];
			const dependencies: string[] = [];
			const messages: string[] = [];
			const sv = {
				dependency: (name: string) => dependencies.push(name),
				devDependency: (name: string) => dependencies.push(name),
				file: (path: string) => writes.push(path)
			};
			await svforgeAddon.run({
				sv: sv as never,
				cwd: dir,
				packageManager: 'bun',
				cancel: (message: string) => messages.push(message),
				options: { template: 'dashboard', testing: 'vitest', hooks: 'none' },
				dependencyVersion: () => undefined,
				language: 'ts',
				isKit: true,
				directory: { src: 'src', lib: 'src/lib', kitRoutes: 'src/routes' },
				file: {
					viteConfig: 'vite.config.ts',
					typeConfig: 'tsconfig.json',
					stylesheet: 'src/routes/layout.css',
					package: 'package.json',
					gitignore: '.gitignore',
					getRelative: ({ to }: { to: string }) => to,
					findUp: (filename: string) => filename
				}
			} as never);

			expect(messages).toHaveLength(1);
			expect(messages[0]).toContain('could not safely extend');
			expect(messages[0]).toContain('No SVForge overlay files were written');
			// Fail closed: no file write, no dependency change.
			expect(writes).toEqual([]);
			expect(dependencies).toEqual([]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
