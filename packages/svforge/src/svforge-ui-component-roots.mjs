import * as fs from 'node:fs';
import * as path from 'node:path';

/** Validate and normalize a registered component root using SVForge's UI boundary rules. */
export function validateComponentRoot(root, componentRoot) {
	if (!componentRoot || path.isAbsolute(componentRoot) || /^[a-z]:[\\/]/i.test(componentRoot) || /^[/\\]{2}/.test(componentRoot) || /(^|[\\/])\.\.([\\/]|$)/.test(componentRoot) || /[*?{}]/.test(componentRoot)) {
		throw new Error('Component roots must be safe project-relative paths without traversal or glob patterns.');
	}
	const absoluteRoot = path.resolve(root);
	const absoluteComponentRoot = path.resolve(absoluteRoot, componentRoot);
	const relativeRoot = path.relative(absoluteRoot, absoluteComponentRoot);
	if (!relativeRoot || relativeRoot === '..' || relativeRoot.startsWith(`..${path.sep}`) || path.isAbsolute(relativeRoot)) {
		throw new Error(`Component root "${componentRoot}" must be a narrow directory inside src/lib/components/<library>.`);
	}
	const normalizedRoot = relativeRoot.split(path.sep).join('/');
	const segments = normalizedRoot.split('/');
	const sharedComponentDir = ['ui', 'primitives', 'layout'].includes(segments[3]);
	if (segments.length < 4 || !normalizedRoot.startsWith('src/lib/components/') || segments[3] === 'svforge' || (sharedComponentDir && segments.length === 4)) {
		throw new Error(`Component root "${componentRoot}" must be a narrow directory inside src/lib/components/<library>.`);
	}
	return normalizedRoot;
}

/** Read registered roots, accepting only the same safe, narrow roots as `svforge ui register`. */
export function getRegisteredUiComponentRoots(projectRoot) {
	const root = path.resolve(projectRoot);
	const manifestPath = path.join(root, '.svforge.json');
	try {
		const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
		const libraries = Array.isArray(manifest.ui?.libraries) ? manifest.ui.libraries : [];
		return libraries.flatMap((library) =>
			Array.isArray(library.componentRoots)
				? library.componentRoots.map((componentRoot) => validateComponentRoot(root, componentRoot))
				: []
		);
	} catch {
		return [];
	}
}

/** Whether a file is within a validated, explicitly registered UI component root. */
export function isRegisteredUiComponent(projectRoot, filename) {
	const root = path.resolve(projectRoot);
	const absoluteFile = path.resolve(filename);
	return getRegisteredUiComponentRoots(root).some((componentRoot) => {
		const absoluteRoot = path.resolve(root, componentRoot);
		const relative = path.relative(absoluteRoot, absoluteFile);
		return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
	});
}
