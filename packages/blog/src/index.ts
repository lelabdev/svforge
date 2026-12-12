import { createRequire } from 'node:module';
import { defineAddon, defineAddonOptions } from 'sv';
import {
	checkModuleCapabilities,
	frameworkCompatibilityFromDependencyVersion,
	dependencyRangeAllowsOnlyMajor,
	planCatalogMerges,
	planAddonContext,
	hasPatchApplied
} from '@svforge/addon-kit';
import { svforgePatchMarker } from '@svforge/addon-kit';
import { files } from './templates';


/**
 * Find the end of a `export const transport = <expr>;` declaration: returns
 * the index just past the terminating ';' (nesting-aware; strings, template
 * literals and comments are ignored). Used to compose the MDsveX codec with
 * a consumer-owned transport without rewriting arbitrary code (#306).
 */
function findTransportDeclEnd(src: string, start: number): number {
	let depth = 0;
	let interpDepth = 0;
	let inString: string | null = null;
	let inTemplate = false;
	let inInterp = false;
	let lineComment = false;
	let blockComment = false;
	let i = start;
	while (i < src.length) {
		const ch = src[i];
		const next = src[i + 1];
		if (lineComment) {
			if (ch === '\n') lineComment = false;
			i++;
			continue;
		}
		if (blockComment) {
			if (ch === '*' && next === '/') blockComment = false;
			i++;
			continue;
		}
		if (inString) {
			if (ch === '\\') {
				i += 2;
				continue;
			}
			if (ch === inString) inString = null;
			i++;
			continue;
		}
		if (inTemplate) {
			if (ch === '\\') {
				i += 2;
				continue;
			}
			if (ch === '$' && next === '{') {
				inTemplate = false;
				inInterp = true;
				interpDepth = 0;
				i += 2;
				continue;
			}
			if (ch === '`') inTemplate = false;
			i++;
			continue;
		}
		if (inInterp) {
			if (ch === '"' || ch === "'") {
				inString = ch;
				i++;
				continue;
			}
			if (ch === '{' || ch === '(' || ch === '[') {
				interpDepth++;
				i++;
				continue;
			}
			if (ch === '}' || ch === ')' || ch === ']') {
				if (ch === '}' && interpDepth === 0) {
					inInterp = false;
					inTemplate = true;
				} else {
					interpDepth--;
				}
				i++;
				continue;
			}
			i++;
			continue;
		}
		if (ch === '/' && next === '/') {
			lineComment = true;
			i += 2;
			continue;
		}
		if (ch === '/' && next === '*') {
			blockComment = true;
			i += 2;
			continue;
		}
		if (ch === '"' || ch === "'") {
			inString = ch;
			i++;
			continue;
		}
		if (ch === '`') {
			inTemplate = true;
			i++;
			continue;
		}
		if (ch === '{' || ch === '(' || ch === '[') {
			depth++;
			i++;
			continue;
		}
		if (ch === '}' || ch === ')' || ch === ']') {
			depth--;
			i++;
			continue;
		}
		if (ch === ';' && depth === 0) return i + 1;
		i++;
	}
	return src.length;
}

type AstNode = { type: string; [key: string]: unknown };
type AstArray = AstNode & { type: 'ArrayExpression'; elements: (AstNode | null)[] };
type AstObject = AstNode & { type: 'ObjectExpression'; properties: AstNode[] };
type AstCall = AstNode & { type: 'CallExpression'; callee: AstNode; arguments: AstNode[] };
type AstProperty = AstNode & { type: 'Property'; value: AstNode; computed?: boolean; kind?: string };
type SvJsUtilities = {
	imports: { find: (ast: AstNode, options: { name: string; from: string }) => { alias?: string } };
	vite: {
		getConfig: (ast: AstNode) => AstObject;
		configProperty: (ast: AstNode, config: AstObject, options: { name: string; fallback: AstNode }) => AstNode;
	};
	array: { create: () => AstArray; append: (node: AstArray, element: string) => void };
	object: {
		create: (properties: Record<string, unknown>) => AstObject;
		property: (node: AstObject, options: { name: string; fallback: AstArray }) => AstNode;
		propertyName: (property: AstNode) => string | undefined;
	};
};
type SvUtils = {
	transforms: {
		script: (callback: (file: { ast: AstNode; js: SvJsUtilities }) => void | false, options?: { onError: (error: unknown) => void }) => (content: string) => string | false;
	};
};

// Resolve SV's own utilities from its package location: sv-utils is a runtime
// dependency of the pinned CLI, not an additional dependency of Blog consumers.
const requireFromSv = createRequire(import.meta.resolve('sv'));
const { transforms } = requireFromSv('@sveltejs/sv-utils') as SvUtils;

function warnMdsvexExtensions(): void {
	console.warn('[svforge-blog] Could not safely add .md to the existing MDsveX Vite plugin. Ensure its extensions include .md so Blog posts compile.');
}

function extendExistingMdsvexPlugin(): (content: string) => string | false {
	return transforms.script(({ ast, js }) => {
		const importedMdsvex = js.imports.find(ast, { name: 'mdsvex', from: 'mdsvex' });
		if (!importedMdsvex.alias) {
			warnMdsvexExtensions();
			return false;
		}

		const config = js.vite.getConfig(ast);
		const plugins = js.vite.configProperty(ast, config, {
			name: 'plugins',
			fallback: js.array.create()
		});
		if (plugins.type !== 'ArrayExpression') {
			warnMdsvexExtensions();
			return false;
		}
		const mdsvexPlugin = (plugins as AstArray).elements.find((plugin): plugin is AstCall =>
			plugin?.type === 'CallExpression' &&
			(plugin.callee as AstNode).type === 'Identifier' &&
			(plugin.callee as AstNode).name === importedMdsvex.alias
		);
		if (!mdsvexPlugin) {
			warnMdsvexExtensions();
			return false;
		}

		if (mdsvexPlugin.arguments.length === 0) {
			const options = js.object.create({});
			const extensions = js.object.property(options, {
				name: 'extensions',
				fallback: js.array.create()
			});
			js.array.append(extensions as AstArray, '.svx');
			js.array.append(extensions as AstArray, '.md');
			mdsvexPlugin.arguments.push(options);
			return;
		}

		if (mdsvexPlugin.arguments.length !== 1) {
			warnMdsvexExtensions();
			return false;
		}
		const options = mdsvexPlugin.arguments[0];
		if (options.type !== 'ObjectExpression' || (options as AstObject).properties.some((property) =>
			property.type === 'SpreadElement' ||
			(property.type === 'Property' && (property as AstProperty).computed === true && !js.object.propertyName(property))
		)) {
			warnMdsvexExtensions();
			return false;
		}

		const extensionProperties = (options as AstObject).properties.filter((property): property is AstProperty =>
			property.type === 'Property' && js.object.propertyName(property) === 'extensions'
		);
		if (extensionProperties.length > 1) {
			warnMdsvexExtensions();
			return false;
		}
		if (extensionProperties.length === 0) {
			const extensions = js.object.property(options as AstObject, {
				name: 'extensions',
				fallback: js.array.create()
			});
			js.array.append(extensions as AstArray, '.svx');
			js.array.append(extensions as AstArray, '.md');
			return;
		}

		const extensionProperty = extensionProperties[0];
		const extensions = extensionProperty.value;
		if (extensionProperty.kind !== 'init' || extensions.type !== 'ArrayExpression' ||
			(extensions as AstArray).elements.some((extension) => extension?.type === 'SpreadElement')
		) {
			warnMdsvexExtensions();
			return false;
		}
		const extensionArray = extensions as AstArray;
		if (!extensionArray.elements.some((extension) => extension?.type === 'Literal' && extension.value === '.md')) {
			js.array.append(extensionArray, '.md');
		}
	}, { onError: warnMdsvexExtensions });
}

export function patchViteConfigMdsvex(content: string): string {
	if (hasPatchApplied(content, 'vite-mdsvex')) return content;
	let updated = `// ${svforgePatchMarker('vite-mdsvex')}\n${content}`;
	if (!updated.includes("from 'mdsvex'")) {
		updated = updated.replace(
			/import\s+\{[^}]+\}\s+from\s+'@sveltejs\/kit\/vite';/,
			"import { mdsvex } from 'mdsvex';\n$&"
		);
	}
	if (!updated.includes("mdsvex({ extensions: ['.svx', '.md'] })")) {
		updated = updated.replace(
			/plugins\s*:\s*\[/,
			(plugins) => `${plugins}mdsvex({ extensions: ['.svx', '.md'] }), `
		);
	}
	return updated;
}

export default defineAddon({
	id: 'svforge-blog',
	alias: 'forge-blog',
	shortDescription: 'SVForge Blog — MDsveX blog with posts list and article pages',
	homepage: 'https://github.com/lelabdev/svforge',
	// Empty options are required: sv >= 0.15 crashes on addons without an
	// options object (Object.entries(undefined) in promptAddonQuestions).
	options: defineAddonOptions().build(),
	setup: ({ unsupported, isKit, runsAfter, dependencyVersion }) => {
		if (!isKit) unsupported('SVForge Blog requires SvelteKit');
		const issue = frameworkCompatibilityFromDependencyVersion(dependencyVersion);
		if (issue) unsupported(issue);
		const mdsvexVersion = dependencyVersion('mdsvex');
		if (mdsvexVersion && !dependencyRangeAllowsOnlyMajor(mdsvexVersion, 1)) {
			unsupported(`SVForge Blog requires MDsveX 1's Vite plugin; found ${mdsvexVersion}. Migrate the MDsveX configuration before adding Blog.`);
		}
		// Run after the official add-on so it owns the MDsveX dependency and plugin.
		runsAfter('mdsvex');
	},
	run: ({ sv, cancel, cwd, dependencyVersion }) => {
		// Capability gate (#323): blog imports Card/Badge from the SVForge base
		// UI kit (#lib/components/svforge) — the project must provide it.
		const gate = checkModuleCapabilities(cwd, 'blog');
		if (!gate.ok) {
			cancel(gate.message);
			return;
		}

		// ── mdsvex integration ──
		// Kit 3 projects use the MDsveX 1 Vite plugin; unsupported 0.x
		// declarations are rejected during addon setup before writes.
		const catalogs = planCatalogMerges(cwd, [
			{
				path: 'messages/fr.json',
				additions: {
					blog_title: 'Blog',
					blog_back_to_blog: 'Retour au blog'
				}
			},
			{
				path: 'messages/en.json',
				additions: {
					blog_title: 'Blog',
					blog_back_to_blog: 'Back to blog'
				}
			}
		]);
		if (!catalogs.ok) {
			cancel(catalogs.error);
			return;
		}
		const context = planAddonContext(cwd, { moduleId: 'blog', capability: 'blog (MDsveX)', pattern: 'src/routes/blog/' });
		if (!context.ok) {
			cancel(context.error);
			return;
		}

		const kitVersion = dependencyVersion?.('@sveltejs/kit') ?? '^3.0.0';
		const kitMajor = Number(/^[~^]?([0-9]+)/.exec(kitVersion)?.[1]);
		if (!Number.isInteger(kitMajor)) {
			cancel('SVForge Blog could not determine the installed SvelteKit version.');
			return;
		}
		if (kitMajor !== 3) {
			cancel(`SVForge Blog requires SvelteKit 3; found ${kitVersion}. Use the official sv CLI to migrate before adding Blog.`);
			return;
		}
		// sv's dependencyVersion() returns minVersion(range), not the raw
		// declaration. Treat it only as a presence check: never re-add or
		// reinterpret a dependency owned by the consumer or another add-on.
		const mdsvexVersion = dependencyVersion?.('mdsvex');
		if (mdsvexVersion && !dependencyRangeAllowsOnlyMajor(mdsvexVersion, 1)) {
			cancel(`SVForge Blog requires MDsveX 1's Vite plugin; found ${mdsvexVersion}. Migrate the MDsveX configuration before adding Blog.`);
			return;
		}
		const mdsvexAlreadyDeclared = Boolean(mdsvexVersion);
		if (mdsvexAlreadyDeclared) {
			// Preserve consumer options while extending the existing MDsveX Vite plugin for Blog's .md posts.
			sv.file('vite.config.ts', extendExistingMdsvexPlugin());
		} else if (!mdsvexAlreadyDeclared) {
			sv.dependency('mdsvex', '^1.2.0');
			sv.file('vite.config.ts', (content) => {
				if (!content) return content;
				return patchViteConfigMdsvex(content);
			});

		}

		for (const [path, content] of Object.entries(files)) {
			sv.file(`src${path}`, () => content);
		}

		// Paraglide catalog and AI-context writes are planned before mutation
		// (#324), so invalid project JSON cancels the install without partial writes.
		for (const write of [...catalogs.writes, ...context.writes]) {
			sv.file(write.path, () => write.content);
		}

		// Transport hook (#293): MDsveX posts are Svelte components (functions)
		// which SvelteKit cannot serialize through the data boundary. The
		// transport encodes a post as its slug server-side and re-imports the
		// compiled component client-side. Patches the consumer's hooks.ts
		// (which already exports the Paraglide reroute) without touching it.
		sv.file('src/hooks.ts', (content) => {
			if (hasPatchApplied(content, 'posts-hooks')) return content;
			// A markerless project may already have the exact transport key (for
			// example, because it was installed before named patch markers). Mark
			// it without injecting a duplicate codec; no Kit 2 compatibility path
			// is retained, since the stack gate above rejects Kit 2 first.
			if (content.includes("'mdx-post':")) return `// ${svforgePatchMarker('posts-hooks')}\n${content}`;
			content = `// ${svforgePatchMarker('posts-hooks')}\n${content}`;
			// Add our imports only when the consumer does not already provide
			// them (a project with its own transport may already import the
			// Transport type from Kit's root or hooks subpath).
			const hasKitTransportImport = /import\s+[^;]*\bTransport\b[^;]*from\s*'@sveltejs\/kit(?:\/hooks)?'/.test(content);
			const imports =
				(content.includes('loadPostComponent') ? '' : "import { loadPostComponent, PostComponent } from '#lib/utils/posts.js';\n") +
				(hasKitTransportImport ? '' : "import type { Transport } from '@sveltejs/kit/hooks';\n");
			const mdxPostCodec =
				"'mdx-post': {" +
				'\n\tencode: (value: unknown) =>' +
				"\n\t\tvalue && typeof value === 'object' && (value as { __brand?: string }).__brand === 'mdx-post'" +
				'\n\t\t\t? [(value as { slug: string }).slug]' +
				'\n\t\t\t: null,' +
				'\n\tdecode: async ([slug]: [string]) => {' +
				'\n\t\tconst component = await loadPostComponent(slug);' +
				"\n\t\tif (!component) throw new Error('Post component not found: ' + slug);" +
				'\n\t\treturn new PostComponent(component, slug);' +
				'\n\t}' +
				'\n}';
			// Insert the imports after the first import line (the whole patch
			// bails on 'mdx-post', so imports are never duplicated).
			const withImports = content.replace(/^(import[^\n]*\n)/m, (match) => match + imports);
			const decl = /export\s+const\s+transport\b/.exec(withImports);
			if (!decl) {
				// No pre-existing transport: append a fresh export after the
				// last export statement (keeps the reroute intact).
				const transport = '\n\nexport const transport: Transport = {\n' + mdxPostCodec + '\n};\n';
				const lastExport = withImports.lastIndexOf('export ');
				if (lastExport === -1) return withImports + transport;
				return withImports.slice(0, lastExport) + transport + withImports.slice(lastExport);
			}
			// The consumer already exports its own transport: add ONLY the
			// mdx-post codec, preserving every existing codec and the exact
			// declaration shape.
			const eq = withImports.indexOf('=', decl.index);
			const end = findTransportDeclEnd(withImports, eq + 1);
			let rhsStart = eq + 1;
			while (rhsStart < end && /\s/.test(withImports[rhsStart])) rhsStart++;
			const rhs = withImports.slice(rhsStart, end - 1).trim();
			if (rhs.startsWith('{')) {
				// Object literal: inject the codec as one more property.
				const inner = rhs.slice(1, -1).trim();
				if (!inner) {
					const empty = '{\n\t' + mdxPostCodec + '\n}';
					return withImports.slice(0, rhsStart) + empty + withImports.slice(end - 1);
				}
				const joined = inner.trimEnd().endsWith(',') ? inner.trimEnd() : inner.trimEnd() + ',';
				const merged = '{ ' + joined + '\n\t' + mdxPostCodec + '\n}';
				return withImports.slice(0, rhsStart) + merged + withImports.slice(end - 1);
			}
			// Non-literal expression (identifier, call, ternary…): wrap in an
			// IIFE that spreads the existing transport and adds our codec.
			const wrapped =
				'export const transport: Transport = (() => {\n' +
				'\tconst existingTransport = ' + rhs + ';\n' +
				'\treturn { ...existingTransport, ' + mdxPostCodec + ' };\n' +
				'})();';
			return withImports.slice(0, decl.index) + wrapped + withImports.slice(end);
		});
	},
	nextSteps: () => [
		'@svforge/blog installed!',
		'Create posts as .md files in src/posts/',
		'Posts use frontmatter: title, date, excerpt, tags',
		'Routes: /blog (list) and /blog/[slug] (article)'
	]
});
