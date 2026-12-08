import * as env from '$app/env/private';
import { getMcpOAuthMetadataResponse } from '#lib/server/mcp/endpoint.js';
import { oauthMetadata } from '#lib/server/mcp/auth.js';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ request }) => {
	const response = getMcpOAuthMetadataResponse(request, {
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
		tokenVerifier: undefined,
		oauthMetadata,
	});
	return (
		response ??
		new Response('Authorization-server metadata is not configured', {
			status: 404,
		})
	);
};
