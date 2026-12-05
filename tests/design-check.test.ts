import { describe, expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { baseRootFiles } from '../packages/svforge/src/templates';

function project() {
	const root = mkdtempSync(join(tmpdir(), 'svforge-design-check-'));
	writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'fixture' }));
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
	it('accepts custom visual styling and registered copy-in library components', () => {
		const root = project();
		try {
			const componentRoot = join(root, 'src/lib/components/vendor');
			mkdirSync(componentRoot, { recursive: true });
			writeFileSync(join(componentRoot, 'Widget.svelte'), '<button class="text-[#123456] rounded-[13px]">Custom</button>');
			writeFileSync(join(root, '.svforge.json'), JSON.stringify({ ui: { libraries: [{ name: 'vendor', componentRoots: ['src/lib/components/vendor'] }] } }));
			const result = check(root);
			expect(result.status).toBe(0);
			expect(result.output).toContain('no exact component duplicates');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});

	it('diagnoses an exact copy of a catalog component, independent of its filename', () => {
		const root = project();
		try {
			const original = join(root, 'src/lib/components/svforge/primitives/Button.svelte');
			mkdirSync(join(original, '..'), { recursive: true });
			writeFileSync(original, '<button class="btn preset-filled-primary">{label}</button>');
			const duplicate = join(root, 'src/lib/components/ui/Action.svelte');
			mkdirSync(join(duplicate, '..'), { recursive: true });
			writeFileSync(duplicate, readFileSync(original, 'utf8'));
			const result = check(root);
			expect(result.status).toBe(1);
			expect(result.output).toContain('duplicates the implementation');
		} finally {
			rmSync(root, { recursive: true, force: true });
		}
	});
});
