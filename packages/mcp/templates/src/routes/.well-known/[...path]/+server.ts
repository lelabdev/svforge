import { oauthMetadataResponse } from '@modelcontextprotocol/server';
import type { RequestHandler } from './$types';
import { oauthMetadata } from '#lib/server/mcp/auth.js';

export const GET: RequestHandler = ({ request }) => {
	if (!oauthMetadata || !process.env.MCP_RESOURCE_URL) return new Response('OAuth resource metadata is not configured', { status: 404 });
	const response = oauthMetadataResponse(request, {
		oauthMetadata,
		resourceServerUrl: new URL(process.env.MCP_RESOURCE_URL!),
		scopesSupported: (process.env.MCP_REQUIRED_SCOPES ?? 'mcp').split(/\s+/).filter(Boolean),
		resourceName: 'SvelteKit MCP server'
	});
	return response ?? new Response('Not found', { status: 404 });
};
