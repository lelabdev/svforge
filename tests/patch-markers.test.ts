import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hasPatchApplied, legacySchemaImportIssue, svforgePatchMarker } from '../packages/addon-kit/src/patch';
import { ROOT } from './helpers';

/**
 * #331 — named patch markers. Addon patches used to guard idempotence with
 * loose `content.includes('keyword')` checks: a consumer comment merely
 * containing the keyword silently skipped the patch (false negative). Every
 * patch now carries a `svforge:patch:<id>` marker, with legacy patterns kept
 * for installs made before the convention.
 */
describe('named patch markers (#331)', () => {
	const schemaBarrelModules = [
		['notifications', 'notifications-schema'],
		['audit', 'audit-schema'],
		['jobs', 'jobs-schema'],
		['chat', 'chat-schema'],
		['blog', 'vite-mdsvex'],
		['blog', 'posts-hooks']
	] as const;

	it('marker round-trips: applied content is detected', () => {
		const marker = svforgePatchMarker('jobs-schema');
		expect(marker).toBe('svforge:patch:jobs-schema');
		expect(hasPatchApplied(`import x; // ${marker}\nexport {}`, 'jobs-schema')).toBe(true);
	});

	it('only a named marker or absent content counts as already patched', () => {
		expect(hasPatchApplied(undefined, 'jobs-schema')).toBe(true);
		expect(hasPatchApplied('', 'jobs-schema')).toBe(true);
		expect(hasPatchApplied('export {};', 'jobs-schema')).toBe(false);
		// Legacy structures without the named marker are not accepted as proof
		// of installation; fresh patches mark their own output explicitly.
		expect(hasPatchApplied("import { jobs } from '$lib/server/jobs/schema';", 'jobs-schema')).toBe(false);
		expect(hasPatchApplied("import { jobs } from '#lib/server/jobs/schema.js';", 'jobs-schema')).toBe(false);
	});

	it('blocks legacy schema imports regardless of quote style or extension', () => {
		expect(legacySchemaImportIssue(`import { auditLogs } from '$lib/server/audit/schema';`, 'audit')).toContain('unsupported Kit 2 import');
		expect(legacySchemaImportIssue('import { auditLogs } from "$lib/server/audit/schema.js";', 'audit')).toContain('unsupported Kit 2 import');
		expect(legacySchemaImportIssue(`import { jobs } from '#lib/server/jobs/schema.js';`, 'jobs')).toBeUndefined();
	});

	it('a consumer comment mentioning the keyword no longer skips the patch', () => {
		// OLD behavior: content.includes('jobs') → true → patch skipped forever.
		const consumerSchema = `// TODO: audit how the jobs queue could hook here.\nexport {};\n`;
		expect(hasPatchApplied(consumerSchema, 'jobs-schema')).toBe(false);
	});

	it('blog markerless structures are not accepted as already patched', () => {
		// a TODO mentioning mdsvex / mdx-post must NOT count as "already patched"…
		expect(hasPatchApplied('// TODO: evaluate mdsvex for markdown', 'vite-mdsvex')).toBe(false);
		expect(hasPatchApplied('// TODO: migrate the mdx-post transport', 'posts-hooks')).toBe(false);
		const markerlessVite = "plugins: [mdsvex({ extensions: ['.md'] }), sveltekit()]";
		expect(hasPatchApplied(markerlessVite, 'vite-mdsvex')).toBe(false);
		const markerlessHook = "const transport: Transport = { 'mdx-post': { encode: (v) => [v.slug] } };";
		expect(hasPatchApplied(markerlessHook, 'posts-hooks')).toBe(false);
	});

	it('every migrated addon patch uses the shared guard (#331)', () => {
		for (const [module, patchId] of schemaBarrelModules) {
			const index = readFileSync(join(ROOT, `packages/${module}/src/index.ts`), 'utf-8');
			expect(index, `${module} imports hasPatchApplied`).toContain('hasPatchApplied');
			expect(index, `${module} guards ${patchId}`).toContain(`'${patchId}'`);
		}
		// uploads migrated to a real JSON transformation (scripts.test), not a
		// string includes on `"test"`.
		const uploads = readFileSync(join(ROOT, 'packages/uploads/src/index.ts'), 'utf-8');
		expect(uploads).not.toMatch(/content\.includes\('"test"'\)/);
		expect(uploads).toMatch(/pkg\.scripts\?\.test/);
	});
});
