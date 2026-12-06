import { defineAddon, defineAddonOptions } from 'sv';
import {
	checkModuleCapabilities,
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

/**
 * Legacy projects carry a svelte.config.js (pinned sv 0.15.4 still emits
 * one). The mdsvex import is inserted right after the leading patch marker —
 * position-independent: the previous export-lookahead regex missed the
 * runes layout (#426 review) and left `mdsvex(...)` called without its
 * import, crashing every tool that loads the config.
 */
export function patchSvelteConfigMdsvex(content: string): string {
	if (hasPatchApplied(content, 'svelte-config-mdsvex', ['mdsvex({ extensions'])) return content;
	let updated = `// ${svforgePatchMarker('svelte-config-mdsvex')}\n${content}`;
	if (!updated.includes("from 'mdsvex'")) {
		updated = updated.replace(/^(\/\/[^\n]*\n)/, `$1import { mdsvex } from 'mdsvex';\n`);
	}
	// Add extensions to the config object and mdsvex to preprocess
	return updated
		.replace(/compilerOptions:/, "extensions: ['.svelte', '.md'],\n\tcompilerOptions:")
		.replace(/preprocess:\s*\[/, "preprocess: [mdsvex({ extensions: ['.md'] })]")
		.replace(/preprocess:\s*undefined,?/, 'preprocess: [mdsvex({ extensions: [".md"] })]')
		.replace(/kit:\s*\{/, "preprocess: [mdsvex({ extensions: ['.md'] })],\n\tkit: {");
}

function findClosingDelimiter(source: string, openIndex: number): number {
	const closingFor: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
	const stack = [closingFor[source[openIndex]]];
	let quote: string | null = null;
	for (let i = openIndex + 1; i < source.length; i++) {
		const ch = source[i];
		const next = source[i + 1];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '/' && next === '/') {
			i += 2;
			while (i < source.length && source[i] !== '\n') i++;
			continue;
		}
		if (ch === '/' && next === '*') {
			const end = source.indexOf('*/', i + 2);
			if (end < 0) return -1;
			i = end + 1;
			continue;
		}
		if (closingFor[ch]) stack.push(closingFor[ch]);
		else if (ch === stack[stack.length - 1]) {
			stack.pop();
			if (stack.length === 0) return i;
		}
	}
	return -1;
}

function findDirectMdsvexPluginCall(content: string, start: number, end: number): number {
	const closingFor: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
	const stack: string[] = [];
	let quote: string | null = null;
	for (let i = start; i < end; i++) {
		const ch = content[i];
		const next = content[i + 1];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '/' && next === '/') {
			i += 2;
			while (i < end && content.charCodeAt(i) !== 10) i++;
			continue;
		}
		if (ch === '/' && next === '*') {
			const commentEnd = content.indexOf('*/', i + 2);
			if (commentEnd < 0 || commentEnd >= end) return -1;
			i = commentEnd + 1;
			continue;
		}
		if (stack.length === 0) {
			const call = /^mdsvex\s*\(/.exec(content.slice(i, end));
			if (call) return i + call[0].lastIndexOf('(');
		}
		if (closingFor[ch]) stack.push(closingFor[ch]);
		else if (ch === stack[stack.length - 1]) stack.pop();
	}
	return -1;
}

function ensureMdsvexPluginHandlesMarkdown(content: string): string {
	const pluginsMatch = /\bplugins\s*:\s*\[/.exec(content);
	if (!pluginsMatch) return content;
	const pluginsOpen = content.indexOf('[', pluginsMatch.index);
	const pluginsClose = findClosingDelimiter(content, pluginsOpen);
	if (pluginsClose < 0) return content;
	const callOpen = findDirectMdsvexPluginCall(content, pluginsOpen + 1, pluginsClose);
	if (callOpen < 0) return content;
	const callClose = findClosingDelimiter(content, callOpen);
	if (callClose < 0 || callClose > pluginsClose) return content;
	const argsStart = callOpen + 1;
	const args = content.slice(argsStart, callClose);
	const firstArg = args.search(/\S/);
	if (firstArg < 0) {
		return content.slice(0, argsStart) + "{ extensions: ['.svx', '.md'] }" + content.slice(callClose);
	}
	const objectOpen = argsStart + firstArg;
	if (content[objectOpen] !== '{') return content;
	const objectClose = findClosingDelimiter(content, objectOpen);
	if (objectClose < 0 || objectClose > callClose) return content;

	let propertyStart = objectOpen + 1;
	let propertyValueStart = -1;
	const stack: string[] = [];
	const closingFor: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
	let quote: string | null = null;
	for (let i = objectOpen + 1; i < objectClose; i++) {
		const ch = content[i];
		const next = content[i + 1];
		if (quote) {
			if (ch === '\\') i++;
			else if (ch === quote) quote = null;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === '`') {
			quote = ch;
			continue;
		}
		if (ch === '/' && next === '/') {
			i += 2;
			while (i < objectClose && content.charCodeAt(i) !== 10) i++;
			continue;
		}
		if (ch === '/' && next === '*') {
			const end = content.indexOf('*/', i + 2);
			if (end < 0 || end >= objectClose) break;
			i = end + 1;
			continue;
		}
		if (closingFor[ch]) stack.push(closingFor[ch]);
		else if (stack.length && ch === stack[stack.length - 1]) stack.pop();
		else if (ch === ',' && stack.length === 0) propertyStart = i + 1;
		if (stack.length === 0 && /\bextensions\s*:/.test(content.slice(propertyStart, i + 1))) {
			const match = /\bextensions\s*:\s*/.exec(content.slice(propertyStart, i + 1));
			if (match) {
				propertyValueStart = propertyStart + match.index + match[0].length;
				break;
			}
		}
	}

	if (propertyValueStart >= 0) {
		const arrayMatch = /^\s*\[/.exec(content.slice(propertyValueStart, objectClose));
		if (!arrayMatch) return content;
		const arrayOpen = propertyValueStart + arrayMatch[0].lastIndexOf('[');
		const arrayClose = findClosingDelimiter(content, arrayOpen);
		if (arrayClose < 0 || arrayClose > objectClose) return content;
		const extensions = content.slice(arrayOpen + 1, arrayClose);
		if (/['"]\.md['"]/.test(extensions)) return content;
		const trimmed = extensions.trimEnd();
		const insertion = trimmed.length === 0 ? "'.md'" : trimmed.endsWith(',') ? " '.md'" : ", '.md'";
		return content.slice(0, arrayClose) + insertion + content.slice(arrayClose);
	}

	const beforeClose = content.slice(objectOpen + 1, objectClose);
	const trimmed = beforeClose.trimEnd();
	const insertion = trimmed.length === 0
		? "extensions: ['.svx', '.md']"
		: trimmed.endsWith(',')
			? " extensions: ['.svx', '.md']"
			: ", extensions: ['.svx', '.md']";
	return content.slice(0, objectClose) + insertion + content.slice(objectClose);
}

export function patchViteConfigMdsvex(content: string): string {
	if (hasPatchApplied(content, 'vite-mdsvex', ["mdsvex({ extensions: ['.svx', '.md'] })", "mdsvex({ extensions: ['.md'] })"])) return content;
	let updated = content.includes(svforgePatchMarker('vite-mdsvex'))
		? content
		: `// ${svforgePatchMarker('vite-mdsvex')}\n${content}`;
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
	setup: ({ unsupported, isKit, runsAfter }) => {
		if (!isKit) unsupported('SVForge Blog requires SvelteKit');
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
		// New Kit 3 projects use the MDsveX 1 Vite plugin. Existing 0.x projects
		// keep their version and consumer-owned configuration until explicit migration.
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
		const legacyKit = kitMajor < 3;
		// sv's dependencyVersion() returns minVersion(range), not the raw
		// declaration. Treat it only as a presence check: never re-add or
		// reinterpret a dependency owned by the consumer or another add-on.
		const mdsvexAlreadyDeclared = Boolean(dependencyVersion?.('mdsvex'));
		if (mdsvexAlreadyDeclared) {
			// Keep the existing MDsveX plugin and its options, but make sure it also compiles Blog's .md posts.
			sv.file('vite.config.ts', (content) => content ? ensureMdsvexPluginHandlesMarkdown(content) : content);
		} else {
			sv.dependency('mdsvex', legacyKit ? '^0.12.8' : '^1.2.0');
			sv.file('vite.config.ts', (content) => {
				if (!content) return content;
				if (legacyKit) {
					// MDsveX 0.x runs as a Svelte preprocessor for Kit 2 projects.
					if (hasPatchApplied(content, 'vite-mdsvex', ['mdsvex({ extensions'])) return content;
					let updated = `// ${svforgePatchMarker('vite-mdsvex')}\n${content}`;
					if (!updated.includes("from 'mdsvex'")) {
						updated = updated.replace(
							/import\s+\{[^}]+\}\s+from\s+'@sveltejs\/kit\/vite';/,
							"import { mdsvex } from 'mdsvex';\n$&"
						);
					}
					const integration = "extensions: ['.svelte', '.md'], preprocess: mdsvex({ extensions: ['.md'] })";
					if (/sveltekit\(\)/.test(updated)) updated = updated.replace(/sveltekit\(\)/, `sveltekit({ ${integration} })`);
					else if (/sveltekit\(\{/.test(updated)) {
						updated = updated.replace(
							/sveltekit\(\{\s*\n?/,
							`sveltekit({\n\t\t\textensions: ['.svelte', '.md'],\n\t\t\tpreprocess: mdsvex({ extensions: ['.md'] }),\n\t\t\t`
						);
					}
					return updated;
				}
				return patchViteConfigMdsvex(content);
			});

			if (legacyKit) sv.file('svelte.config.js', (content) => patchSvelteConfigMdsvex(content));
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
			if (hasPatchApplied(content, 'posts-hooks', ["'mdx-post': {"])) return content;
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
