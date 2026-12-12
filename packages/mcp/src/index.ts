import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineAddon, defineAddonOptions } from 'sv';
import { frameworkCompatibilityFromDependencyVersion, checkModuleCapabilities, mergeEnvExample, mergeSvelteKitEnvVars, planAddonContext } from '@svforge/addon-kit';
import { files } from './templates';

const ENV_EXAMPLE = {
	MCP_ENABLED: { description: 'Enable the MCP endpoint only after configuring OAuth and ingress policy (defaults to false)', placeholder: '' },
	MCP_ALLOWED_HOSTS: { description: 'Comma-separated allowed hostnames for the MCP endpoint', placeholder: 'your_mcp_hostname' },
	MCP_ALLOWED_ORIGINS: { description: 'Comma-separated allowed origin hostnames for browser clients', placeholder: 'your_mcp_hostname' },
	MCP_RESOURCE_URL: { description: 'Canonical HTTPS resource URL (must be https://<allowed-host>/mcp in production)', placeholder: 'https://your_mcp_hostname/mcp' },
	MCP_REQUIRED_SCOPES: { description: 'Space-separated scopes required for all MCP requests (defaults to mcp)', placeholder: '<space-separated-scopes>' },
	MCP_RATE_LIMIT_PER_MINUTE: { description: 'Per-client requests allowed per rolling minute per server process (default 60; set ingress-wide limits for multiple replicas)', placeholder: '' },
	MCP_MAX_CONCURRENT_REQUESTS: { description: 'Maximum MCP requests being verified/dispatched per server process (default 16)', placeholder: '' },
	MCP_REQUEST_TIMEOUT_MS: { description: 'Timeout for MCP token verification and handler response production (default 30000 ms)', placeholder: '' },
	MCP_ENABLE_EXAMPLE_TOOL: { description: 'Explicitly enable the harmless public example tool', placeholder: '' }
};
const ENV_DECLARATIONS = Object.fromEntries(Object.entries(ENV_EXAMPLE).map(([name, entry]) => [name, entry.description]));
const OWNED_FILES = Object.keys(files).map((path) => `src${path}`);

export default defineAddon({
	id: 'svforge-mcp',
	alias: 'forge-mcp',
	shortDescription: 'SVForge server-side Model Context Protocol endpoint',
	homepage: 'https://github.com/lelabdev/svforge',
	options: defineAddonOptions().build(),
	setup: ({ unsupported, isKit, dependencyVersion }) => {
		if (!isKit) unsupported('SVForge MCP requires SvelteKit');
		const issue = frameworkCompatibilityFromDependencyVersion(dependencyVersion);
		if (issue) unsupported(issue);
	},
	run: ({ sv, cancel, cwd }) => {
		const gate = checkModuleCapabilities(cwd, 'mcp');
		if (!gate.ok) { cancel(gate.message); return; }
		for (const warning of gate.warnings) console.warn(`[svforge] ${warning}`);
		const context = planAddonContext(cwd, { moduleId: 'mcp', capability: 'server-side MCP', pattern: 'src/lib/server/mcp/' });
		if (!context.ok) { cancel(context.error); return; }

		const manifestPath = join(cwd, '.svforge.json');
		let installed = false;
		if (existsSync(manifestPath)) {
			try {
				const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { modules?: unknown };
				installed = Array.isArray(manifest.modules) && manifest.modules.includes('mcp');
			} catch {
				// planAddonContext will provide the canonical malformed-manifest error.
			}
		}
		const existingFiles = OWNED_FILES.filter((path) => existsSync(join(cwd, path)));
		const missingFiles = OWNED_FILES.filter((path) => !existsSync(join(cwd, path)));
		if (installed && missingFiles.length === 0) return;
		if (installed || existingFiles.length > 0) {
			const details = [existingFiles.length > 0 ? `existing: ${existingFiles.join(', ')}` : '', installed ? `missing from recorded installation: ${missingFiles.join(', ')}` : '']
				.filter(Boolean).join('; ');
			cancel(`Cannot install @svforge/mcp because its installation is partial or one of its owned files already exists (${details}). No files were written. Restore the complete addon or move/rename the conflicting files, then retry.`);
			return;
		}

		let envContent: string;
		let envExampleContent: string;
		try {
			envContent = mergeSvelteKitEnvVars(
				existsSync(join(cwd, 'src/env.ts')) ? readFileSync(join(cwd, 'src/env.ts'), 'utf8') : undefined,
				ENV_DECLARATIONS
			);
			envExampleContent = mergeEnvExample(
				existsSync(join(cwd, '.env.example')) ? readFileSync(join(cwd, '.env.example'), 'utf8') : undefined,
				'mcp', ENV_EXAMPLE
			);
		} catch (error) {
			cancel(error instanceof Error ? error.message : String(error));
			return;
		}

		// Use the official server SDK and Zod v4 without imposing a dependency on
		// Dashboard, Better Auth, PostgreSQL, or any UI/i18n package.
		sv.dependency('@modelcontextprotocol/server', '2.4.0');
		sv.dependency('zod', '^4.2.0');
		for (const [path, content] of Object.entries(files)) sv.file(`src${path}`, () => content);
		sv.file('src/env.ts', () => envContent);
		sv.file('.env.example', () => envExampleContent);
		for (const write of context.writes) sv.file(write.path, () => write.content);
	},
	nextSteps: () => [
		'@svforge/mcp installed; the /mcp endpoint returns 404 until OAuth, metadata and ingress policy are configured.',
		'Configure MCP_ALLOWED_HOSTS and MCP_ALLOWED_ORIGINS with exact hostnames before enabling it.',
		'Implement the OAuth resource-server verifier in src/lib/server/mcp/auth.ts and configure resource/audience/scopes.',
		'Read src/lib/server/mcp/README.md for security, deployment, and MCP Inspector instructions.'
	]
});
