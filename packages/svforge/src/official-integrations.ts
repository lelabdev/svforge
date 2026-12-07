/**
 * Official-integration preflight (#547 phase C).
 *
 * SVForge extends the official Paraglide / Drizzle / Better Auth foundations.
 * The add-on declares them through sv's native conditional dependency graph;
 * this module validates the resulting artifacts before writing SVForge files.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PARAGLIDE_ADD_SPEC, SCAFFOLD_LOCALES } from './i18n';

export type ScaffoldTemplate = 'base' | 'dashboard';

/** Files the official `sv add paraglide` integration generates. */
export const PARAGLIDE_FILES = [
	'project.inlang/settings.json',
	'src/hooks.server.ts',
	'src/hooks.ts'
] as const;

/** Additional files the official Drizzle + Better Auth integrations generate. */
export const AUTH_DB_FILES = ['src/lib/server/auth.ts', 'src/lib/server/db/index.ts', 'src/env.ts'] as const;

/** Non-interactive official add-on specs (same values as `svforge create`). */
export const DRIZZLE_ADD_SPEC = 'drizzle=database:postgresql+client:postgres.js+docker:no';
export const BETTER_AUTH_ADD_SPEC = 'better-auth=demo:';

type Inspection = {
	exists: (path: string) => boolean;
	read: (path: string) => string;
};

const defaultInspection: Inspection = {
	exists: (path) => existsSync(path),
	read: (path) => readFileSync(path, 'utf8')
};

/**
 * Official artifacts missing from `cwd`. The hooks file must also carry the
 * Paraglide middleware (and, for the dashboard, the Better Auth handler):
 * a hand-written hook without them would silently ship a broken project.
 */
export function missingOfficialIntegrations(
	cwd: string,
	template: ScaffoldTemplate,
	inspection: Inspection = defaultInspection
): string[] {
	const missing: string[] = [];
	for (const file of PARAGLIDE_FILES) {
		if (!inspection.exists(join(cwd, file))) missing.push(file);
	}
	if (template === 'dashboard') {
		for (const file of AUTH_DB_FILES) {
			if (!inspection.exists(join(cwd, file))) missing.push(file);
		}
	}
	const hooksPath = join(cwd, 'src/hooks.server.ts');
	if (inspection.exists(hooksPath)) {
		const hooks = inspection.read(hooksPath);
		if (!hooks.includes('paraglideMiddleware')) missing.push('src/hooks.server.ts (paraglide handle)');
		if (template === 'dashboard' && !hooks.includes('svelteKitHandler')) {
			missing.push('src/hooks.server.ts (better-auth handler)');
		}
	}
	return missing;
}

/** Reject a Dashboard foundation incompatible with its PostgreSQL domain schema. */
export function officialIntegrationsCompatibilityIssues(
	cwd: string,
	template: ScaffoldTemplate,
	inspection: Inspection = defaultInspection
): string[] {
	const issues: string[] = [];
	const settingsPath = join(cwd, 'project.inlang/settings.json');
	if (inspection.exists(settingsPath)) {
		try {
			const settings = JSON.parse(inspection.read(settingsPath)) as { locales?: unknown };
			const locales = settings.locales;
			if (!Array.isArray(locales) || !SCAFFOLD_LOCALES.every((locale) => locales.includes(locale))) {
				issues.push('project.inlang/settings.json must include both en and fr locales');
			}
		} catch {
			issues.push('project.inlang/settings.json is not valid JSON');
		}
	}
	if (template !== 'dashboard') return issues;
	const configPath = join(cwd, 'drizzle.config.ts');
	const dbPath = join(cwd, 'src/lib/server/db/index.ts');
	if (!inspection.exists(configPath) || !/dialect\s*:\s*['"]postgresql['"]/.test(inspection.read(configPath))) {
		issues.push('drizzle.config.ts must configure the PostgreSQL dialect');
	}
	if (!inspection.exists(dbPath) || !/from\s+['"]drizzle-orm\/postgres-js['"]/.test(inspection.read(dbPath))) {
		issues.push('src/lib/server/db/index.ts must use the postgres.js Drizzle client');
	}
	if (!inspection.exists(join(cwd, 'package.json'))) {
		issues.push('package.json must declare the official PostgreSQL client');
	} else {
		try {
			const pkg = JSON.parse(inspection.read(join(cwd, 'package.json'))) as {
				dependencies?: Record<string, string>;
				devDependencies?: Record<string, string>;
			};
			if (!(pkg.dependencies?.postgres || pkg.devDependencies?.postgres)) {
				issues.push('package.json must declare the postgres client');
			}
		} catch {
			issues.push('package.json is not valid JSON');
		}
	}
	return issues;
}

/** `npx --yes` / `bunx` / `pnpm dlx` runner for the selected package manager. */
function runner(packageManager: string): string {
	switch (packageManager.split('@')[0]) {
		case 'bun':
			return 'bunx';
		case 'pnpm':
			return 'pnpm dlx';
		default:
			return 'npx --yes';
	}
}

/**
 * Explain missing or incompatible official artifacts. Native `sv` dependencies
 * may already have run, so do not claim they were rolled back.
 */
export function officialIntegrationsRequiredMessage(
	template: ScaffoldTemplate,
	packageManager = 'npm',
	missing: string[] = [],
	incompatible: string[] = []
): string {
	const dlx = runner(packageManager);
	const commands = [`${dlx} sv add "${PARAGLIDE_ADD_SPEC}"`];
	if (template === 'dashboard') {
		commands.push(`${dlx} sv add "${DRIZZLE_ADD_SPEC}"`, `${dlx} sv add "${BETTER_AUTH_ADD_SPEC}"`);
	}
	return [
		`SVForge ${template} could not safely extend the official Svelte integrations.`,
		...(missing.length ? ['', 'Missing artifacts:', ...missing.map((item) => `  - ${item}`)] : []),
		...(incompatible.length ? ['', 'Incompatible foundation:', ...incompatible.map((item) => `  - ${item}`)] : []),
		'',
		'No SVForge overlay files were written. Official addons already applied by sv are not rolled back.',
		'Inspect or repair the official foundation, then run the SVForge add again.',
		'',
		'For manual recovery, apply the expected official integrations:',
		...commands.map((command, index) => `  ${index + 1}. ${command}`),
		'',
		`Alternative: npx svforge create <dir> --template ${template} --pm ${packageManager.split('@')[0]}`
	].join('\n');
}
