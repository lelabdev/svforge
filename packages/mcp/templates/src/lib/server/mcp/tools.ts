import { z } from 'zod/v4';
import type { McpServer } from '@modelcontextprotocol/server';

/** Harmless public example; opt-in is additionally required in the environment. */
export function registerExampleTools(server: McpServer, enabled: boolean) {
	if (!enabled) return;
	server.registerTool(
		'get_app_info',
		{
			description: 'Returns a generic, non-sensitive application description.',
			inputSchema: z.object({}),
		},
		async () => ({
			content: [
				{
					type: 'text',
					text: 'This application exposes explicitly registered MCP tools.',
				},
			],
		}),
	);
}

/**
 * Register application-specific resources, prompts and tools here. For business
 * tools, check authInfo.scopes (and application roles/ownership) inside each
 * callback. Never accept identity from tool arguments; authInfo is request-scoped.
 */
