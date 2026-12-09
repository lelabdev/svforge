import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerWebMcpTools } from '../packages/webmcp/templates/src/lib/webmcp/register';

describe('WebMCP browser registration', () => {
	afterEach(() => { vi.unstubAllGlobals(); });
	it('is safe during SSR and in unsupported browsers', () => {
		vi.stubGlobal('document', undefined);
		expect(() => registerWebMcpTools([])).not.toThrow();
		vi.stubGlobal('document', {});
		expect(() => registerWebMcpTools([])).not.toThrow();
	});
	it('registers explicitly, skips duplicate active names, and aborts on cleanup', async () => {
		const registerTool = vi.fn(async () => {});
		const waitForToolsUntil = vi.fn();
		vi.stubGlobal('document', { modelContext: { registerTool, waitForToolsUntil } });
		const tool = { name: 'read', description: 'Read public info', inputSchema: { type: 'object' }, execute: () => ({ ok: true }) };
		const cleanup = registerWebMcpTools([tool]);
		const duplicateCleanup = registerWebMcpTools([tool]);
		await Promise.resolve();
		expect(registerTool).toHaveBeenCalledTimes(1);
		cleanup(); cleanup();
		expect((registerTool.mock.calls[0] as unknown as [unknown, { signal: AbortSignal }])[1].signal.aborted).toBe(true);
		const remountCleanup = registerWebMcpTools([tool]);
		await Promise.resolve();
		expect(registerTool).toHaveBeenCalledTimes(2);
		remountCleanup(); duplicateCleanup();
		expect(waitForToolsUntil).toHaveBeenCalledTimes(3);
	});
	it('does not let a registration failure break page setup', async () => {
		vi.stubGlobal('document', { modelContext: { registerTool: vi.fn(async () => { throw Error('unsupported'); }), waitForToolsUntil: vi.fn() } });
		expect(() => registerWebMcpTools([{ name: 'broken', description: '', inputSchema: {}, execute: () => null }])).not.toThrow();
		await Promise.resolve();
	});
});
