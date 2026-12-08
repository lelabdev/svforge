import * as env from '$app/env/private';
import type { RequestHandler } from './$types';
import { createAppMcpServer } from '#lib/server/mcp/index.js';
import { tokenVerifier, oauthMetadata } from '#lib/server/mcp/auth.js';
import { createMcpPostHandler } from '#lib/server/mcp/endpoint.js';

const post = createMcpPostHandler(
	() => createAppMcpServer(env.MCP_ENABLE_EXAMPLE_TOOL === 'true'),
	() => ({
		enabled: env.MCP_ENABLED,
		allowedHosts: env.MCP_ALLOWED_HOSTS,
		allowedOrigins: env.MCP_ALLOWED_ORIGINS,
		resourceUrl: env.MCP_RESOURCE_URL,
		requiredScopes: env.MCP_REQUIRED_SCOPES,
		rateLimitPerMinute: env.MCP_RATE_LIMIT_PER_MINUTE,
		maxConcurrentRequests: env.MCP_MAX_CONCURRENT_REQUESTS,
		requestTimeoutMs: env.MCP_REQUEST_TIMEOUT_MS,
		nodeEnv:
			process.env.NODE_ENV === 'development' ? 'development' : 'production',
		tokenVerifier,
		oauthMetadata,
	}),
);

export const GET: RequestHandler = async () =>
	new Response('MCP endpoint requires POST', {
		status: 405,
		headers: { allow: 'POST' },
	});
export const DELETE: RequestHandler = async () =>
	new Response('MCP endpoint is stateless', {
		status: 405,
		headers: { allow: 'POST' },
	});
export const POST: RequestHandler = ({ request }) => post(request);
