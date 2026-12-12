import { describe, it, expect } from 'vitest';
import type { SvApi } from 'sv';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderUiAgentGuidance, type UiProjectConfig } from '../packages/svforge/src/ui-libraries';
import { ROOT } from './helpers';
import { applyBaseMode } from '../packages/svforge/src/modes/base';
import { applyDashboardMode } from '../packages/svforge/src/modes/dashboard';
import { scaffoldedAgents, syncAgentLocaleContext } from '../packages/svforge/src/scaffolded-agents';
import { seedOfficialFoundation } from './helpers/official-foundation';

/**
 * #347 — AGENTS.md is the SOLE agent convention of a SvelteForge project.
 *
 * Decision: one file to read, one file to edit. No tool-specific instruction
 * file (Claude, Gemini, Copilot, Cursor) is scaffolded. `svforge context`
 * synchronizes only the managed Paraglide locale block; other guidance remains
 * user-editable. Instructions are advisory; routine mechanical validation is handled by
 * the project's check, lint, and build commands.
 */

describe('AGENTS.md as the sole agent convention (#347)', () => {
	it('keeps large generated payloads out of routine context without hiding verification sources (#717)', () => {
		const instructions = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');
		const graphifyIgnore = readFileSync(join(ROOT, '.graphifyignore'), 'utf8');

		expect(instructions).toContain('N’ouvre pas par défaut les gros payloads générés/embarqués');
		expect(instructions).toContain('pas une frontière de sécurité ni une garantie pour tous les agents');
		expect(instructions).toContain('packages/svforge/scripts/prebuild.ts');
		expect(instructions).toContain('peuvent être consultés explicitement');
		for (const generated of [
			'packages/*/src/templates.ts',
			'packages/svforge/src/module-recipes.ts',
			'packages/svforge/templates/base/src/lib/assets/brand-favicons.ts'
		]) {
			expect(graphifyIgnore).toContain(generated);
		}
		for (const verificationSource of [
			'packages/*/templates/',
			'packages/*/package.json',
			'packages/svforge/scripts/prebuild.ts',
			'tests/agents-md.test.ts'
		]) {
			expect(graphifyIgnore).not.toContain(verificationSource);
		}
	});

	it('is the only generated instruction file and carries the conventions', () => {
		const canonical = scaffoldedAgents('base');
		expect(canonical).toContain('# AGENTS.md');
		expect(canonical).toContain('npm run check:design');
		expect(canonical).toContain('Normal `npm run check`, `npm run lint`, and `npm run build` do not invoke it.');
		expect(canonical).toMatch(/advisory/i);
		expect(canonical).toContain('## Tailwind/Skeleton class lint (#482)');
		expect(canonical).toContain('Unknown or custom class names are errors by default');
		expect(canonical).toContain('targeted ESLint disable');
	});

	it('guides agents through inspect, approval, apply, and verify using CLI plans', () => {
		const canonical = scaffoldedAgents('base');
		expect(canonical).toContain('## SVForge CLI plans');
		expect(canonical).toContain('svforge create <dir> --template <base|dashboard> --pm <pm> --modules <ids|all> --plan --json');
		expect(canonical).toContain('svforge add <ids...> --plan --json');
		expect(canonical).toContain('Do not write or install until the user approves');
		expect(canonical).toContain('npx svforge verify');
	});

	it('requires reuse of generic components while respecting human-selected UI libraries', () => {
		const selectedUi: UiProjectConfig = {
			preferred: '@example/selected-ui',
			libraries: [{ package: '@example/selected-ui' }]
		};
		const canonical = scaffoldedAgents('base', 'npm', selectedUi);
		const packageGuidance = renderUiAgentGuidance(selectedUi);
		const repositoryInstructions = readFileSync(join(ROOT, 'AGENTS.md'), 'utf8');
		const packageInstructions = readFileSync(join(ROOT, 'packages/svforge/llms.txt'), 'utf8');

		expect(canonical).toContain('Reuse one existing Button/Input/Card/etc. and its variants');
		expect(canonical).toContain('create Button/FancyButton/CustomButton');
		expect(canonical.toLowerCase()).toContain('the agent must not install/register another ui kit');
		expect(packageGuidance).toContain('@example/selected-ui');
		expect(packageGuidance).toContain('human-selected UI/headless libraries');
		for (const instructions of [canonical, repositoryInstructions, packageInstructions]) {
			expect(instructions).not.toMatch(/ERROR[^\n]*second UI kit/i);
			expect(instructions).not.toMatch(/second UI kit[^\n]*(?:forbidden|prohibited|error)/i);
		}
	});

	it('gives every scaffold a reusable composition grammar', () => {
		const canonical = scaffoldedAgents('base');
		expect(canonical).toContain('## Composition grammar');
		expect(canonical).toContain('shell owns navigation and global context');
		expect(canonical).toContain('one dominant action');
		expect(canonical).toContain('A Card is a functional unit, not a default wrapper');
		expect(canonical).toContain('width follow the content');
	});

	it('propagates the shared AppDialog users-page golden reference into generated AGENTS.md (#603)', () => {
		const canonical = scaffoldedAgents('dashboard');
		expect(canonical).toContain('Golden references');
		expect(canonical).toContain('create/edit/invite/status flows composed through the shared `AppDialog` shell');
		expect(canonical).not.toContain('create/edit modal (`Card` + `Input`)');
	});

	it('documents the application-modal composition contract in dashboard guidance (#603)', () => {
		const dashboard = scaffoldedAgents('dashboard');
		const base = scaffoldedAgents('base');

		expect(dashboard).toContain('Application modals (#603)');
		expect(dashboard).toContain('ui/AppDialog.svelte');
		expect(dashboard).toContain('never add `animate-dialog`');
		expect(dashboard).toContain('Password fields (#603)');
		expect(dashboard).toContain('ui/PasswordInput.svelte');
		// Base has neither component: dashboard-only patterns must not leak.
		expect(base).not.toContain('AppDialog');
		expect(base).not.toContain('PasswordInput');
	});

	it('renders and refreshes configured locales, including legacy generated guidance (#438)', () => {
		const settings = { baseLocale: 'en', locales: ['en', 'fr', 'de'] };
		const generated = scaffoldedAgents('base', 'npm', undefined, settings);
		expect(generated).toContain('- baseLocale: `en`');
		expect(generated).toContain('- locales: `en`, `fr`, `de`');

		const legacy = [
			'This project ships **Paraglide** (compiler-first i18n). The scaffold starts with',
			'**fr** (baseLocale) and **en** — SVForge\'s initial locales, NOT a system limit.',
			'Locales live in settings.',
			'- **Changing the base locale**: edit `baseLocale` in `project.inlang/settings.json`.',
			'User notes survive.'
		].join('\n');
		const refreshed = syncAgentLocaleContext(legacy, settings);
		expect(refreshed.drift).toBe(true);
		expect(refreshed.content).toContain('- baseLocale: `en`');
		expect(refreshed.content).toContain('- locales: `en`, `fr`, `de`');
		expect(refreshed.content).toContain('run `svforge context` to refresh generated metadata');
		expect(refreshed.content).toContain('User notes survive.');
	});

	it('presents the showcase as an optional testing aid, never a second product (#586)', () => {
		for (const template of ['base', 'dashboard'] as const) {
			const doc = scaffoldedAgents(template);

			// Optionality is explicit and scoped: visual/manual testing only.
			expect(doc).toMatch(/Showcase is optional/i);
			expect(doc).toMatch(/visual\/manual testing aid/i);
			expect(doc).toMatch(/not a second product implementation/i);
			expect(doc).toMatch(/never re-implement a real screen/i);
			// A behaviour change alone never obliges a demo, but demos must keep building.
			expect(doc).toMatch(/NEVER requires creating or updating one/i);
			expect(doc).toMatch(/must keep building and prerendering/i);
			// The unconditional instruction that made demos mandatory is gone.
			expect(doc).not.toMatch(/^- put a module's interactive demo under/m);
			// Production exclusion is documented, with no runtime-switch claim.
			expect(doc).toMatch(/Removing showcase pages from production/i);
			expect(doc).toMatch(/There is no\s+runtime switch/i);
		}
	});

	it('carries the i18n contract: catalogs are the source of truth, generated code is off-limits (#322)', () => {
		const canonical = scaffoldedAgents('base');
		expect(canonical).toMatch(/## i18n \(Paraglide/);
		// Edit the JSON catalogs, NEVER the generated Paraglide output.
		expect(canonical).toMatch(/NEVER[\s\S]{0,80}generated/);
		expect(canonical).toMatch(/NEVER edit generated .src\/lib\/paraglide\//);
		// Locales are defaults, configured in the inlang settings file.
		expect(canonical).toMatch(/project\.inlang\/settings\.json/);
		expect(canonical).toMatch(/initial locales/i);
		// Parity is defined over EVERY configured locale, not a hard-coded pair.
		expect(canonical).toMatch(/every locale configured in .project\.inlang\/settings\.json./);
		expect(canonical).toMatch(/key parity/i);
		// Content boundary: static UI copy in catalogs, long-form content elsewhere.
		expect(canonical).toMatch(/does NOT belong in .messages\//);
		// How to extend: add a locale / change the base locale.
		expect(canonical).toMatch(/Adding a locale/);
	});

	it('names one source of truth per concern: theme, fonts, locales (#322)', () => {
		const canonical = scaffoldedAgents('base');
		expect(canonical).toMatch(/one source of truth per concern/);
		expect(canonical).toContain('src/lib/styles/svelteforge-theme.css');
		expect(canonical).toMatch(/@fontsource-variable\/\*. imports in .src\/routes\/layout\.css./);
		expect(canonical).toMatch(/messages\/\*\.json. \+ .project\.inlang\/settings\.json./);
	});

	it('scaffolds AGENTS.md and no other instruction file', () => {
		const sv = fakeSv();
		applyBaseMode(asSvApi(sv), { '/lib/base.ts': 'base' });
		expect(sv.files.has('AGENTS.md'), 'AGENTS.md must be scaffolded').toBe(true);
		for (const toolFile of ['CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursor/rules/svforge.mdc']) {
			expect(sv.files.has(toolFile), `${toolFile} must NOT be scaffolded`).toBe(false);
		}
	});

	it('dashboard scaffold writes only AGENTS.md as instruction file', () => {
		const sv = fakeSv();
		seedOfficialFoundation(sv.files);
		applyBaseMode(asSvApi(sv), { '/lib/base.ts': 'base' });
		applyDashboardMode(asSvApi(sv), { '/lib/base.ts': 'base' }, {}, 'vitest');
		expect(sv.files.has('AGENTS.md')).toBe(true);
		expect(sv.files.has('.cursor/rules/svforge.mdc')).toBe(false);
	});
});

type FakeSv = {
	dependencies: string[];
	devDependencies: string[];
	files: Map<string, string>;
	dependency: (name: string, version: string) => void;
	devDependency: (name: string, version: string) => void;
	file: (path: string, transform: (content: string) => string) => void;
};

function fakeSv(): FakeSv {
	const sv: FakeSv = {
		dependencies: [],
		devDependencies: [],
		files: new Map(),
		dependency(name) {
			this.dependencies.push(name);
		},
		devDependency(name) {
			this.devDependencies.push(name);
		},
		file(path, transform) {
			const seed = this.files.get(path) ?? (path === 'package.json' ? '{"dependencies":{"@sveltejs/kit":"^3.5.2","svelte":"^5.60.2"},"scripts":{}}' : '');
			this.files.set(path, transform(seed));
		}
	};
	return sv;
}

// FakeSv implements the SvApi surface the modes actually use; the unused
// required SvApi members are stubbed out at this single boundary.
const asSvApi = (sv: FakeSv): SvApi => sv as unknown as SvApi;
