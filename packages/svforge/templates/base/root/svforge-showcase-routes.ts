import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type SvelteKitFiles = {
	src?: string;
	routes?: string;
	[key: string]: unknown;
};

/**
 * Keep route files untouched and expose a temporary route root that excludes
 * the showcase only for explicitly requested production builds.
 */
export function showcaseRouteFiles(files: SvelteKitFiles = {}): SvelteKitFiles {
	const excluded = process.env.NODE_ENV === 'production' && process.env.SVFORGE_EXCLUDE_SHOWCASE === 'true';
	process.env.VITE_SVFORGE_EXCLUDE_SHOWCASE = String(excluded);
	if (!excluded) return files;

	const sourceRoutes = path.resolve(files.routes ?? path.join(files.src ?? 'src', 'routes'));
	const routeView = mkdtempSync(path.join(tmpdir(), 'svforge-routes-'));
	process.on('exit', () => rmSync(routeView, { recursive: true, force: true }));
	for (const entry of readdirSync(sourceRoutes, { withFileTypes: true })) {
		if (entry.name === 'showcase') continue;
		symlinkSync(path.join(sourceRoutes, entry.name), path.join(routeView, entry.name), entry.isDirectory() ? 'dir' : 'file');
	}
	return { ...files, routes: routeView };
}
