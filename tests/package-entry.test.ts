import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT } from './helpers';

describe('addon-kit package entry', () => {
	it('exports the plan-before-write APIs used by published add-ons', async () => {
		const distPath = join(ROOT, 'packages/addon-kit/dist/index.js');
		if (!existsSync(distPath)) return; // CI builds all packages before tests
		const dist = (await import(pathToFileURL(distPath).href)) as Record<string, unknown>;
		for (const name of [
			'planManifestEnrich',
			'planManifestEnrichContent',
			'planCatalogMerges',
			'planAddonContext',
			'checkModuleCapabilities',
			'JsonGuardError',
			'frameworkCompatibilityIssue',
			'frameworkCompatibilityFromDependencyVersion'
		]) {
			expect(dist[name], `${name} must be exported by @svforge/addon-kit`).toBeDefined();
		}
	});
});
