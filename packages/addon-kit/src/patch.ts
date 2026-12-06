/**
 * Named patch markers (#331).
 *
 * Addon file patches (schema barrels, config injections, hooks) used to guard
 * idempotence with loose `content.includes('keyword')` checks. A consumer
 * comment merely containing the keyword (a TODO mentioning "jobs") made the
 * patch silently skip — a false negative with no diagnostic.
 *
 * Every SVForge patch now carries a NAMED MARKER it can look for: import the
 * helpers from this module, inject `// ${svforgePatchMarker('x-schema')}` on
 * the lines the patch adds, and guard with `hasPatchApplied(content, id,
 * legacyPatterns)`.
 *
 * `legacyPatterns` keep installs made BEFORE the marker convention idempotent
 * (their files contain the old, precise pattern but no marker).
 */

/**
 * Detect an MDsveX Svelte preprocessor embedded in SvelteKit's Vite plugin.
 * MDsveX 0.x uses this shape; MDsveX 1.x must instead be a top-level Vite plugin.
 */
export function hasLegacyMdsvexPreprocessor(content: string | undefined): boolean {
	return typeof content === 'string' && /sveltekit\s*\(\s*\{[\s\S]*?\bpreprocess\s*:\s*mdsvex\s*\(/.test(content);
}

/** Detect MDsveX called as a top-level entry in Vite's `plugins` array. */
export function hasMdsvexVitePlugin(content: string | undefined): boolean {
	if (typeof content !== 'string') return false;
	const pluginsIndex = content.search(/\bplugins\s*:\s*\[/);
	if (pluginsIndex < 0) return false;
	const call = /\bmdsvex\s*\(/g;
	call.lastIndex = pluginsIndex;
	const match = call.exec(content);
	if (!match) return false;
	const pluginIndex = match.index;
	const sveltekitIndex = content.indexOf('sveltekit(', pluginsIndex);
	// The addon inserts the MDsveX plugin before SvelteKit. A call after
	// SvelteKit may be nested in its options and is not a Vite plugin.
	return sveltekitIndex < 0 || pluginIndex < sveltekitIndex;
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
 * - content matches a legacy pattern (pre-marker installs) → `true`;
 * - otherwise → `false`: the patch must run.
 */
export function hasPatchApplied(
	content: string | undefined,
	patchId: string,
	legacyPatterns: readonly string[] = []
): boolean {
	if (!content) return true;
	if (content.includes(svforgePatchMarker(patchId))) return true;
	return legacyPatterns.some((pattern) => content.includes(pattern));
}
