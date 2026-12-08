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
	type McpServerFactory,
} from '@modelcontextprotocol/server';

export interface McpRuntimeConfig {
	enabled: string | undefined;
	allowedHosts: string | undefined;
	allowedOrigins: string | undefined;
	resourceUrl: string | undefined;
	requiredScopes: string | undefined;
	rateLimitPerMinute: string | undefined;
	maxConcurrentRequests: string | undefined;
	requestTimeoutMs: string | undefined;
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
	rateLimitPerMinute: number;
	maxConcurrentRequests: number;
	requestTimeoutMs: number;
}

const hostnameOnly = (value: string): boolean => {
	if (
		!value ||
		value.includes('*') ||
		value.includes('://') ||
		/[\s/:?#@]/.test(value)
	)
		return false;
	try {
		const parsed = new URL(`http://${value}`);
		return (
			parsed.hostname.toLowerCase() === value.toLowerCase() &&
			parsed.port === '' &&
			parsed.pathname === '/'
		);
	} catch {
		return false;
	}
};

const hostList = (value: string | undefined): string[] | undefined => {
	const items = (value ?? '')
		.split(',')
		.map((item) => item.trim().toLowerCase())
		.filter(Boolean);
	return items.length > 0 && items.every(hostnameOnly)
		? [...new Set(items)]
		: undefined;
};

function resourceUrl(
	value: string | undefined,
	production: boolean,
): URL | undefined {
	if (!value) return undefined;
	try {
		const url = new URL(value);
		const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(
			url.hostname.toLowerCase(),
		);
		if (
			url.username ||
			url.password ||
			url.search ||
			url.hash ||
			url.pathname !== '/mcp'
		)
			return undefined;
		if (
			url.protocol !== 'https:' &&
			!(url.protocol === 'http:' && !production && loopback)
		)
			return undefined;
		return url;
	} catch {
		return undefined;
	}
}

function scopes(value: string | undefined): string[] {
	const result = (value === undefined ? 'mcp' : value)
		.split(/\s+/)
		.filter(Boolean);
	return result.length > 0 &&
		result.every((scope) => /^[\x21\x23-\x5B\x5D-\x7E]+$/.test(scope))
		? result
		: [];
}

function boundedInteger(
	value: string | undefined,
	fallback: number,
	min: number,
	max: number,
): number | undefined {
	if (value === undefined || value === '') return fallback;
	if (!/^\d+$/.test(value)) return undefined;
	const parsed = Number(value);
	return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max
		? parsed
		: undefined;
}

function validatedConfig(
	config: McpRuntimeConfig,
	requestUrl?: URL,
): ValidatedConfig | undefined {
	if (
		config.enabled !== 'true' ||
		!config.tokenVerifier ||
		!config.oauthMetadata
	)
		return undefined;
	const hosts = hostList(config.allowedHosts);
	const origins = hostList(config.allowedOrigins);
	const resource = resourceUrl(
		config.resourceUrl,
		config.nodeEnv === 'production',
	);
	const requiredScopes = scopes(config.requiredScopes);
	const rateLimitPerMinute = boundedInteger(
		config.rateLimitPerMinute,
		60,
		1,
		6000,
	);
	const maxConcurrentRequests = boundedInteger(
		config.maxConcurrentRequests,
		16,
		1,
		1000,
	);
	const requestTimeoutMs = boundedInteger(
		config.requestTimeoutMs,
		30_000,
		100,
		120_000,
	);
	if (
		!hosts ||
		!origins ||
		!resource ||
		requiredScopes.length === 0 ||
		!hosts.includes(resource.hostname.toLowerCase()) ||
		rateLimitPerMinute === undefined ||
		maxConcurrentRequests === undefined ||
		requestTimeoutMs === undefined
	)
		return undefined;
	if (
		requestUrl &&
		(requestUrl.hostname.toLowerCase() !== resource.hostname.toLowerCase() ||
			requestUrl.pathname !== '/mcp')
	)
		return undefined;
	try {
		buildOAuthProtectedResourceMetadata({
			oauthMetadata: config.oauthMetadata,
			resourceServerUrl: resource,
			scopesSupported: requiredScopes,
			resourceName: 'SvelteKit MCP server',
		});
	} catch {
		return undefined;
	}
	return {
		hosts,
		origins,
		resourceUrl: resource,
		requiredScopes,
		tokenVerifier: config.tokenVerifier,
		rateLimitPerMinute,
		maxConcurrentRequests,
		requestTimeoutMs,
	};
}

/**
 * Compose the SDK HTTP handler with authorization and process-local request
 * limits. Rate/concurrency limits apply per server process; use an ingress
 * policy as well when the app has multiple instances.
 */
export function createMcpPostHandler(
	factory: McpServerFactory,
	getConfig: () => McpRuntimeConfig,
) {
	const handler = createMcpHandler(factory, { maxRequestBodySize: 64 * 1024 });
	const requestsByClient = new Map<string, number[]>();
	let activeRequests = 0;
	return async (request: Request): Promise<Response> => {
		const config = getConfig();
		const url = new URL(request.url);
		const validated = validatedConfig(config, url);
		if (!validated)
			return new Response('MCP is not configured', { status: 404 });
		if (config.nodeEnv === 'production' && url.protocol !== 'https:')
			return new Response('HTTPS required', { status: 403 });
		const hostFailure = hostHeaderValidationResponse(request, validated.hosts);
		if (hostFailure) return hostFailure;
		const originFailure = originValidationResponse(request, validated.origins);
		if (originFailure) return originFailure;
		if (activeRequests >= validated.maxConcurrentRequests) {
			return new Response('MCP concurrency limit exceeded', {
				status: 503,
				headers: { 'retry-after': '1' },
			});
		}

		activeRequests += 1;
		const controller = new AbortController();
		let timedOut = false;
		let timeout: ReturnType<typeof setTimeout>;
		const timeoutResponse = new Promise<Response>((resolve) => {
			timeout = setTimeout(() => {
				timedOut = true;
				controller.abort();
				resolve(new Response('MCP request timed out', { status: 504 }));
			}, validated.requestTimeoutMs);
		});
		let operationPromise: Promise<Response> | undefined;
		let concurrencyTransferredToStream = false;
		try {
			const timedRequest = new Request(request, {
				signal: AbortSignal.any([request.signal, controller.signal]),
			});
			const operation = async (): Promise<Response> => {
				const auth = await requireBearerAuth({
					verifier: validated.tokenVerifier,
					expectedResource: validated.resourceUrl,
					requiredScopes: validated.requiredScopes,
					resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(
						validated.resourceUrl,
					),
				})(timedRequest);
				if (auth instanceof Response) return auth;
				if (timedOut)
					return new Response('MCP request timed out', { status: 504 });

				const now = Date.now();
				const hadClient = requestsByClient.has(auth.clientId);
				if (!hadClient && requestsByClient.size >= 10_000) {
					const oldestClient = requestsByClient.keys().next().value as
						string | undefined;
					if (oldestClient) requestsByClient.delete(oldestClient);
				}
				const recent = (requestsByClient.get(auth.clientId) ?? []).filter(
					(timestamp) => now - timestamp < 60_000,
				);
				if (recent.length >= validated.rateLimitPerMinute) {
					requestsByClient.delete(auth.clientId);
					requestsByClient.set(auth.clientId, recent);
					return new Response('MCP client rate limit exceeded', {
						status: 429,
						headers: { 'retry-after': '60' },
					});
				}
				recent.push(now);
				requestsByClient.delete(auth.clientId);
				requestsByClient.set(auth.clientId, recent);
				return handler.fetch(timedRequest, { authInfo: auth });
			};
			operationPromise = operation();
			const response = await Promise.race([operationPromise, timeoutResponse]);
			if (!timedOut && response.body) {
				const trackedResponse = trackResponseConcurrency(response, () => {
					activeRequests -= 1;
				});
				concurrencyTransferredToStream = true;
				return trackedResponse;
			}
			return response;
		} finally {
			clearTimeout(timeout!);
			if (!concurrencyTransferredToStream && timedOut && operationPromise) {
				void operationPromise
					.finally(() => {
						activeRequests -= 1;
					})
					.catch(() => {});
			} else if (!concurrencyTransferredToStream) {
				activeRequests -= 1;
			}
		}
	};
}

/** Keep the concurrency slot until a streaming response is fully delivered or cancelled. */
function trackResponseConcurrency(response: Response, release: () => void): Response {
	const reader = response.body!.getReader();
	let released = false;
	const releaseOnce = () => {
		if (released) return;
		released = true;
		release();
	};
	const body = new ReadableStream<Uint8Array>({
		async pull(controller) {
			try {
				const { done, value } = await reader.read();
				if (done) {
					try {
						controller.close();
					} finally {
						releaseOnce();
					}
				} else {
					controller.enqueue(value);
				}
			} catch (error) {
				try {
					controller.error(error);
				} finally {
					releaseOnce();
				}
			}
		},
		async cancel(reason) {
			try {
				await reader.cancel(reason);
			} finally {
				releaseOnce();
			}
		}
	});
	return new Response(body, response);
}

/** Return either RFC 9728 resource metadata or RFC 8414 AS metadata, when validly configured. */
export function getMcpOAuthMetadataResponse(
	request: Request,
	config: McpRuntimeConfig,
): Response | undefined {
	if (!config.oauthMetadata) return undefined;
	const resource = resourceUrl(
		config.resourceUrl,
		config.nodeEnv === 'production',
	);
	const requiredScopes = scopes(config.requiredScopes);
	if (!resource || requiredScopes.length === 0) return undefined;
	try {
		return oauthMetadataResponse(request, {
			oauthMetadata: config.oauthMetadata,
			resourceServerUrl: resource,
			scopesSupported: requiredScopes,
			resourceName: 'SvelteKit MCP server',
		});
	} catch {
		return undefined;
	}
}
