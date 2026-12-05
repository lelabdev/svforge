import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkDesignSystem, SVFORGE_CATALOG } from '../packages/svforge/src/design-system';
import { ROOT } from './helpers';

/** Tests for the advisory catalog and focused component-reuse check. */
describe('design-system harness (#240)', () => {
	let project: string;

	beforeAll(() => {
		project = mkdtempSync(join(tmpdir(), 'sf-ds-'));
		// Minimal SvelteKit-like project
		writeFileSync(join(project, 'package.json'), JSON.stringify({ name: 'probe', dependencies: {} }));
		mkdirSync(join(project, 'src/lib/components/svforge/primitives'), { recursive: true });
		writeFileSync(join(project, 'src/lib/components/svforge/primitives/Button.svelte'), '<button>ok</button>');
		mkdirSync(join(project, 'src/lib/styles'), { recursive: true });
		writeFileSync(
			join(project, 'src/lib/styles/svelteforge-theme.css'),
			"[data-theme='svelteForge'] { --color-primary-500: oklch(60% 0.1 220); }"
		);
		mkdirSync(join(project, 'src/routes'), { recursive: true });
		writeFileSync(
			join(project, 'src/routes/layout.css'),
			"@import '../lib/styles/svelteforge-theme.css';"
		);
	});

	afterAll(() => {
		rmSync(project, { recursive: true, force: true });
	});

	it('passes a canonical project (no violations)', async () => {
		const results = await checkDesignSystem(project);
		const errors = results.filter((r) => r.status === 'error');
		expect(errors).toEqual([]);
	});

	it('passes components inside the svforge dir (ours by construction)', async () => {
		mkdirSync(join(project, 'src/lib/components/svforge/ui'), { recursive: true });
		writeFileSync(join(project, 'src/lib/components/svforge/ui/StatCard.svelte'), '<div>stat</div>');
		const results = await checkDesignSystem(project);
		expect(results.some((r) => r.message.includes('StatCard'))).toBe(false);
	});

	it('catalog entries match the real template files', () => {
		for (const [name, entry] of Object.entries(SVFORGE_CATALOG)) {
			const file = join(ROOT, 'packages/svforge/templates/base/src/lib/components/svforge', entry.path);
			expect(existsSync(file), `catalog entry ${name} → ${entry.path} missing`).toBe(true);
		}
	});

	it('catalog.json is delivered via base root files', async () => {
		const { baseRootFiles } = await import('../packages/svforge/src/templates');
		expect(Object.keys(baseRootFiles)).toContain('/svforge-catalog.json');
		expect(Object.keys(baseRootFiles)).toContain('/svforge-check.mjs');
	});

	it('scaffold guard asserts the catalog + check availability', () => {
		const script = readFileSync(join(ROOT, 'scripts/test-scaffold.sh'), 'utf-8');
		expect(script).toMatch(/svforge-catalog\.json/);
		expect(script).toMatch(/svforge-check\.mjs/);
	});


});
