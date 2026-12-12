import { describe, it, expect, afterAll, vi } from 'vitest';
import { join } from 'node:path';
import { createRequire } from 'node:module';

import { tempProject } from './helpers';
import { createBaseProject } from './helpers/fixtures';

const ROOT = process.cwd();
const ADDON_INDEX = join(ROOT, 'packages/blog/src/index.ts');
const requireFromSv = createRequire(import.meta.resolve('sv'));
const svUtils = requireFromSv('@sveltejs/sv-utils');

/**
 * Behavioral tests for #306 — the blog addon patches the consumer's
 * src/hooks.ts to carry MDsveX components across the SvelteKit data
 * boundary (#293). A consumer project may already export its own
 * `transport`; the patch must compose with it instead of emitting a
 * second `export const transport` (which would break compilation).
 *
 * We execute the REAL addon run against a mocked `sv` so the patch
 * logic (not just its source text) is exercised.
 */
const blogAddon = (await import(ADDON_INDEX)).default as any;

// Base-equivalent fixture dir shared by every runAddon call in this file.
const { dir: fixtureDir, cleanup: cleanupFixture } = tempProject('sf-blog-transport-');
createBaseProject(fixtureDir);
afterAll(() => cleanupFixture());

function runAddon(
	hooksTs?: string,
	options: { kitRange?: string; mdsvexDeclaration?: string; viteConfig?: string; svelteConfig?: string } = {}
): {
	result: string | undefined;
	reapply: () => string | undefined;
	dependencies: [string, string][];
	viteConfig: string | undefined;
	svelteConfig: string | undefined;
} {
	const files = new Map<string, string>();
	if (options.viteConfig !== undefined) files.set('vite.config.ts', options.viteConfig);
	if (options.svelteConfig !== undefined) files.set('svelte.config.js', options.svelteConfig);
	const dependencies: [string, string][] = [];
	let hooksTransform: ((c: string | undefined) => string) | undefined;
	const sv = {
		dependency: (name: string, range: string) => dependencies.push([name, range]),
		file: (path: string, transform: string | ((c: string | undefined) => string | false)) => {
			if (typeof transform === 'function') {
				if (path === 'src/hooks.ts') hooksTransform = transform as (c: string | undefined) => string;
				const transformed = transform(files.get(path));
				if (transformed !== false) files.set(path, transformed);
			} else {
				files.set(path, transform);
			}
		}
	};
	if (hooksTs !== undefined) files.set('src/hooks.ts', hooksTs);
	// #323/#324: run() checks capabilities and plans JSON merges against the
	// REAL project (cwd) — a base-equivalent temp project provides them.
	blogAddon.run({
		sv,
		cancel: () => {},
		cwd: fixtureDir,
		options: {},
		// sv@1.10.0 createWorkspace() exposes minVersion(range), not the raw
		// package.json declaration. Keep the fixture faithful to that contract.
		dependencyVersion: (name: string) => {
			const declaration = name === '@sveltejs/kit' ? options.kitRange ?? '^3.5.0'
				: name === 'mdsvex' ? options.mdsvexDeclaration
				: undefined;
			return declaration?.match(/\d+\.\d+\.\d+/)?.[0];
		}
	});
	const result = files.get('src/hooks.ts');
	const reapply = () => (hooksTransform ? hooksTransform(result) : undefined);
	return {
		result,
		reapply,
		dependencies,
		viteConfig: files.get('vite.config.ts'),
		svelteConfig: files.get('svelte.config.js')
	};
}

const BASE_HOOKS = `import { reroute } from '#lib/paraglide/runtime.js';

export const reroute = (id: string) => reroute(id);
`;

const count = (haystack: string, needle: RegExp) => (haystack.match(needle) ?? []).length;

/** True when the file's braces are balanced (no broken object literal). */
function hasBalancedDecl(src: string): boolean {
	let depth = 0;
	let inString: string | null = null;
	for (let i = 0; i < src.length; i++) {
		const ch = src[i];
		if (inString) {
			if (ch === '\\') i++;
			else if (ch === inString) inString = null;
			continue;
		}
		if (ch === '"' || ch === "'") inString = ch;
		else if (ch === '{') depth++;
		else if (ch === '}') depth--;
	}
	return depth === 0;
}

describe('blog transport composition (#306)', () => {
	it('runs after sv’s official MDsveX add-on when both are selected', () => {
		const runsAfter: string[] = [];
		blogAddon.setup({ isKit: true, unsupported: () => {}, dependencyVersion: (name: string) => ({ '@sveltejs/kit': '^3.5.2', svelte: '^5.60.2' })[name], runsAfter: (id: string) => runsAfter.push(id) });
		expect(runsAfter).toContain('mdsvex');
	});

	it.each(['^0.12.8', '>=0.12.8 <1.0.0'])('keeps existing MDsveX declaration %s and custom array-preprocessor config unchanged', (range) => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [sveltekit({ preprocess: [mdsvex({ extensions: ['.md'] })], compilerOptions: { runes: true } })] };"
		].join('\n');
		const { dependencies, viteConfig: preservedConfig } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: range,
			viteConfig
		});
		expect(dependencies).toEqual([]);
		expect(preservedConfig).toBe(viteConfig);
	});

	it('does not rewrite an MDsveX call that is only a Svelte preprocessor', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [sveltekit({ preprocess: [mdsvex()] })] };"
		].join('\n');
		const { viteConfig: preservedConfig } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: '^0.12.8',
			viteConfig
		});
		expect(preservedConfig).toBe(viteConfig);
	});

	it('adds .md to the official MDsveX plugin defaults without changing its other options', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [mdsvex(), sveltekit()] };"
		].join('\n');
		const { dependencies, viteConfig: configured } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: '^1.7.0',
			viteConfig
		});
		expect(dependencies).toEqual([]);
		expect(configured).toContain("mdsvex({ extensions: ['.svx', '.md'] })");
		expect(configured).toContain('sveltekit()');
	});

	it('extends quoted MDsveX extension properties without adding a duplicate key', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [mdsvex({ 'extensions': ['.svx', '.custom'] }), sveltekit()] };"
		].join('\n');
		const { viteConfig: configured } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: '^1.7.0',
			viteConfig
		});
		expect(configured).toContain("'extensions': ['.svx', '.custom', '.md']");
		expect(configured).not.toContain('extensions: [\'.svx\', \'.md\']');
	});

	it('leaves dynamic MDsveX options unchanged and explains that .md must be enabled manually', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [mdsvex({ extensions: configuredExtensions }), sveltekit()] };"
		].join('\n');
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const { viteConfig: preservedConfig } = runAddon(BASE_HOOKS, {
				mdsvexDeclaration: '^1.7.0',
				viteConfig
			});
			expect(preservedConfig).toBe(viteConfig);
			expect(warn).toHaveBeenCalledWith(expect.stringContaining('Ensure its extensions include .md'));
		} finally {
			warn.mockRestore();
		}
	});

	it('preserves line comments and syntax when adding the MDsveX extension option', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			'export default { plugins: [mdsvex({ plugins: [headingIds()], // keep this comment\n}), sveltekit()] };'
		].join('\n');
		const { viteConfig: configured } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: '^1.7.0',
			viteConfig
		});
		expect(configured).toContain('// keep this comment');
		expect(configured).toContain("extensions: ['.svx', '.md']");
		let parsed = false;
		svUtils.transforms.script(() => { parsed = true; })(configured);
		expect(parsed).toBe(true);
	});

	it('preserves official MDsveX plugin options while extending its configured extensions', () => {
		const viteConfig = [
			"import { mdsvex } from 'mdsvex';",
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [mdsvex({ plugins: [headingIds()], extensions: ['.svx'] }), sveltekit()] };"
		].join('\n');
		const { dependencies, viteConfig: configured } = runAddon(BASE_HOOKS, {
			mdsvexDeclaration: '^1.7.0',
			viteConfig
		});
		expect(dependencies).toEqual([]);
		expect(configured).toContain("plugins: [headingIds()], extensions: ['.svx', '.md']");
		expect(configured).toContain('sveltekit()');
		expect(runAddon(BASE_HOOKS, { mdsvexDeclaration: '^1.7.0', viteConfig: configured }).viteConfig).toBe(configured);
	});

	it('installs MDsveX 1 and configures a new Kit 3 project only when absent', () => {
		const viteConfig = [
			"import { sveltekit } from '@sveltejs/kit/vite';",
			"export default { plugins: [sveltekit()] };"
		].join('\n');
		const { dependencies, viteConfig: configured } = runAddon(BASE_HOOKS, { viteConfig });
		expect(dependencies).toEqual([['mdsvex', '^1.2.0']]);
		expect(configured).toContain("mdsvex({ extensions: ['.svx', '.md'] })");
	});

	it('keeps an existing Kit 2 config untouched when MDsveX 0.x is already installed', () => {
		const viteConfig = "export default { plugins: [sveltekit({ preprocess: [mdsvex({ extensions: ['.md'] })] })] };";
		const svelteConfig = "export default { preprocess: [mdsvex()] }; // consumer options";
		const { dependencies, viteConfig: preservedVite, svelteConfig: preservedSvelte } = runAddon(BASE_HOOKS, {
			kitRange: '^2.70.0',
			mdsvexDeclaration: '>=0.12.8 <1.0.0',
			viteConfig,
			svelteConfig
		});
		expect(dependencies).toEqual([]);
		expect(preservedVite).toBe(viteConfig);
		expect(preservedSvelte).toBe(svelteConfig);
	});

	it('adds a fresh transport when none exists (standard scaffold)', () => {
		const { result } = runAddon(BASE_HOOKS);
		expect(result).toBeDefined();
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(result).toContain("'mdx-post'");
		expect(result).toContain('loadPostComponent');
		expect(result).toContain("export const reroute"); // Paraglide kept
		expect(result).toContain("import type { Transport } from '@sveltejs/kit/hooks';");
		expect(result).not.toContain("from '@sveltejs/kit';");
	});

	it('does not duplicate an existing Kit 3 Transport type import', () => {
		const hooks = `import type { Transport } from '@sveltejs/kit/hooks';\n` + BASE_HOOKS;
		const { result } = runAddon(hooks);
		expect(count(result!, /import type \{ Transport \} from/g)).toBe(1);
	});

	it('preserves an existing Kit 2 root Transport type import', () => {
		const hooks = `import type { Transport } from '@sveltejs/kit';\n` + BASE_HOOKS;
		const { result } = runAddon(hooks);
		expect(count(result!, /import type \{ Transport \} from/g)).toBe(1);
		expect(result).not.toContain("from '@sveltejs/kit/hooks';");
	});

	it('composes with an existing object-literal transport, keeping its codecs', () => {
		const withTransport = BASE_HOOKS + `export const transport: Transport = {
	custom: {
		encode: (v: unknown) => [v],
		decode: async ([v]: [unknown]) => v
	}
};
`;
		const { result } = runAddon(withTransport);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(result).toContain('custom:');
		expect(result).toContain("'mdx-post'");
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		// existing codec body intact
		expect(result).toContain('encode: (v: unknown) => [v]');
	});

	it('composes with an object literal that already ends with a trailing comma', () => {
		const withTrailing = BASE_HOOKS + `export const transport = {
	other: { encode: () => [1], decode: async () => 1 },
};
`;
		const { result } = runAddon(withTrailing);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		// no double comma after the existing property
		expect(result).not.toMatch(/,\s*,/);
	});

	it('fills an existing empty transport object literal', () => {
		const empty = BASE_HOOKS + `export const transport: Transport = {};
`;
		const { result } = runAddon(empty);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		expect(result).not.toMatch(/,\s*,/);
	});

	it('wraps a non-literal transport expression (identifier reference)', () => {
		const reference = BASE_HOOKS + `export const transport = customTransport;
`;
		const { result } = runAddon(reference);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(result).toContain('const existingTransport = customTransport;');
		expect(result).toContain('...existingTransport');
		expect(count(result!, /'mdx-post':/g)).toBe(1);
	});

	it('handles codecs containing strings and template literals when scanning', () => {
		const tricky = BASE_HOOKS + `export const transport: Transport = {
	foo: {
		encode: (v) => [v, "a;b;c", \`x\${1 + 1}\`],
		decode: async ([v]) => v
	}
};
`;
		const { result } = runAddon(tricky);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		expect(result).toContain('"a;b;c"');
		expect(hasBalancedDecl(result!)).toBe(true);
	});

	it('single-quoted strings inside codecs do not confuse the declaration scan', () => {
		// Regression: the inString closing branch must advance the cursor,
		// otherwise the closing quote is re-treated as an opening quote and
		// the rest of the file is swallowed (broken merged output).
		const single = BASE_HOOKS + `export const transport: Transport = {
	custom: {
		encode: (value: unknown) => (typeof value === 'string' ? [value] : null),
		decode: async ([value]: [string]) => value
	}
};
`;
		const { result } = runAddon(single);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		expect(result).toContain("typeof value === 'string'");
		expect(hasBalancedDecl(result!)).toBe(true);
		// The mdx-post codec lives INSIDE the transport object (before its final '}')
		expect(result!.lastIndexOf("'mdx-post':") < result!.lastIndexOf('};')).toBe(true);
	});

	it('re-installation is idempotent: mdx-post and transport appear exactly once', () => {
		const { result, reapply } = runAddon(BASE_HOOKS);
		const second = reapply();
		expect(second).toBe(result);
	});

	it('re-installation is idempotent on a composed (existing transport) file', () => {
		const withTransport = BASE_HOOKS + `export const transport: Transport = {
	custom: { encode: () => [1], decode: async () => 1 }
};
`;
		const { result, reapply } = runAddon(withTransport);
		const second = reapply();
		expect(second).toBe(result);
		expect(count(result!, /export const transport/g)).toBe(1);
		expect(count(result!, /'mdx-post':/g)).toBe(1);
	});

	it('upgrades a markerless hooks.ts transport and marks it idempotently', () => {
		const patched = BASE_HOOKS + `export const transport: Transport = {
	'mdx-post': { encode: () => null, decode: async () => null }
};
`;
		const { result, reapply } = runAddon(patched);
		expect(result).toContain('svforge:patch:posts-hooks');
		expect(count(result!, /'mdx-post':/g)).toBe(1);
		expect(reapply()).toBe(result);
	});
});
