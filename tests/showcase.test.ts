import { describe, expect, it, afterEach } from 'vitest';
import { compile } from 'svelte/compiler';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_CONTRACTS } from '../packages/addon-kit/src/index';
import { ROOT, tempProject } from './helpers';
import { createBaseProject, createDashboardProject, diskSv } from './helpers/fixtures';

/**
 * #586 — the showcase is the design-system gallery at `/showcase`, and installed
 * modules contribute their own child demo (`/showcase/<module>`) as composable
 * route files plus a `meta.ts`. The index discovers them with a build-time glob,
 * so a plain Base project imports nothing and renders no empty section.
 */

const BASE = join(ROOT, 'packages/svforge/templates/base');
const INDEX = join(BASE, 'src/routes/showcase/+page.svelte');
const DND_TEMPLATE = join(ROOT, 'packages/dnd/templates/src/routes/showcase/dnd');

/** Every tracked source file that could reference the old gallery route. */
function sourceFiles(dir: string): string[] {
	const out: string[] = [];
	for (const entry of readdirSync(dir)) {
		if (['node_modules', 'dist', '.svelte-kit', '.worktrees', 'graphify-out'].includes(entry)) continue;
		// A changeset documents the rename and may name the previous path.
		if (entry === '.changeset') continue;
		const full = join(dir, entry);
		if (statSync(full).isDirectory()) out.push(...sourceFiles(full));
		else if (/\.(svelte|ts|js|mjs|json|sh|md)$/.test(entry)) out.push(full);
	}
	return out;
}

/**
 * Historical release notes must keep describing the previous route accurately.
 * Changesets generates changelog Markdown and the distributable TS mirror;
 * neither is a live route or active developer guidance.
 */
function isReleaseHistory(file: string): boolean {
	return file.endsWith('/CHANGELOG.md')
		|| file === join(ROOT, 'packages/svforge/src/changelog.ts');
}

describe('showcase route convention (#586)', () => {
	it('renamed the gallery to /showcase without leaving the old path behind', () => {
		const offenders = sourceFiles(ROOT)
			.filter((file) => !file.endsWith('tests/showcase.test.ts'))
			.filter((file) => !isReleaseHistory(file))
			.filter((file) => readFileSync(file, 'utf-8').includes('demo-ui'))
			.map((file) => file.slice(ROOT.length + 1));

		expect(offenders, `stale /demo-ui references: ${offenders.join(', ')}`).toEqual([]);
		expect(existsSync(join(BASE, 'src/routes/showcase/+page.svelte'))).toBe(true);
		expect(existsSync(join(BASE, 'src/routes/demo-ui'))).toBe(false);
	});

	it('preserves historical route names in changelogs while checking active sources', () => {
		for (const packageName of ['addon-kit', 'dnd', 'svforge']) {
			expect(isReleaseHistory(join(ROOT, `packages/${packageName}/CHANGELOG.md`))).toBe(true);
		}
		expect(isReleaseHistory(join(ROOT, 'packages/svforge/src/changelog.ts'))).toBe(true);
		expect(isReleaseHistory(join(ROOT, 'packages/svforge/README.md'))).toBe(false);
		expect(isReleaseHistory(INDEX)).toBe(false);
	});

	it('uses native Skeleton card links for localized module demos', () => {
		const index = readFileSync(INDEX, 'utf-8');
		expect(index).toContain('href={localizeHref(demo.href)}');
		expect(index).toContain('{#if demo.description}\n\t\t\t\t\t\t\t<p class="mt-1 text-surface-700-300">{demo.description()}</p>');
		expect(index).toContain('card preset-filled-surface-50-950 preset-outlined-surface-600-400 p-4 block h-full focus-visible:outline-2');
		expect(index).not.toContain('<Card variant="outlined" class="h-full">');

		const blog = readFileSync(join(ROOT, 'packages/blog/templates/src/routes/blog/+page.svelte'), 'utf-8');
		expect(blog).toContain('href={localizeHref(`/blog/${post.slug}`)}');
		expect(blog).toContain('card preset-filled-surface-50-950 shadow-lg p-4 block h-full focus-visible:outline-2');
		expect(blog).not.toContain('<Card variant="elevated"');
	});

	it('keeps the design-system gallery and adds a module-demo section only when demos exist', () => {
		const index = readFileSync(INDEX, 'utf-8');

		// The gallery survives the rename: every primitive is still showcased.
		expect(index).toContain('<Alert');
		expect(index).toContain('<Table');
		expect(index).toContain('<ThemeToggle');
		// Discovery is build-time: uninstalled modules are never imported.
		expect(index).toMatch(/import\.meta\.glob<ModuleDemoMeta>\('\.\/\*\/meta\.ts'/);
		expect(index).toMatch(/\{#if moduleDemos\.length > 0\}/);
		expect(index).toContain("href: `/showcase/${");
	});

	it('documents demos as optional and how to exclude them from production (#586)', () => {
		const readme = readFileSync(join(ROOT, 'packages/svforge/docs/usage-guide.md'), 'utf-8');
		const guidance = readFileSync(join(ROOT, 'packages/svforge/src/scaffolded-agents.ts'), 'utf-8');

		expect(readme).toMatch(/Demos are optional/i);
		expect(readme).toMatch(/Removing showcase pages from production/i);
		expect(readme).toMatch(/SVFORGE_EXCLUDE_SHOWCASE=true npm run build/);
		expect(readme).toMatch(/kit\.files\.routes/);
		expect(readme).toMatch(/localized routes/i);
		expect(readme).toMatch(/upgrading recipes/i);
		// The scaffolded guidance points at that procedure instead of demanding demos.
		expect(guidance).toMatch(/Showcase is optional/);
		// The exclusion is verified on a real scaffold (base-ui-modules profile).
		const harness = readFileSync(join(ROOT, 'scripts/test-scaffold.sh'), 'utf-8');
		expect(harness).toMatch(/SVFORGE_EXCLUDE_SHOWCASE=true bun run build/);
		expect(harness).toMatch(/showcase routes can be excluded from a production build/);
	});

	it('a plain Base project ships no module demo and imports no module code', () => {
		const baseFiles = sourceFiles(join(BASE, 'src/routes'));
		expect(baseFiles.some((file) => file.includes('/showcase/dnd'))).toBe(false);
		for (const file of baseFiles) {
			expect(readFileSync(file, 'utf-8')).not.toMatch(/@thisux\/sveltednd|@svforge\/dnd/);
		}
	});
});

/** Run a module add-on against a temp project with the fake write surface. */
async function installModule(dir: string, pkg: 'dnd' | 'ui_toast' | 'tiptap' | 'graph' | 'uploads') {
	const sv = diskSv(dir);
	const cancelled: string[] = [];
	const addon = (await import(`../packages/${pkg}/src/index`)).default;
	const workspace = { sv, cancel: (reason: string) => cancelled.push(reason), cwd: dir, options: {} };
	await addon.run(workspace as unknown as Parameters<typeof addon.run>[0]);
	return { cancelled, written: sv.written };
}

describe('module demo delivered by @svforge/ui_toast (#586, phase 2)', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => cleanup?.());

	const TEMPLATE = join(ROOT, 'packages/ui_toast/templates/src/routes/showcase/ui-toast');

	it('fires the real toaster for every variant and mounts its own group', () => {
		const page = readFileSync(join(TEMPLATE, '+page.svelte'), 'utf-8');
		const meta = readFileSync(join(TEMPLATE, 'meta.ts'), 'utf-8');

		expect(page).toContain("from '#lib/components/svforge/ui/toaster.js'");
		expect(page).toContain("from '#lib/components/svforge/ui/Toaster.svelte'");
		expect(page).toContain('toaster.create({ type');
		for (const variant of ['success', 'error', 'info', 'warning']) {
			expect(page).toContain(`type: '${variant}'`);
		}
		// Self-contained: the page mounts a Toaster and talks to no backend.
		expect(page).toContain('<Toaster />');
		expect(page).not.toMatch(/fetch\(|process\.env/);
		expect(page).toMatch(/m\.showcase_toast_/);
		expect(meta).toMatch(/order: \d+/);
		expect(meta).toMatch(/title: \(\) => m\.showcase_toast_title\(\)/);
		expect(meta).toMatch(/export default meta/);
	});

	it('delivers the route, the metadata and both catalogs on install', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-toast-');
		cleanup = done;
		createBaseProject(dir);

		const { cancelled, written } = await installModule(dir, 'ui_toast');
		expect(cancelled).toEqual([]);
		expect(written).toEqual(
			expect.arrayContaining([
				'src/routes/showcase/ui-toast/+page.svelte',
				'src/routes/showcase/ui-toast/meta.ts',
				'messages/en.json',
				'messages/fr.json'
			])
		);

		const keys = (locale: string) =>
			Object.keys(JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8')))
				.filter((key) => !key.startsWith('$'))
				.sort();
		expect(keys('en')).toEqual(keys('fr'));
		for (const locale of ['en', 'fr']) {
			const catalog = JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8'));
			expect(catalog.showcase_toast_title, `${locale} title`).toBeTruthy();
			expect(catalog.showcase_toast_body, `${locale} body`).toBeTruthy();
		}
	});

	it('declares the capabilities its localized demo route needs', () => {
		expect(MODULE_CONTRACTS.ui_toast.requires).toEqual(
			expect.arrayContaining(['ui.skeleton', 'ui.svforge', 'i18n.messages'])
		);
	});
});

describe('every showcase demo page compiles (#586)', () => {
	it('compiles the installed demo pages with the Svelte compiler', () => {
		const demoPages = sourceFiles(join(ROOT, 'packages'))
			.filter((file) => file.includes('/templates/src/routes/showcase/'))
			.filter((file) => file.endsWith('/+page.svelte'));

		expect(demoPages.length).toBeGreaterThanOrEqual(5);
		const withWarnings: string[] = [];
		for (const file of demoPages) {
			const result = compile(readFileSync(file, 'utf-8'), { filename: file, generate: 'server' });
			for (const warning of result.warnings) {
				withWarnings.push(`${file.slice(ROOT.length + 1)}: ${warning.code} — ${warning.message.split('\n')[0]}`);
			}
		}
		// A generated project must not ship compiler warnings: the a11y checks
		// caught a drop zone without a role in the uploads demo (#674 validation).
		expect(withWarnings, `showcase demo warnings: ${withWarnings.join('; ')}`).toEqual([]);
	});
});

describe('module demo delivered by @svforge/uploads (#586, phase 5)', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => cleanup?.());

	const TEMPLATE = join(ROOT, 'packages/uploads/templates/src/routes/showcase/uploads');
	const SERVER = join(ROOT, 'packages/uploads/templates/src/routes/api/upload/+server.ts');

	it('simulates the flow with the shared policy and never calls the network', () => {
		const page = readFileSync(join(TEMPLATE, '+page.svelte'), 'utf-8');
		const meta = readFileSync(join(TEMPLATE, 'meta.ts'), 'utf-8');

		// Validation comes from the module's own policy — not a demo-local copy.
		expect(page).toContain("from '#lib/uploads/policy.js'");
		expect(page).toContain('validateUploadFile(');
		expect(page).toContain('MAX_FILE_SIZE');
		expect(page).toContain('ALLOWED_MIME_TYPES');
		// The REAL component is referenced in a comment only, never imported or
		// mounted: it would POST the file to the endpoint and then to S3/R2.
		expect(page).not.toMatch(/import[^;]*FileUpload/);
		expect(page).not.toContain('<FileUpload');
		expect(page).not.toMatch(/fetch\(|XMLHttpRequest|localStorage|process\.env/);
		// Skeleton owns the progress affordance; localized copy is Paraglide-only.
		expect(page).toContain('<Progress value={progress}');
		expect(page).toContain('aria-live="polite"');
		expect(page).not.toMatch(/style[:=]/);
		expect(page).toMatch(/m\.(showcase_uploads|uploads_)/);
		expect(meta).toMatch(/order: \d+/);
		expect(meta).toMatch(/title: \(\) => m\.showcase_uploads_title\(\)/);
	});

	it('keeps the endpoint and the demo on the same policy (single source)', () => {
		const server = readFileSync(SERVER, 'utf-8');

		expect(server).toContain("from '#lib/uploads/policy.js'");
		expect(server).toContain('validateUploadFile(');
		// The MIME allowlist lives in the shared policy only.
		expect(server).not.toContain("'image/jpeg'");
		expect(server).toContain("rejection === 'file_too_large'");
	});

	it('delivers the route, the metadata and both catalogs on a dashboard project', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-uploads-');
		cleanup = done;
		createDashboardProject(dir);

		const { cancelled, written } = await installModule(dir, 'uploads');
		expect(cancelled).toEqual([]);
		expect(written).toEqual(
			expect.arrayContaining([
				'src/routes/showcase/uploads/+page.svelte',
				'src/routes/showcase/uploads/meta.ts',
				'messages/en.json',
				'messages/fr.json'
			])
		);

		const keys = (locale: string) =>
			Object.keys(JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8')))
				.filter((key) => !key.startsWith('$'))
				.sort();
		expect(keys('en')).toEqual(keys('fr'));
		for (const locale of ['en', 'fr']) {
			const catalog = JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8'));
			expect(catalog.showcase_uploads_title, `${locale} title`).toBeTruthy();
			expect(catalog.showcase_uploads_limits, `${locale} limits copy`).toBeTruthy();
			// The module's own error codes stay available to the demo.
			expect(catalog.uploads_error_file_too_large, `${locale} error copy`).toBeTruthy();
		}
	});

	it('declares the capabilities its localized demo route needs', () => {
		expect(MODULE_CONTRACTS.uploads.requires).toEqual(
			expect.arrayContaining(['auth.currentUser', 'i18n.messages', 'ui.svforge'])
		);
	});
});

describe('module demo delivered by @svforge/graph (#586, phase 4)', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => cleanup?.());

	const TEMPLATE = join(ROOT, 'packages/graph/templates/src/routes/showcase/graph');

	it('drives the real graph over a local fixture with an accessible selection', () => {
		const page = readFileSync(join(TEMPLATE, '+page.svelte'), 'utf-8');
		const meta = readFileSync(join(TEMPLATE, 'meta.ts'), 'utf-8');

		expect(page).toContain("from '#lib/components/svforge/graph/KnowledgeGraph.svelte'");
		expect(page).toContain('<KnowledgeGraph');
		expect(page).toMatch(/onNodeClick=\{\(node\) => select\(node\)\}/);
		// Canvas interaction is mirrored by keyboard-reachable node buttons.
		expect(page).toContain('aria-live="polite"');
		expect(page).toContain('aria-pressed={selected?.id === node.id}');
		// Height comes from the component prop, never an inline style.
		expect(page).toContain('height="320px"');
		expect(page).not.toMatch(/style=/);
		// Local fixture only: no request, no storage, all copy localized.
		expect(page).not.toMatch(/fetch\(|process\.env|localStorage/);
		expect(page).toMatch(/m\.showcase_graph_/);
		expect(meta).toMatch(/order: \d+/);
		expect(meta).toMatch(/title: \(\) => m\.showcase_graph_title\(\)/);
		expect(meta).toMatch(/export default meta/);
	});

	it('delivers the route, the metadata and both catalogs on install', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-graph-');
		cleanup = done;
		createBaseProject(dir);

		const { cancelled, written } = await installModule(dir, 'graph');
		expect(cancelled).toEqual([]);
		expect(written).toEqual(
			expect.arrayContaining([
				'src/routes/showcase/graph/+page.svelte',
				'src/routes/showcase/graph/meta.ts',
				'messages/en.json',
				'messages/fr.json'
			])
		);

		const keys = (locale: string) =>
			Object.keys(JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8')))
				.filter((key) => !key.startsWith('$'))
				.sort();
		expect(keys('en')).toEqual(keys('fr'));
		for (const locale of ['en', 'fr']) {
			const catalog = JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8'));
			expect(catalog.showcase_graph_title, `${locale} title`).toBeTruthy();
			expect(catalog.showcase_graph_node_home, `${locale} fixture copy`).toBeTruthy();
		}
	});

	it('declares the capabilities its localized demo route needs', () => {
		expect(MODULE_CONTRACTS.graph.requires).toEqual(
			expect.arrayContaining(['ui.svforge', 'i18n.messages'])
		);
	});
});

describe('module demo delivered by @svforge/tiptap (#586, phase 3)', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => cleanup?.());

	const TEMPLATE = join(ROOT, 'packages/tiptap/templates/src/routes/showcase/tiptap');

	it('drives the real editor, toolbar and preview over a local document', () => {
		const page = readFileSync(join(TEMPLATE, '+page.svelte'), 'utf-8');
		const meta = readFileSync(join(TEMPLATE, 'meta.ts'), 'utf-8');

		expect(page).toContain("from '#lib/components/svforge/tiptap/index.js'");
		expect(page).toContain('<TiptapEditor');
		expect(page).toContain('<TiptapPreview');
		// The consumer contract: the editor emits JSON, the page keeps it locally.
		expect(page).toMatch(/onUpdate=\{\(next\) => \(content = next\)\}/);
		expect(page).toMatch(/let content = \$state<JSONContent>/);
		// Reset re-initialises the editor from the sample through a keyed block.
		expect(page).toMatch(/\{#key revision\}/);
		// Local fixture only: no request, no persistence, all copy localized.
		expect(page).not.toMatch(/fetch\(|process\.env|localStorage/);
		expect(page).toMatch(/m\.showcase_tiptap_/);
		expect(meta).toMatch(/order: \d+/);
		expect(meta).toMatch(/title: \(\) => m\.showcase_tiptap_title\(\)/);
		expect(meta).toMatch(/export default meta/);
	});

	it('delivers the route, the metadata and both catalogs on install', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-tiptap-');
		cleanup = done;
		createBaseProject(dir);

		const { cancelled, written } = await installModule(dir, 'tiptap');
		expect(cancelled).toEqual([]);
		expect(written).toEqual(
			expect.arrayContaining([
				'src/routes/showcase/tiptap/+page.svelte',
				'src/routes/showcase/tiptap/meta.ts',
				'messages/en.json',
				'messages/fr.json'
			])
		);

		const keys = (locale: string) =>
			Object.keys(JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8')))
				.filter((key) => !key.startsWith('$'))
				.sort();
		expect(keys('en')).toEqual(keys('fr'));
		for (const locale of ['en', 'fr']) {
			const catalog = JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8'));
			expect(catalog.showcase_tiptap_title, `${locale} title`).toBeTruthy();
			expect(catalog.showcase_tiptap_sample_heading, `${locale} fixture copy`).toBeTruthy();
			// The module's own toolbar copy is still merged by the same plan.
			expect(catalog.tiptap_bold, `${locale} toolbar copy`).toBeTruthy();
		}
	});

	it('declares the capabilities its localized demo route needs', () => {
		expect(MODULE_CONTRACTS.tiptap.requires).toEqual(
			expect.arrayContaining(['ui.skeleton', 'ui.svforge', 'i18n.messages'])
		);
	});
});

describe('pilot module demo delivered by @svforge/dnd (#586)', () => {
	let cleanup: (() => void) | undefined;
	afterEach(() => cleanup?.());

	// `diskSv` implements the write surface the add-ons use; the real `sv`
	// workspace adds fields (`isKit`, `language`…) they do not touch.
	const installDnd = (dir: string) => installModule(dir, 'dnd');

	it('ships a self-contained demo route plus its discovery metadata', () => {
		const page = readFileSync(join(DND_TEMPLATE, '+page.svelte'), 'utf-8');
		const meta = readFileSync(join(DND_TEMPLATE, 'meta.ts'), 'utf-8');

		// The demo uses the module's real component with local fixture data…
		expect(page).toContain('SortableList');
		expect(page).toMatch(/bind:items/);
		expect(page).toMatch(/aria-live="polite"/);
		expect(page).toContain('onclick={reset}');
		// …no backend, credentials or persistence, and no hard-coded copy.
		expect(page).not.toMatch(/fetch\(|onUpload|process\.env/);
		expect(page).toMatch(/m\.showcase_dnd_/);
		// Metadata is copy as functions so it follows the active locale.
		expect(meta).toMatch(/order: \d+/);
		expect(meta).toMatch(/title: \(\) => m\.showcase_dnd_title\(\)/);
		expect(meta).toMatch(/export default meta/);
	});

	it('delivers the route, the metadata and both catalogs on install', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-dnd-');
		cleanup = done;
		createBaseProject(dir);

		const { cancelled, written } = await installDnd(dir);
		expect(cancelled).toEqual([]);

		expect(written).toEqual(
			expect.arrayContaining([
				'src/routes/showcase/dnd/+page.svelte',
				'src/routes/showcase/dnd/meta.ts',
				'messages/en.json',
				'messages/fr.json'
			])
		);
		for (const locale of ['en', 'fr']) {
			const catalog = JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8'));
			expect(catalog.showcase_dnd_title, `${locale} title`).toBeTruthy();
			expect(catalog.showcase_dnd_description, `${locale} description`).toBeTruthy();
			expect(catalog.showcase_dnd_item_1, `${locale} fixture copy`).toBeTruthy();
		}
		// Key parity across configured locales is the platform rule.
		const keys = (locale: string) =>
			Object.keys(JSON.parse(readFileSync(join(dir, `messages/${locale}.json`), 'utf-8')))
				.filter((key) => !key.startsWith('$'))
				.sort();
		expect(keys('en')).toEqual(keys('fr'));

		const manifest = JSON.parse(readFileSync(join(dir, '.svforge.json'), 'utf-8'));
		expect(manifest.modules).toContain('dnd');
	});

	it('is idempotent: reinstalling keeps the user values and adds no duplicate keys', async () => {
		const { dir, cleanup: done } = tempProject('sf-showcase-dnd-twice-');
		cleanup = done;
		createBaseProject(dir);

		await installDnd(dir);
		const catalogPath = join(dir, 'messages/en.json');
		const catalog = JSON.parse(readFileSync(catalogPath, 'utf-8'));
		catalog.showcase_dnd_title = 'Custom title';
		writeJson(catalogPath, catalog);

		await installDnd(dir);
		const after = JSON.parse(readFileSync(catalogPath, 'utf-8'));
		expect(after.showcase_dnd_title).toBe('Custom title');
		expect(readFileSync(catalogPath, 'utf-8').match(/"showcase_dnd_title"/g)?.length).toBe(1);
	});

	it('declares the capabilities its localized demo route needs', () => {
		const contract = MODULE_CONTRACTS.dnd;
		expect(contract.requires).toEqual(expect.arrayContaining(['ui.svforge', 'i18n.messages']));
	});
});

function writeJson(path: string, value: unknown) {
	writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
