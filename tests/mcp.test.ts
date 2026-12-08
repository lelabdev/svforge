import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MODULE_CONTRACTS } from '../packages/addon-kit/src/capabilities';
import { MODULES } from '../packages/svforge/src/module-composition';
import { MODULE_DEPLOYMENT_SUPPORT } from '../packages/addon-kit/src/capabilities';

const ROOT = process.cwd();
const template = (path: string) => readFileSync(join(ROOT, 'packages/mcp/templates/src', path), 'utf8');

describe('@svforge/mcp addon contract', () => {
	it('is an optional base-compatible module without auth or UI prerequisites', () => {
		expect(MODULE_CONTRACTS.mcp).toEqual({ template: 'base', requires: [], provides: [], optional: [], optionalModules: [] });
		expect(MODULES.mcp.files).toContain('src/routes/mcp/');
		expect(MODULE_DEPLOYMENT_SUPPORT.mcp.supported).toEqual(['long-lived-node', 'serverless']);
	});

	it('does not expose the endpoint unless enabled and fully security-configured', () => {
		const route = template('routes/mcp/+server.ts');
		expect(route).toContain("env.MCP_ENABLED !== 'true'");
		expect(route).toContain('!tokenVerifier');
		expect(route).toContain('hosts.length === 0 || origins.length === 0 || !resource');
		expect(route).toContain('hostHeaderValidationResponse');
		expect(route).toContain('originValidationResponse');
		expect(route).toContain('requireBearerAuth');
		expect(route).toContain('maxRequestBodySize: 64 * 1024');
		expect(route).not.toContain('console.log');
	});

	it('keeps example tools opt-in and places consumer authorization in tool callbacks', () => {
		const tools = template('lib/server/mcp/tools.ts');
		expect(tools).toContain("process.env.MCP_ENABLE_EXAMPLE_TOOL !== 'true'");
		expect(tools).toContain('authInfo.scopes');
		expect(template('lib/server/mcp/auth.ts')).toContain('OAuthTokenVerifier');
	});

	it('uses a fresh official server factory and stateless 2025 fallback', () => {
		expect(template('lib/server/mcp/index.ts')).toContain('new McpServer');
		const route = template('routes/mcp/+server.ts');
		expect(route).toContain('createMcpHandler(createAppMcpServer');
		expect(route).not.toContain('sessionIdGenerator');
	});
});
