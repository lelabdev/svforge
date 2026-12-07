import { mkdtempSync, readdirSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

type SvelteKitFiles = {
	src?: string;
	routes?: string;
	[key: string]: unknown;
};

/**
 * Return a temporary route root that excludes showcase only for explicitly
 * opted-in production builds. Call this for `kit.files.routes` while retaining
 * the rest of the consumer's `kit.files` options in an object literal.
 */
export function showcaseRouteRoot(files: SvelteKitFiles = {}): string {
	const configuredRoutes = files.routes ?? path.join(files.src ?? 'src', 'routes');
	const excluded = process.env.NODE_ENV === 'production' && process.env.SVFORGE_EXCLUDE_SHOWCASE === 'true';
	process.env.VITE_SVFORGE_EXCLUDE_SHOWCASE = String(excluded);
	if (!excluded) return configuredRoutes;

	const sourceRoutes = path.resolve(configuredRoutes);
	const routeView = mkdtempSync(path.join(tmpdir(), 'svforge-routes-'));
	process.on('exit', () => rmSync(routeView, { recursive: true, force: true }));
	for (const entry of readdirSync(sourceRoutes, { withFileTypes: true })) {
		if (entry.name === 'showcase') continue;
		symlinkSync(path.join(sourceRoutes, entry.name), path.join(routeView, entry.name), entry.isDirectory() ? 'dir' : 'file');
	}
	return routeView;
}
