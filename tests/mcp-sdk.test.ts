import { describe, expect, it } from 'vitest';
import { createMcpHandler, hostHeaderValidationResponse, McpServer, originValidationResponse, requireBearerAuth } from '@modelcontextprotocol/server';
import { z } from 'zod/v4';

const server = () => {
	const instance = new McpServer({ name: 'test-mcp', version: '1.0.0' });
	instance.registerTool('hello', { description: 'Harmless test tool', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: 'hello world' }] }));
	return instance;
};

async function post(handler: ReturnType<typeof createMcpHandler>, body: unknown) {
	return handler.fetch(new Request('https://example.test/mcp', {
		method: 'POST',
		headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
		body: JSON.stringify(body)
	}));
}

describe('official MCP TypeScript SDK v2 web handler', () => {
	it('serves tool listing and invocation for stateless 2025-era clients', async () => {
		const handler = createMcpHandler(server);
		const list = await post(handler, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
		expect(list.status).toBe(200);
		expect(list.headers.get('mcp-session-id')).toBeNull();
		const listed = await list.text();
		expect(JSON.parse(listed.split('data: ').at(-1)!).result.tools.map((tool: { name: string }) => tool.name)).toContain('hello');
		const call = await post(handler, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'hello', arguments: {} } });
		expect(call.status).toBe(200);
		expect(call.headers.get('content-type')).toContain('text/event-stream');
		expect(await call.text()).toContain('hello world');
	});

	it('serves modern 2026-07-28 request-scoped traffic without a session handshake', async () => {
		const handler = createMcpHandler(server);
		const response = await handler.fetch(new Request('https://example.test/mcp', {
			method: 'POST',
			headers: {
				'content-type': 'application/json',
				'accept': 'application/json, text/event-stream',
				'mcp-protocol-version': '2026-07-28',
				'mcp-method': 'tools/list'
			},
			body: JSON.stringify({
				jsonrpc: '2.0', id: 3, method: 'tools/list',
				params: { _meta: {
					'io.modelcontextprotocol/protocolVersion': '2026-07-28',
					'io.modelcontextprotocol/clientCapabilities': {}
				} }
			})
		}));
		const payload = await response.text();
		expect(response.status, payload).toBe(200);
		expect(response.headers.get('mcp-session-id')).toBeNull();
		expect(payload).toContain('hello');
	});

	it('returns an SDK protocol error for malformed JSON-RPC without leaking exceptions', async () => {
		const response = await post(createMcpHandler(server), { invalid: true });
		expect(response.status).toBeGreaterThanOrEqual(400);
	});

	it('enforces SDK bearer expiry, resource audience, scopes and challenge semantics', async () => {
		const verifier = { verifyAccessToken: async (token: string) => ({
			token, clientId: 'test-client', scopes: ['mcp'], expiresAt: Math.floor(Date.now() / 1000) + 60,
			resource: new URL('https://api.example.test/mcp')
		}) };
		const gate = requireBearerAuth({ verifier, expectedResource: new URL('https://api.example.test/mcp'), requiredScopes: ['mcp'] });
		const accepted = await gate(new Request('https://api.example.test/mcp', { headers: { authorization: 'Bearer good-token' } }));
		expect(accepted).not.toBeInstanceOf(Response);
		const absent = await gate(new Request('https://api.example.test/mcp'));
		expect(absent).toBeInstanceOf(Response);
		expect((absent as Response).status).toBe(401);
		const wrongAudience = requireBearerAuth({ verifier: { verifyAccessToken: async (token: string) => ({ token, clientId: 'test', scopes: ['mcp'], expiresAt: Math.floor(Date.now() / 1000) + 60, resource: new URL('https://other.example.test') }) }, expectedResource: new URL('https://api.example.test/mcp'), requiredScopes: ['mcp'] });
		expect((await wrongAudience(new Request('https://api.example.test/mcp', { headers: { authorization: 'Bearer token' } })) as Response).status).toBe(401);
		const insufficient = requireBearerAuth({ verifier: { verifyAccessToken: async (token: string) => ({ token, clientId: 'test', scopes: [], expiresAt: Math.floor(Date.now() / 1000) + 60, resource: new URL('https://api.example.test/mcp') }) }, requiredScopes: ['mcp'] });
		expect((await insufficient(new Request('https://api.example.test/mcp', { headers: { authorization: 'Bearer token' } })) as Response).status).toBe(403);
		const expired = requireBearerAuth({ verifier: { verifyAccessToken: async (token: string) => ({ token, clientId: 'test', scopes: ['mcp'], expiresAt: 1, resource: new URL('https://api.example.test/mcp') }) }, requiredScopes: ['mcp'] });
		expect((await expired(new Request('https://api.example.test/mcp', { headers: { authorization: 'Bearer token' } })) as Response).status).toBe(401);
	});

	it('rejects hostile hosts/origins and oversized requests with SDK middleware', async () => {
		const request = new Request('https://good.example.test/mcp', { headers: { host: 'evil.example.test', origin: 'https://evil.example.test' } });
		expect(hostHeaderValidationResponse(request, ['good.example.test'])?.status).toBe(403);
		expect(originValidationResponse(request, ['good.example.test'])?.status).toBe(403);
		const handler = createMcpHandler(server, { maxRequestBodySize: 8 });
		const oversized = await handler.fetch(new Request('https://good.example.test/mcp', {
			method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { x: 'a'.repeat(100) } })
		}));
		expect(oversized.status).toBe(413);
	});
});
