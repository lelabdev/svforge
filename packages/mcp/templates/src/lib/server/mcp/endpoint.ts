import {
	buildOAuthProtectedResourceMetadata,
	createMcpHandler,
	getOAuthProtectedResourceMetadataUrl,
	hostHeaderValidationResponse,
	oauthMetadataResponse,
	originValidationResponse,
	requireBearerAuth,
	type OAuthMetadata,
	type OAuthTokenVerifier,
	type McpServerFactory
} from '@modelcontextprotocol/server';

export interface McpRuntimeConfig {
	enabled: string | undefined;
	allowedHosts: string | undefined;
	allowedOrigins: string | undefined;
	resourceUrl: string | undefined;
	requiredScopes: string | undefined;
	nodeEnv: string | undefined;
	tokenVerifier: OAuthTokenVerifier | undefined;
	oauthMetadata: OAuthMetadata | undefined;
}

interface ValidatedConfig {
	hosts: string[];
	origins: string[];
	resourceUrl: URL;
	requiredScopes: string[];
	tokenVerifier: OAuthTokenVerifier;
}

const hostnameOnly = (value: string): boolean => {
	if (!value || value.includes('*') || value.includes('://') || /[\s/:?#@]/.test(value)) return false;
	try {
		const parsed = new URL(`http://${value}`);
		return parsed.hostname.toLowerCase() === value.toLowerCase() && parsed.port === '' && parsed.pathname === '/';
	} catch {
		return false;
	}
};

const hostList = (value: string | undefined): string[] | undefined => {
	const items = (value ?? '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
	return items.length > 0 && items.every(hostnameOnly) ? [...new Set(items)] : undefined;
};

function resourceUrl(value: string | undefined, production: boolean): URL | undefined {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
		if (url.username || url.password || url.search || url.hash || url.pathname !== '/mcp') return undefined;
		if (url.protocol !== 'https:' && !(url.protocol === 'http:' && !production && loopback)) return undefined;
		return url;
	} catch {
		return undefined;
	}
}

function scopes(value: string | undefined): string[] {
	const result = (value === undefined ? 'mcp' : value).split(/\s+/).filter(Boolean);
	return result.length > 0 && result.every((scope) => /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(scope)) ? result : [];
}

function validatedConfig(config: McpRuntimeConfig, requestUrl?: URL): ValidatedConfig | undefined {
	if (config.enabled !== 'true' || !config.tokenVerifier || !config.oauthMetadata) return undefined;
	const hosts = hostList(config.allowedHosts);
	const origins = hostList(config.allowedOrigins);
	const resource = resourceUrl(config.resourceUrl, config.nodeEnv === 'production');
	const requiredScopes = scopes(config.requiredScopes);
	if (!hosts || !origins || !resource || requiredScopes.length === 0 || !hosts.includes(resource.hostname.toLowerCase())) return undefined;
	if (requestUrl && (requestUrl.hostname.toLowerCase() !== resource.hostname.toLowerCase() || requestUrl.pathname !== '/mcp')) return undefined;
	try {
		buildOAuthProtectedResourceMetadata({
			oauthMetadata: config.oauthMetadata,
			resourceServerUrl: resource,
			scopesSupported: requiredScopes,
			resourceName: 'SvelteKit MCP server'
		});
	} catch {
		return undefined;
	}
	return { hosts, origins, resourceUrl: resource, requiredScopes, tokenVerifier: config.tokenVerifier };
}

/**
 * Compose the SDK's HTTP handler with runtime configuration and all transport
 * and bearer gates. Exported separately so generated applications can exercise
 * the exact mounted endpoint with a test verifier and real SDK client.
 */
export function createMcpPostHandler(factory: McpServerFactory, getConfig: () => McpRuntimeConfig) {
	const handler = createMcpHandler(factory, { maxRequestBodySize: 64 * 1024 });
	return async (request: Request): Promise<Response> => {
		const config = getConfig();
		const url = new URL(request.url);
		const validated = validatedConfig(config, url);
		if (!validated) return new Response('MCP is not configured', { status: 404 });
		if (config.nodeEnv === 'production' && url.protocol !== 'https:') return new Response('HTTPS required', { status: 403 });
		const hostFailure = hostHeaderValidationResponse(request, validated.hosts);
		if (hostFailure) return hostFailure;
		const originFailure = originValidationResponse(request, validated.origins);
		if (originFailure) return originFailure;
		const auth = await requireBearerAuth({
			verifier: validated.tokenVerifier,
			expectedResource: validated.resourceUrl,
			requiredScopes: validated.requiredScopes,
			resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(validated.resourceUrl)
		})(request);
		if (auth instanceof Response) return auth;
		return handler.fetch(request, { authInfo: auth });
	};
}

/** Return either RFC 9728 resource metadata or RFC 8414 AS metadata, when validly configured. */
export function getMcpOAuthMetadataResponse(request: Request, config: McpRuntimeConfig): Response | undefined {
	if (!config.oauthMetadata) return undefined;
	const resource = resourceUrl(config.resourceUrl, config.nodeEnv === 'production');
	const requiredScopes = scopes(config.requiredScopes);
	if (!resource || requiredScopes.length === 0) return undefined;
	try {
		return oauthMetadataResponse(request, {
			oauthMetadata: config.oauthMetadata,
			resourceServerUrl: resource,
			scopesSupported: requiredScopes,
			resourceName: 'SvelteKit MCP server'
		});
	} catch {
		return undefined;
	}
}
