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
		expect(MODULE_DEPLOYMENT_SUPPORT.mcp.supported).toEqual(['long-lived-node']);
		expect(MODULE_DEPLOYMENT_SUPPORT.mcp.unsupported).toContain('serverless');
	});

	it('does not expose the endpoint unless enabled and fully security-configured', () => {
		const route = template('routes/mcp/+server.ts');
		expect(route).toContain('createMcpPostHandler');
		const endpoint = template('lib/server/mcp/endpoint.ts');
		expect(endpoint).toMatch(/config\.enabled !== ["']true["']/);
		expect(endpoint).toMatch(/!config\.tokenVerifier\s*\|\|\s*!config\.oauthMetadata/);
		expect(endpoint).toContain('hostHeaderValidationResponse');
		expect(endpoint).toContain('originValidationResponse');
		expect(endpoint).toContain('requireBearerAuth');
		expect(endpoint).toContain('maxRequestBodySize: 64 * 1024');
		expect(endpoint).toContain('config.rateLimitPerMinute');
		expect(endpoint).toContain('config.maxConcurrentRequests');
		expect(endpoint).toContain('config.requestTimeoutMs');
		expect(route).toContain('env.MCP_RATE_LIMIT_PER_MINUTE');
		expect(route).toContain('env.MCP_MAX_CONCURRENT_REQUESTS');
		expect(route).toContain('env.MCP_REQUEST_TIMEOUT_MS');
		expect(route).not.toContain('console.log');
	});

	it('keeps example tools opt-in and places consumer authorization in tool callbacks', () => {
		const tools = template('lib/server/mcp/tools.ts');
		expect(tools).toContain('if (!enabled) return;');
		expect(template('lib/server/mcp/index.ts')).toContain('createAppMcpServer(enableExampleTool = false)');
		expect(tools).toContain('authInfo.scopes');
		expect(template('lib/server/mcp/auth.ts')).toContain('OAuthTokenVerifier');
	});

	it('uses a fresh official server factory and stateless 2025 fallback', () => {
		expect(template('lib/server/mcp/index.ts')).toContain('new McpServer');
		const route = template('routes/mcp/+server.ts');
		expect(route).toMatch(/createAppMcpServer\(env\.MCP_ENABLE_EXAMPLE_TOOL === ["']true["']\)/);
		expect(route).toContain('createMcpPostHandler(');
		expect(route).not.toContain('sessionIdGenerator');
		expect(template('routes/.well-known/oauth-protected-resource/mcp/+server.ts')).toContain('getMcpOAuthMetadataResponse');
		expect(template('routes/.well-known/oauth-authorization-server/+server.ts')).toContain('getMcpOAuthMetadataResponse');
	});
});
