import { describe, expect, it } from 'vitest';
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { McpServer, OAuthError, OAuthErrorCode, requireScopes } from '@modelcontextprotocol/server';
import { z } from 'zod/v4';
import { createAppMcpServer } from '../packages/mcp/templates/src/lib/server/mcp';
import { createMcpPostHandler, getMcpOAuthMetadataResponse, type McpRuntimeConfig } from '../packages/mcp/templates/src/lib/server/mcp/endpoint';

const resource = new URL('https://mcp.example.test/mcp');
const oauthMetadata = {
	issuer: 'https://auth.example.test',
	authorization_endpoint: 'https://auth.example.test/authorize',
	token_endpoint: 'https://auth.example.test/token',
	response_types_supported: ['code']
};

function config(): McpRuntimeConfig {
	return {
		enabled: 'true',
		allowedHosts: 'mcp.example.test',
		allowedOrigins: 'mcp.example.test',
		resourceUrl: resource.href,
		requiredScopes: 'mcp',
		rateLimitPerMinute: undefined,
		maxConcurrentRequests: undefined,
		requestTimeoutMs: undefined,
		nodeEnv: 'production',
		tokenVerifier: {
			async verifyAccessToken(value) {
				if (value === 'bad-issuer') throw new OAuthError(OAuthErrorCode.InvalidToken, 'Invalid token');
				return {
					token: value,
					clientId: value === 'denied' ? 'unprivileged-client' : value.startsWith('client-') ? value : 'trusted-client',
					scopes: value === 'no-tool-scope' ? ['mcp'] : ['mcp', 'data:read'],
					expiresAt: value === 'expired' ? 1 : Math.floor(Date.now() / 1000) + 60,
					resource: value === 'wrong-audience' ? new URL('https://other.example.test/mcp') : resource
				};
			}
		},
		oauthMetadata
	};
}

function makeServer() {
	const server = new McpServer({ name: 'generated-app', version: '1.0.0' });
	server.registerTool('public_info', { description: 'Public harmless info', inputSchema: z.object({}) }, async () => ({ content: [{ type: 'text', text: 'public info' }] }));
	server.registerTool('read_private', {
		description: 'Read an authorized private value',
		inputSchema: z.object({}),
		scopeChallenge: requireScopes('data:read')
	}, async (_args, ctx) => {
		if (ctx.http?.authInfo?.clientId !== 'trusted-client') return { content: [{ type: 'text', text: 'Forbidden' }], isError: true };
		return { content: [{ type: 'text', text: 'private value' }] };
	});
	server.registerResource('status', 'app://status', { description: 'Public status' }, async (uri) => ({ contents: [{ uri: uri.href, text: 'online' }] }));
	server.registerPrompt('summary', { description: 'A simple prompt', argsSchema: z.object({}) }, async () => ({ messages: [{ role: 'user', content: { type: 'text', text: 'Summarize public information.' } }] }));
	return server;
}

async function sdkClient(token = 'valid', post = createMcpPostHandler(makeServer, config)) {
	const transport = new StreamableHTTPClientTransport(resource, {
		authProvider: { token: async () => token },
		fetch: async (input, init) => {
			const request = new Request(input, init);
			if (!request.headers.has('host')) request.headers.set('host', resource.host);
			return post(request);
		}
	});
	const client = new Client({ name: 'endpoint-integration-test', version: '1.0.0' });
	await client.connect(transport);
	return { client, transport };
}

async function rawRequest(token: string | undefined, body: unknown, cfg = config(), post = createMcpPostHandler(makeServer, () => cfg)) {
	return post(new Request(resource, {
		method: 'POST',
		headers: {
			host: 'mcp.example.test',
			...(token ? { authorization: `Bearer ${token}` } : {}),
			'content-type': 'application/json',
			accept: 'application/json, text/event-stream'
		},
		body: JSON.stringify(body)
	}));
}

describe('generated MCP endpoint composition with official SDK client', () => {
	it('serves tools, resources, prompts and an authorized operation through a real modern client', async () => {
		const { client, transport } = await sdkClient();
		try {
			expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(['public_info', 'read_private']);
			expect((await client.listResources()).resources.map((item) => item.uri)).toContain('app://status');
			expect((await client.listPrompts()).prompts.map((prompt) => prompt.name)).toContain('summary');
			expect((await client.callTool({ name: 'public_info', arguments: {} })).content).toMatchObject([{ text: 'public info' }]);
			expect((await client.callTool({ name: 'read_private', arguments: {} })).content).toMatchObject([{ text: 'private value' }]);
		} finally {
			await client.close();
			await transport.close();
		}
	});

	it('serves the shipped get_app_info tool and isolates concurrent clients through one factory handler', async () => {
		const post = createMcpPostHandler(() => {
			const server = createAppMcpServer(true);
			server.registerTool('who_am_i', { description: 'Returns the verified caller', inputSchema: z.object({}) }, async (_args, ctx) => ({
				content: [{ type: 'text', text: ctx.http?.authInfo?.clientId ?? 'missing' }]
			}));
			return server;
		}, config);
		const [one, two] = await Promise.all([sdkClient('client-one', post), sdkClient('client-two', post)]);
		try {
			const [info, [oneIdentity, twoIdentity]] = await Promise.all([
				one.client.callTool({ name: 'get_app_info', arguments: {} }),
				Promise.all([
					one.client.callTool({ name: 'who_am_i', arguments: {} }),
					two.client.callTool({ name: 'who_am_i', arguments: {} })
				])
			]);
			expect(info.content).toMatchObject([{ text: 'This application exposes explicitly registered MCP tools.' }]);
			expect(oneIdentity.content).toMatchObject([{ text: 'client-one' }]);
			expect(twoIdentity.content).toMatchObject([{ text: 'client-two' }]);
		} finally {
			await Promise.all([one.client.close(), two.client.close()]);
			await Promise.all([one.transport.close(), two.transport.close()]);
		}
	});

	it('keeps operation-level identity isolated between concurrent clients', async () => {
		const [allowed, denied] = await Promise.all([sdkClient('valid'), sdkClient('denied')]);
		try {
			const [allowedResult, deniedResult] = await Promise.all([
				allowed.client.callTool({ name: 'read_private', arguments: {} }),
				denied.client.callTool({ name: 'read_private', arguments: {} })
			]);
			expect(allowedResult.content).toMatchObject([{ text: 'private value' }]);
			expect(deniedResult.isError).toBe(true);
			expect(deniedResult.content).toMatchObject([{ text: 'Forbidden' }]);
		} finally {
			await Promise.all([allowed.client.close(), denied.client.close()]);
			await Promise.all([allowed.transport.close(), denied.transport.close()]);
		}
	});

	it('returns OAuth 401/403 challenges for missing, invalid, expired, wrong-audience and insufficient-scope tokens', async () => {
		const requestBody = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
		for (const token of [undefined, 'bad-issuer', 'expired', 'wrong-audience']) {
			const response = await rawRequest(token, requestBody);
			expect(response.status).toBe(401);
			expect(response.headers.get('www-authenticate')).toContain('resource_metadata="https://mcp.example.test/.well-known/oauth-protected-resource/mcp"');
		}
		const insufficient = await rawRequest('no-tool-scope', {
			jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'read_private', arguments: {} }
		});
		expect(insufficient.status).toBe(403);
		expect(insufficient.headers.get('www-authenticate')).toContain('scope="data:read"');
	});

	it('fails closed for disabled/invalid resource config and rejects host/origin attacks', async () => {
		const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
		expect((await rawRequest('valid', body, { ...config(), enabled: 'false' })).status).toBe(404);
		expect((await rawRequest('valid', body, { ...config(), resourceUrl: 'not a URL' })).status).toBe(404);
		expect((await rawRequest('valid', body, { ...config(), allowedHosts: '*.example.test' })).status).toBe(404);
		expect((await rawRequest('valid', body, { ...config(), requiredScopes: '   ' })).status).toBe(404);
		const post = createMcpPostHandler(makeServer, () => config());
		const hostile = await post(new Request(resource, {
			method: 'POST',
			headers: { host: 'evil.example.test', origin: 'https://evil.example.test', authorization: 'Bearer valid', 'content-type': 'application/json' },
			body: JSON.stringify(body)
		}));
		expect(hostile.status).toBe(403);
		const hostileOrigin = await post(new Request(resource, {
			method: 'POST',
			headers: { host: 'mcp.example.test', origin: 'https://evil.example.test', authorization: 'Bearer valid', 'content-type': 'application/json' },
			body: JSON.stringify(body)
		}));
		expect(hostileOrigin.status).toBe(403);
	});

	it('enforces effective rate, concurrency and request-time configuration', async () => {
		const rateConfig = { ...config(), rateLimitPerMinute: '1' };
		const rateHandler = createMcpPostHandler(makeServer, () => rateConfig);
		const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
		expect((await rawRequest('same-client', body, rateConfig, rateHandler)).status).toBe(200);
		const limited = await rawRequest('same-client', { ...body, id: 2 }, rateConfig, rateHandler);
		expect(limited.status).toBe(429);
		expect(limited.headers.get('retry-after')).toBe('60');

		let releaseVerifier!: () => void;
		let verifierStarted!: () => void;
		const blocked = new Promise<void>((resolve) => { releaseVerifier = resolve; });
		const started = new Promise<void>((resolve) => { verifierStarted = resolve; });
		const concurrentConfig = {
			...config(), maxConcurrentRequests: '1',
			tokenVerifier: { async verifyAccessToken(token: string) {
				if (token === 'slow') { verifierStarted(); await blocked; }
				return { token, clientId: token, scopes: ['mcp'], expiresAt: Math.floor(Date.now() / 1000) + 60, resource };
			} }
		};
		const concurrentHandler = createMcpPostHandler(makeServer, () => concurrentConfig);
		const pending = rawRequest('slow', body, concurrentConfig, concurrentHandler);
		await started;
		expect((await rawRequest('other', { ...body, id: 2 }, concurrentConfig, concurrentHandler)).status).toBe(503);
		releaseVerifier();
		expect((await pending).status).toBe(200);

		let releaseSlowVerifier!: () => void;
		const slowConfig = {
			...config(), requestTimeoutMs: '100',
			tokenVerifier: { async verifyAccessToken(token: string) {
				await new Promise<void>((resolve) => { releaseSlowVerifier = resolve; });
				return { token, clientId: token, scopes: ['mcp'], expiresAt: Math.floor(Date.now() / 1000) + 60, resource };
			} }
		};
		const slowHandler = createMcpPostHandler(makeServer, () => slowConfig);
		const timedOut = await rawRequest('slow', body, slowConfig, slowHandler);
		expect(timedOut.status).toBe(504);
		releaseSlowVerifier();
	});

	it('holds its concurrency slot until the SDK response stream is consumed', async () => {
		const streamConfig = { ...config(), maxConcurrentRequests: '1' };
		const streamHandler = createMcpPostHandler(makeServer, () => streamConfig);
		const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
		const first = await rawRequest('valid', body, streamConfig, streamHandler);
		expect(first.status).toBe(200);
		expect(first.body).not.toBeNull();
		expect((await rawRequest('valid', { ...body, id: 2 }, streamConfig, streamHandler)).status).toBe(503);

		await first.arrayBuffer();
		const next = await rawRequest('valid', { ...body, id: 3 }, streamConfig, streamHandler);
		expect(next.status).toBe(200);
		await next.body!.cancel();
		const afterCancel = await rawRequest('valid', { ...body, id: 4 }, streamConfig, streamHandler);
		expect(afterCancel.status).toBe(200);
		await afterCancel.arrayBuffer();
	});

	it('rejects invalid rate, concurrency and timeout settings', async () => {
		const body = { jsonrpc: '2.0', id: 1, method: 'tools/list' };
		for (const override of [
			{ rateLimitPerMinute: '0' }, { rateLimitPerMinute: '1.5' },
			{ maxConcurrentRequests: '1001' }, { requestTimeoutMs: '99' }, { requestTimeoutMs: 'invalid' }
		]) expect((await rawRequest('valid', body, { ...config(), ...override })).status).toBe(404);
	});

	it('serves matching OAuth metadata and refuses a missing or invalid provider configuration', async () => {
		const request = new Request('https://mcp.example.test/.well-known/oauth-protected-resource/mcp');
		const response = getMcpOAuthMetadataResponse(request, config());
		expect(response?.status).toBe(200);
		expect(response?.headers.get('access-control-allow-origin')).toBe('*');
		expect(await response?.json()).toMatchObject({ resource: resource.href, authorization_servers: [oauthMetadata.issuer] });
		expect(getMcpOAuthMetadataResponse(request, { ...config(), oauthMetadata: undefined })).toBeUndefined();
		expect(getMcpOAuthMetadataResponse(request, { ...config(), oauthMetadata: { ...oauthMetadata, issuer: 'not a URL' } })).toBeUndefined();
		const authorizationServer = getMcpOAuthMetadataResponse(
			new Request('https://mcp.example.test/.well-known/oauth-authorization-server'), config()
		);
		expect(authorizationServer?.status).toBe(200);

		const developmentConfig = {
			...config(), nodeEnv: 'development', allowedHosts: 'localhost', allowedOrigins: 'localhost',
			resourceUrl: 'http://localhost/mcp'
		};
		const developmentMetadata = getMcpOAuthMetadataResponse(
			new Request('http://localhost/.well-known/oauth-protected-resource/mcp'), developmentConfig
		);
		expect(developmentMetadata?.status).toBe(200);
	});
});
