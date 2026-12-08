import { McpServer } from '@modelcontextprotocol/server';
import { registerExampleTools } from './tools.js';

export function createAppMcpServer() {
	const server = new McpServer({ name: 'svelteforge-app', version: '1.0.0' });
	registerExampleTools(server);
	// Explicitly register consumer-owned resources, prompts and tools here.
	return server;
}
