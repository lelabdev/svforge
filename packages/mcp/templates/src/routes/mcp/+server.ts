import { createMcpHandler, getOAuthProtectedResourceMetadataUrl, hostHeaderValidationResponse, originValidationResponse, requireBearerAuth } from '@modelcontextprotocol/server';
import type { RequestHandler } from './$types';
import { createAppMcpServer } from '#lib/server/mcp/index.js';
import { tokenVerifier } from '#lib/server/mcp/auth.js';

const handler = createMcpHandler(createAppMcpServer, { maxRequestBodySize: 64 * 1024 });
const list = (value: string | undefined) => (value ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

export const GET: RequestHandler = async () => new Response('MCP endpoint requires POST', { status: 405, headers: { allow: 'POST' } });
export const DELETE: RequestHandler = async () => new Response('MCP endpoint is stateless', { status: 405, headers: { allow: 'POST' } });
export const POST: RequestHandler = async ({ request, url }) => {
	// Installation alone never publishes an endpoint. This gate deliberately
	// requires an OAuth verifier and exact host/origin policy even in development.
	const hosts = list(process.env.MCP_ALLOWED_HOSTS);
	const origins = list(process.env.MCP_ALLOWED_ORIGINS);
	const resource = process.env.MCP_RESOURCE_URL;
	if (process.env.MCP_ENABLED !== 'true' || !tokenVerifier || hosts.length === 0 || origins.length === 0 || !resource) {
		return new Response('MCP is not configured', { status: 404 });
	}
	if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') return new Response('HTTPS required', { status: 403 });
	const hostFailure = hostHeaderValidationResponse(request, hosts);
	if (hostFailure) return hostFailure;
	const originFailure = originValidationResponse(request, origins);
	if (originFailure) return originFailure;
	const auth = await requireBearerAuth({
		verifier: tokenVerifier,
		expectedResource: new URL(resource),
		requiredScopes: (process.env.MCP_REQUIRED_SCOPES ?? 'mcp').split(/\s+/).filter(Boolean),
		resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(new URL(resource))
	})(request);
	if (auth instanceof Response) return auth;
	return handler.fetch(request, { authInfo: auth });
};
