import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isRegisteredUiComponent } from './svforge-ui-component-roots.mjs';

function walkSvelteFiles(directory, files = []) {
	if (!fs.existsSync(directory)) return files;
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const filename = path.join(directory, entry.name);
		if (entry.isDirectory()) walkSvelteFiles(filename, files);
		else if (entry.isFile() && entry.name.endsWith('.svelte')) files.push(filename);
	}
	return files;
}

// Only normalize platform line endings. Script, style, markup and whitespace
// are all part of the implementation; no markup-similarity heuristic is used.
function readImplementation(filename) {
	return fs.readFileSync(filename, 'utf8').replace(/\r\n/g, '\n');
}

function canonicalComponents(root) {
	const components = [];
	const skeletonRoot = path.join(root, 'node_modules/@skeletonlabs/skeleton-svelte/dist/components');
	for (const filename of walkSvelteFiles(skeletonRoot)) components.push({ filename, kind: 'Skeleton' });

	const catalogPath = path.join(root, 'svforge-catalog.json');
	const localRoot = path.join(root, 'src/lib/components/svforge');
	if (fs.existsSync(catalogPath)) {
		try {
			const catalog = JSON.parse(fs.readFileSync(catalogPath, 'utf8'));
			for (const section of Object.values(catalog.designSystem ?? {})) {
				if (!section || typeof section !== 'object') continue;
				for (const entry of Object.values(section)) {
					if (!entry || typeof entry.path !== 'string' || path.isAbsolute(entry.path) || entry.path.split(/[\\/]/).includes('..')) continue;
					const filename = path.resolve(localRoot, entry.path);
					const relative = path.relative(localRoot, filename);
					if (relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) || !fs.existsSync(filename)) continue;
					components.push({ filename, kind: 'SVForge' });
				}
			}
		} catch {
			// A malformed or customized catalog is advisory; the installed Skeleton references still work.
		}
	}
	return components;
}

function referencesByImplementation(root) {
	const references = new Map();
	const canonicalPaths = new Set();
	for (const component of canonicalComponents(root)) {
		const filename = path.resolve(component.filename);
		canonicalPaths.add(filename);
		const source = readImplementation(filename);
		if (source && !references.has(source)) references.set(source, { filename, kind: component.kind });
	}
	return { references, canonicalPaths };
}

/** Return an exact canonical implementation match for a component file, if any. */
export function findComponentDuplicate(projectRoot, filename) {
	const root = path.resolve(projectRoot);
	const candidate = path.resolve(filename);
	if (!fs.existsSync(candidate) || isRegisteredUiComponent(root, candidate)) return null;
	const source = readImplementation(candidate);
	if (!source) return null;
	const { references, canonicalPaths } = referencesByImplementation(root);
	if (canonicalPaths.has(candidate)) return null;
	return references.get(source) ?? null;
}

/** The one component-reuse checker used by both the CLI and scaffolded command. */
export async function checkDesignSystem(projectRoot = process.cwd()) {
	const root = path.resolve(projectRoot);
	if (!fs.existsSync(path.join(root, 'package.json'))) {
		return [{ status: 'error', msg: 'Cannot read package.json — run from the project root.' }];
	}

	const sourceRoot = path.join(root, 'src');
	const candidates = walkSvelteFiles(sourceRoot).sort((left, right) => left.localeCompare(right));
	const { references, canonicalPaths } = referencesByImplementation(root);
	const diagnostics = [];
	for (const filename of candidates) {
		const absolute = path.resolve(filename);
		if (canonicalPaths.has(absolute) || isRegisteredUiComponent(root, absolute)) continue;
		const source = readImplementation(absolute);
		if (!source) continue;
		const reference = references.get(source);
		if (reference && reference.filename !== absolute) {
			diagnostics.push({
				status: 'error',
				msg: `${path.relative(root, absolute)} is an exact copy of ${path.relative(root, reference.filename)}; reuse the existing component.`,
				file: path.relative(root, absolute),
				reference: path.relative(root, reference.filename),
				source: reference.kind
			});
		} else {
			references.set(source, { filename: absolute, kind: 'project' });
		}
	}
	return diagnostics;
}

export function printDesignSystemResults(diagnostics) {
	if (diagnostics.length === 0) {
		console.log('✓ [design] no exact component copies found.');
		return;
	}
	for (const result of diagnostics) console.log(`✗ [design] ${result.msg}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
	const diagnostics = await checkDesignSystem();
	printDesignSystemResults(diagnostics);
	process.exitCode = diagnostics.some((result) => result.status === 'error') ? 1 : 0;
}
