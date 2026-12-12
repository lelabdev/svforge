import { existsSync, readFileSync } from 'node:fs';
import { safeProjectPath } from './upgrade';

/**
 * Named patch markers (#331).
 *
 * Addon file patches (schema barrels, config injections, hooks) used to guard
 * idempotence with loose `content.includes('keyword')` checks. A consumer
 * comment merely containing the keyword (a TODO mentioning "jobs") made the
 * patch silently skip — a false negative with no diagnostic.
 *
 * Every SVForge patch carries a NAMED MARKER it can look for: import the
 * helpers from this module, inject `// ${svforgePatchMarker('x-schema')}` on
 * the lines the patch adds, and guard with `hasPatchApplied(content, id)`.
 */


export function legacySchemaImportIssue(content: string, moduleId: string): string | undefined {
	const legacyPath = `$lib/server/${moduleId}/schema`;
	const escapedModuleId = moduleId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const importPattern = new RegExp(`from\\s+(['"])\\$lib/server/${escapedModuleId}/schema(?:\\.js)?\\1`);
	return importPattern.test(content)
		? `The schema barrel contains the unsupported Kit 2 import ${legacyPath}. Migrate this import to the current #lib module path with the official sv CLI, then retry; no addon files were written.`
		: undefined;
}

export function projectLegacySchemaImportIssue(projectRoot: string, moduleId: string): string | undefined {
	const path = `src/lib/server/db/schema.ts`;
	const fullPath = safeProjectPath(projectRoot, path, 'schema barrel');
	if (!existsSync(fullPath)) return undefined;
	return legacySchemaImportIssue(readFileSync(fullPath, 'utf8'), moduleId);
}

/** The exact marker string injected alongside an SVForge patch. */
export function svforgePatchMarker(patchId: string): string {
	return `svforge:patch:${patchId}`;
}

/**
 * Idempotence guard for a patch.
 *
 * - no content → `true` (nothing to patch; mirrors the previous `!content`
 *   early-returns);
 * - content already carries this patch's marker → `true`;
 * - otherwise → `false`: the patch must run.
 */
export function hasPatchApplied(content: string | undefined, patchId: string): boolean {
	return !content || content.includes(svforgePatchMarker(patchId));
}
