import { defineAddon, defineAddonOptions } from 'sv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { baseFiles, dashboardFiles, dashboardRootFiles, baseRootFiles } from './templates';
import {
	applyBaseMode,
	libImportMappingConflict,
	reconcileScaffoldFrameworkDependencies
} from './modes/base';
import { applyDashboardMode, patchAuthConfig, patchEnvConfig, patchHooksServer } from './modes/dashboard';
import { missingOfficialIntegrations, officialIntegrationsCompatibilityIssues, officialIntegrationsRequiredMessage } from './official-integrations';
import { frameworkCompatibilityFromDependencyVersion, frameworkCompatibilityIssue, frameworkVersionsFromManifest } from '@svforge/addon-kit';
import { SCAFFOLD_LOCALES } from './i18n';

// Export doctor diagnostics for programmatic use
export { doctor, printReport } from './doctor';
export type { DiagnosticResult, DoctorReport } from './doctor';
export {
	checkDesignSystem,
	SVFORGE_CATALOG,
	SKELETON_PRIMITIVES,
	DESIGN_RULE_IDS,
	DESIGN_MESSAGES,
	duplicatedSkeletonPrimitiveName
} from './design-system';
export type { CatalogEntry, Severity, DesignSystemCheckOptions } from './design-system';
export { registerUiLibrary, setPreferredUi, getRegisteredUiComponentRoots, isRegisteredUiComponent, findUnregisteredUiLibraries } from './ui-libraries';
export type { UiLibrary, UiProjectConfig } from './ui-libraries';
export { runVerify, printVerifyResult } from './verify';
export type { VerifyResult, VerifyStepResult, VerifyStepName, VerifyOptions } from './verify';
export { COMPAT_MANIFEST, assertCompatManifest, loadCompatManifest, compatibleModuleVersion } from './compat';
export type { CompatManifest } from './compat';
export {
	checkStructuralDuplicates,
	fingerprintSvelte,
	STRUCTURAL_DUPLICATION_THRESHOLD
} from './structural-duplication';
export type { StructuralDuplicate } from './structural-duplication';
export {
	MODULES,
	PRESETS,
	expandPreset,
	validateComposition
} from './module-composition';
export type { ModuleMeta, Preset } from './module-composition';
export {
	buildManifest,
	renderLlmstxt,
	mergeManifest,
	regenerateLlmstxt,
	synchronizeManifestI18n,
	MODULE_CAPABILITIES,
	DEPLOYMENT_PROFILES,
	MODULE_PROFILE_SUPPORT
} from './ai-context';
/**
 * Deprecated compatibility alias (#324): kept exported through the package
 * entry so existing imports of the old name keep working. Delegates to the
 * non-destructive planning core (planManifestEnrichContent in
 * @svforge/addon-kit) and warns once — an invalid manifest throws the
 * diagnosable JsonGuardError instead of being reset to an empty base.
 *
 * @deprecated Use `planManifestEnrich(rootDir, enrichment)` from
 *   @svforge/addon-kit (plan-then-write, non-destructive).
 */
export type { SvforgeManifest, DeploymentProfile, ModuleProfileSupport, ParaglideLocaleSettings, ManifestI18nSync } from './ai-context';
export { syncAgentLocaleContext } from './scaffolded-agents';
export type { AgentLocaleSettings } from './scaffolded-agents';

// Export upgrade command for programmatic use (#327): one diffable protocol
// for base, dashboard and standalone modules.
export {
	upgrade,
	printUpgradeResult,
	hasPlaywright,
	MODULE_RECIPES,
	BASE_RECIPE,
	DASHBOARD_RECIPE,
	changelogPackageOf,
	planUpgrade,
	applyPlan,
	sha256,
	resolveDestination,
	TRACKING_FILE
} from './upgrade';
export type {
	UpgradeFile,
	UpgradeResult,
	UpgradePlan,
	PlannedOperation,
	ApplyResult,
	UpgradeRecipe
} from './upgrade';
export { RELEASE_NOTES, entriesBetween } from './changelog';
export type { ChangelogEntry } from './changelog';
export { runAddCommand, parseAddArgs, detectPackageManager, dlxRunner, addonSpec } from './cli/add';
export type { ParsedAddArgs } from './cli/add';
export type { AddCommandOptions, AddCommandResult, AddResolvePolicy, PromptPort, SpawnPort } from './cli/add';
export { runCreateCommand, expandAllModules, parseCreateArgs } from './cli/create';
export type { CreateCommandOptions, CreateCommandResult, CreatePlan } from './cli/create';
export { buildCliPlanDocument, formatCliPlan, plannedPackage } from './cli/plan';
export type { CliPlanDocument, PlannedCommand, PlannedPackage } from './cli/plan';

export default defineAddon({
	id: 'svelteforge',
	alias: 'forge',
	shortDescription: 'SvelteForge — production-ready foundations for SvelteKit',
	homepage: 'https://github.com/lelabdev/svforge',

	options: defineAddonOptions()
		.add('template', {
			question: 'Which SvelteForge template?',
			type: 'select',
			default: 'base',
			options: [
				{ value: 'base', label: 'Base — UI kit + layouts + forms (landing, portfolio, marketing…)' },
				{ value: 'dashboard', label: 'Dashboard — base + admin dashboard + auth + DB' }
			]
		})
		.add('hooks', {
			// #416: the choice must be understandable without prior Git-hook
			// knowledge — the question states WHEN it runs, each label states
			// its practical consequence. Longer explanations live in the
			// generated next steps, not in this prompt.
			question: 'Run the optional SVForge component-reuse check before Git commits?',
			type: 'select',
			default: 'none',
			options: [
				{ value: 'none', label: 'None — no automatic commit check' },
				{ value: 'lefthook', label: 'Lefthook — run the focused design checker on UI changes' }
			]
		})
		.add('testing', {
			question: 'Which dashboard testing profile?',
			type: 'select',
			default: 'vitest',
			options: [
				{ value: 'vitest', label: 'Vitest — unit and server behavior tests' },
				{ value: 'playwright', label: 'Playwright — Vitest plus full browser tests' }
			]
		})
		.build(),

	setup: ({ unsupported, isKit, draftOptions, dependsOn, dependencyVersion, runsAfter, cwd }) => {
		if (!isKit) unsupported('SvelteForge requires SvelteKit');
		const frameworkIssue = frameworkCompatibilityFromDependencyVersion(dependencyVersion);
		if (frameworkIssue) unsupported(frameworkIssue);

		// Reject known local conflicts before the CLI can run dependencies, since
		// native addon execution writes files immediately and is not transactional.
		const importConflict = libImportMappingConflict(readFileSync(join(cwd, 'package.json'), 'utf8'));
		if (importConflict) {
			unsupported(importConflict);
			return;
		}

		// Order after official addons even when the user selected them explicitly
		// or their packages already exist. dependsOn adds the missing foundations
		// and native sv resolves/deduplicates dependencies and selected addons.
		runsAfter('paraglide');
		if (!dependencyVersion('@inlang/paraglide-js')) {
			dependsOn('paraglide', { languageTags: SCAFFOLD_LOCALES.join(','), demo: false });
		}
		if (draftOptions.template === 'dashboard') {
			runsAfter('drizzle');
			runsAfter('better-auth');
			if (!dependencyVersion('drizzle-orm')) {
				dependsOn('drizzle', { database: 'postgresql', postgresql: 'postgres.js', docker: false });
			}
			if (!dependencyVersion('better-auth')) {
				dependsOn('better-auth', { demo: [] });
			}
		}
	},

	run: ({ sv, options, packageManager, cwd, cancel }) => {
		const manifest = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as Record<string, unknown>;
		const frameworkIssue = frameworkCompatibilityIssue(frameworkVersionsFromManifest(manifest));
		if (frameworkIssue) {
			cancel(frameworkIssue);
			return;
		}
		const conflict = libImportMappingConflict(readFileSync(join(cwd, 'package.json'), 'utf8'));
		if (conflict) {
			cancel(conflict);
			return;
		}
		const template = options.template as 'base' | 'dashboard';
		// Keep the fail-closed check as defense against failed or incompatible
		// dependency orchestration; setup() requests the official addons first.
		const missing = missingOfficialIntegrations(cwd, template);
		const incompatible = officialIntegrationsCompatibilityIssues(cwd, template);
		if (missing.length > 0 || incompatible.length > 0) {
			cancel(officialIntegrationsRequiredMessage(template, packageManager, missing, incompatible));
			return;
		}
		if (template === 'dashboard') {
			// Validate upstream transform anchors before any sv.file() overlay write.
			try {
				patchAuthConfig(readFileSync(join(cwd, 'src/lib/server/auth.ts'), 'utf8'));
				patchHooksServer(readFileSync(join(cwd, 'src/hooks.server.ts'), 'utf8'));
				patchEnvConfig(readFileSync(join(cwd, 'src/env.ts'), 'utf8'));
			} catch (error) {
				cancel(`The official Dashboard foundation is incompatible: ${error instanceof Error ? error.message : String(error)} No SVForge overlay files were written.`);
				return;
			}
		}
		const testing = options.testing as 'vitest' | 'playwright';
		const hooks = options.hooks as 'none' | 'lefthook';
		// The PM the user selected in `sv` (#325) — scaffolded scripts and the
		// setup docs must never invoke an unselected package manager.
		const pm = packageManager.split('@')[0];

		// ── Shared dependencies ──
		// Pinned major ranges (#197): `latest` would silently resolve the next
		// major (v4→v5 broke the theme, #194). Bumps are explicit PRs, tested in CI.
		sv.dependency('@fontsource-variable/fira-code', '^5.3.1');
		sv.dependency('@fontsource-variable/inter', '^5.3.1');
		sv.dependency('@fontsource-variable/space-grotesk', '^5.3.1');
		sv.dependency('clsx', '^2.1.1');
		sv.dependency('phosphor-svelte', '^3.1.1');
		sv.dependency('tailwind-merge', '^3.7.3');

		sv.devDependency('@eslint/compat', '^2.1.1');
		sv.devDependency('@eslint/js', '^10.0.1');
		sv.devDependency('@skeletonlabs/skeleton', '^5.0.7');
		// Runtime components; replacing the official add-on's older compatible
		// range avoids parallel dependency/devDependency declarations.
		sv.dependency('@skeletonlabs/skeleton-svelte', '^5.0.7');
		sv.devDependency('eslint', '^10.16.0');
		sv.devDependency('eslint-config-prettier', '^10.1.9');
		sv.devDependency('eslint-plugin-svelte', '^3.24.1');
		sv.devDependency('eslint-plugin-tailwindcss', '^4.4.0');
		sv.devDependency('globals', '^17.15.0');
		sv.devDependency('prettier', '^3.10.2');
		sv.devDependency('prettier-plugin-svelte', '^4.2.0');
		sv.devDependency('prettier-plugin-tailwindcss', '^0.8.1');
		sv.devDependency('typescript-eslint', '^8.74.0');
		sv.devDependency('@tailwindcss/forms', '^0.5.11');
		sv.devDependency('@tailwindcss/typography', '^0.5.20');
		sv.devDependency('@tailwindcss/vite', '^4.3.5');
		sv.devDependency('tailwindcss', '^4.3.5');

		// ── Vite config: ensure @tailwindcss/vite plugin ──
		sv.file('vite.config.ts', (content) => {
			if (content.includes('@tailwindcss/vite')) return content;
			let updated = content;
			updated = `import tailwindcss from '@tailwindcss/vite';\n${updated}`;
			updated = updated.replace(/plugins:\s*\[\s*/, (match, offset: number) => {
				const lineStart = updated.lastIndexOf('\n', offset - 1) + 1;
				const propertyIndent = updated.slice(lineStart, offset);
				const itemIndent = match.match(/\n([ \t]*)$/)?.[1] ?? `${propertyIndent}\t`;
				return `plugins: [\n${itemIndent}tailwindcss(),\n${itemIndent}`;
			});
			return updated;
		});

		// ── Apply mode-specific files ──
		if (template === 'dashboard') {
			// Dashboard performs the canonical Base delivery itself and then adds
			// its own capabilities (#674): running Base mode here too would mean
			// two composition/tracking passes for one project.
			// (Dashboard-specific files overlay the shared delivery, #239.)
			// Preserve any selected version (e.g. yarn@4) so the generated CI
			// workflow can choose the matching major and frozen-install flag.
			applyDashboardMode(sv, baseFiles, dashboardFiles, testing, dashboardRootFiles, packageManager, hooks);
		} else {
			applyBaseMode(sv, baseFiles, baseRootFiles, hooks, pm);
		}
		// Run last so the exact version ranges declared through the sv API (and
		// the official add-ons' duplicates) are reconciled on the final manifest.
		sv.file('package.json', reconcileScaffoldFrameworkDependencies);
	},

	nextSteps: ({ options, packageManager }) => {
		// #325: the pm the user selected — scaffolded advice must never invoke
		// an unselected package manager (#416 extends this to the hook docs).
		const pm = (packageManager ?? 'npm').split('@')[0];
		const hooks = options.hooks as 'none' | 'lefthook';
		const lines = [
			`SvelteForge ${(options.template as string)} template applied!`,
			`Run \`${pm} run dev\` to start developing.`
		];
		if (options.template === 'dashboard') {
			// #547: the official add-ons generate a schema stub; the app needs the
			// real Better Auth tables before the first type-check or DB push.
			lines.push(
				`Dashboard setup: configure DATABASE_URL, then run \`${pm} run auth:schema\` (official Better Auth schema generation, includes role/disabled) and \`${pm} run db:push\` before \`${pm} run check\`.`
			);
		}
		if (hooks === 'lefthook') {
			lines.push(
				'Lefthook runs `node svforge-check.mjs` before commits that touch staged Svelte or HTML files.',
				'This optional check only detects exact component implementation copies. Remove anytime — remove the lefthook devDependency, delete .lefthook.yml, and drop the `prepare` script line.',
				`Run the same focused check manually with \`${pm} run check:design\`.`
			);
		} else {
			lines.push(
				'No automatic component-reuse check installed. Run it manually with `' + pm + ' run check:design` when useful; it is not part of check, lint or build.'
			);
		}
		return lines;
	}
});
