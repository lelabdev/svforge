import type { ModelContext, WebMcpTool } from './types.js';

/**
 * Explicitly register tools when a component mounts. Returns synchronous
 * cleanup suitable for Svelte onMount. Unsupported browsers are a no-op;
 * cleanup aborts pending and active registrations using the native API.
 */
export function registerWebMcpTools(tools: readonly WebMcpTool[]): () => void {
	if (typeof document === 'undefined') return () => {};
	const context: ModelContext | undefined = document.modelContext;
	if (!context || typeof context.registerTool !== 'function') return () => {};
	const controller = new AbortController();
	const registered: string[] = [];
	const claimed = tools.filter((tool) => tool.name && !registeredNames.has(tool.name));
	for (const tool of claimed) registeredNames.add(tool.name);
	const registration = Promise.all(claimed.map(async (tool) => {
		try {
			await context.registerTool(tool, { signal: controller.signal });
			registered.push(tool.name);
		} catch {
			registeredNames.delete(tool.name);
		}
	}));
	context.waitForToolsUntil(registration);
	let cleaned = false;
	return () => {
		if (cleaned) return;
		cleaned = true;
		controller.abort();
		for (const name of claimed.map(({ name }) => name)) registeredNames.delete(name);
		registered.length = 0;
	};
}

const registeredNames = new Set<string>();
