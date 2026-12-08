import { defineAddon, defineAddonOptions } from 'sv';
import { checkModuleCapabilities, planAddonContext } from '@svforge/addon-kit';
import { files } from './templates';

export default defineAddon({
	id: 'svforge-mcp',
	alias: 'forge-mcp',
	shortDescription: 'SVForge server-side Model Context Protocol endpoint',
	homepage: 'https://github.com/lelabdev/svforge',
	options: defineAddonOptions().build(),
	setup: ({ unsupported, isKit }) => { if (!isKit) unsupported('SVForge MCP requires SvelteKit'); },
	run: ({ sv, cancel, cwd }) => {
		const gate = checkModuleCapabilities(cwd, 'mcp');
		if (!gate.ok) { cancel(gate.message); return; }
		for (const warning of gate.warnings) console.warn(`[svforge] ${warning}`);
		const context = planAddonContext(cwd, { moduleId: 'mcp', capability: 'server-side MCP', pattern: 'src/lib/server/mcp/' });
		if (!context.ok) { cancel(context.error); return; }
		// Use the official server SDK and Zod v4 without imposing a dependency on
		// Dashboard, Better Auth, PostgreSQL, or any UI/i18n package.
		sv.dependency('@modelcontextprotocol/server', '2.4.0');
		sv.dependency('zod', '^4.2.0');
		for (const [path, content] of Object.entries(files)) sv.file(`src${path}`, () => content);
		for (const write of context.writes) sv.file(write.path, () => write.content);
	},
	nextSteps: () => [
		'@svforge/mcp installed; the /mcp endpoint returns 404 until MCP_ENABLED=true.',
		'Configure MCP_ALLOWED_HOSTS and MCP_ALLOWED_ORIGINS with exact hostnames before enabling it.',
		'Implement the OAuth resource-server verifier in src/lib/server/mcp/auth.ts and configure resource/audience/scopes.',
		'Read src/lib/server/mcp/README.md for security, deployment, and MCP Inspector instructions.'
	]
});
