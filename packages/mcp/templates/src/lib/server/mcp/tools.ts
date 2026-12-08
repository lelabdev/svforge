import { z } from 'zod/v4';
import * as env from '$app/env/private';
import type { McpServer } from '@modelcontextprotocol/server';

/** Harmless public example; opt-in is additionally required in the environment. */
export function registerExampleTools(server: McpServer) {
	if (env.MCP_ENABLE_EXAMPLE_TOOL !== 'true') return;
	server.registerTool('get_app_info', {
		description: 'Returns a generic, non-sensitive application description.',
		inputSchema: z.object({})
	}, async () => ({ content: [{ type: 'text', text: 'This application exposes explicitly registered MCP tools.' }] }));
}

/**
 * Register application-specific resources, prompts and tools here. For business
 * tools, check authInfo.scopes (and application roles/ownership) inside each
 * callback. Never accept identity from tool arguments; authInfo is request-scoped.
 */
