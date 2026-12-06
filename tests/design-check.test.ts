import { describe, expect, it } from 'vitest';
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { baseRootFiles } from '../packages/svforge/src/templates';
import { checkDesignSystem as checkCli } from '../packages/svforge/src/design-system';

function project() {
	const root = mkdtempSync(join(tmpdir(), 'svforge-design-check-'));
	writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture', dependencies: { 'bits-ui': '^2.0.0' } }));
	for (const [file, contents] of Object.entries(baseRootFiles)) {
		const target = join(root, file.slice(1));
		mkdirSync(join(target, '..'), { recursive: true });
		writeFileSync(target, contents);
	}
	return root;
}

function check(root: string) {
	const result = spawnSync(process.execPath, ['svforge-check.mjs'], { cwd: root, encoding: 'utf8' });
	return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

describe('focused generated design check', () => {
	it('accepts custom visual styling and exempts only validated registered roots', () => {
		const root = project();
		try {
			const source = join(root, 'src/lib/components/svforge/primitives/Button.svelte');
			mkdirSync(join(source, '..'), { recursive: true });
			writeFileSync(source, '<button class="text-[#123456] rounded-[13px]">Custom</button>');
			const componentRoot = join(root, 'src/lib/components/vendor');
			mkdirSync(componentRoot, { recursive: true });
			writeFileSync(join(componentRoot, 'Widget.svelte'), readFileSync(source, 'utf8'));
			const composition = join(root, 'src/routes/Feature.svelte');
			mkdirSync(join(composition, '..'), { recursive: true });
			writeFileSync(composition, '<script>import { Dialog } from "bits-ui";</script><Dialog.Root><Dialog.Content>Custom composition</Dialog.Content></Dialog.Root>');
			writeFileSync(join(root, '.svforge.json'), JSON.stringify({ ui: { libraries: [{ package: 'bits-ui', componentRoots: ['src/lib/components/vendor'] }] } }));
			const result = check(root);
			expect(result.status).toBe(0);
			expect(result.output).toContain('no exact component copies');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('diagnoses an exact copy of a catalog component in a feature folder, independent of filename', () => {
		const root = project();
		try {
			const original = join(root, 'src/lib/components/svforge/primitives/Button.svelte');
			mkdirSync(join(original, '..'), { recursive: true });
			writeFileSync(original, '<button class="btn preset-filled-primary">{label}</button>');
			const duplicate = join(root, 'src/lib/features/Action.svelte');
			mkdirSync(join(duplicate, '..'), { recursive: true });
			writeFileSync(duplicate, readFileSync(original, 'utf8'));
			const result = check(root);
			expect(result.status).toBe(1);
			expect(result.output).toContain('exact copy');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('rejects a broad registered root as an exemption for exact copies', () => {
		const root = project();
		try {
			const original = join(root, 'src/lib/components/svforge/primitives/Button.svelte');
			mkdirSync(join(original, '..'), { recursive: true });
			writeFileSync(original, '<button>Canonical</button>');
			const duplicate = join(root, 'src/lib/components/features/Copy.svelte');
			mkdirSync(join(duplicate, '..'), { recursive: true });
			writeFileSync(duplicate, readFileSync(original, 'utf8'));
			writeFileSync(join(root, '.svforge.json'), JSON.stringify({ ui: { libraries: [{ package: 'bits-ui', componentRoots: ['src/lib/components'] }] } }));
			expect(check(root).status).toBe(1);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('finds an exact copy of an installed Skeleton component in a route folder and matches the CLI', async () => {
		const root = project();
		try {
			const skeletonFile = join(process.cwd(), 'node_modules/@skeletonlabs/skeleton-svelte/dist/components/dialog/anatomy/root.svelte');
			const installedCopy = join(root, 'node_modules/@skeletonlabs/skeleton-svelte/dist/components/dialog/anatomy/root.svelte');
			mkdirSync(join(installedCopy, '..'), { recursive: true });
			copyFileSync(skeletonFile, installedCopy);
			const duplicate = join(root, 'src/routes/features/DialogCopy.svelte');
			mkdirSync(join(duplicate, '..'), { recursive: true });
			writeFileSync(duplicate, readFileSync(skeletonFile, 'utf8'));
			const cli = await checkCli(root);
			const generated = check(root);
			expect(cli).toHaveLength(1);
			expect(cli[0].message).toContain('exact copy');
			expect(generated.status).toBe(1);
			expect(generated.output).toContain('exact copy');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('does not compare identical route-local compositions across relative-import contexts', () => {
		const root = project();
		try {
			for (const route of ['one', 'two']) {
				const folder = join(root, `src/routes/${route}`);
				mkdirSync(folder, { recursive: true });
				writeFileSync(join(folder, 'View.svelte'), `<p>${route}</p>`);
				writeFileSync(join(folder, '+page.svelte'), '<script>import View from \'./View.svelte\';</script><View />');
			}
			expect(check(root).status).toBe(0);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('does not equate different script or style behavior with identical markup', () => {
		const root = project();
		try {
			const original = join(root, 'src/lib/components/svforge/primitives/Button.svelte');
			mkdirSync(join(original, '..'), { recursive: true });
			writeFileSync(original, '<script>const state = 1;</script><button>Action</button><style>button { color: red; }</style>');
			const distinct = join(root, 'src/routes/Feature.svelte');
			mkdirSync(join(distinct, '..'), { recursive: true });
			writeFileSync(distinct, '<script>const state = 2;</script><button>Action</button><style>button { color: blue; }</style>');
			expect(check(root).status).toBe(0);
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
