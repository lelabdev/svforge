# MCP server setup

The remote MCP endpoint is disabled until all required values are set and a verifier plus authorization-server metadata are supplied in `auth.ts`. Use the generated `.env.example` placeholders only as a checklist; never expose a real endpoint before completing OAuth verification.

## Resource-server verifier

Implement `tokenVerifier` using your existing OAuth provider. Verify token signature or introspection, revocation, expiry, issuer, audience/resource binding and scopes. Return SDK `AuthInfo` with `clientId`, `expiresAt` (Unix seconds), `resource` and verified `scopes`. Throw `OAuthError(OAuthErrorCode.InvalidToken, ...)` for invalid, expired or revoked tokens; unexpected exceptions become server errors. Never return decoded-but-unverified claims, log tokens, or forward tokens to tools. Configure `oauthMetadata` with the provider's actual RFC 8414 metadata. The addon publishes RFC 9728 metadata at `/.well-known/oauth-protected-resource/mcp` and authorization-server metadata at `/.well-known/oauth-authorization-server`.

## Per-operation authorization

Use SDK `requireScopes('billing:read')` as a tool/resource/prompt `scopeChallenge` where scope is required. In callbacks, use the SDK request context `ctx.http?.authInfo` and verify application-level role, tenant and ownership through existing server services on every invocation. Never trust a user or tenant ID supplied in tool arguments. No business-data tool is installed by default.

## Transport policy

Set `MCP_ENABLED=true` only after defining exact hostname-only values for `MCP_ALLOWED_HOSTS` and `MCP_ALLOWED_ORIGINS`, configuring the canonical resource URL `https://<allowed-host>/mcp`, verifier and OAuth metadata. The endpoint refuses wildcard/scheme/port allowlist entries, invalid resource URLs, missing OAuth metadata, empty scopes, and non-HTTPS production URLs. Host and Origin checks use the SDK validators; an absent Origin is accepted for non-browser MCP clients. `MCP_REQUIRED_SCOPES` defaults to `mcp`; whitespace-only values are rejected. The handler caps each JSON request body at 64 KiB. Configure ingress rate limits, concurrency limits and request/verifier timeouts in your deployment platform; the addon does not claim to enforce these process-wide. Set TLS at a trusted ingress and configure the adapter to preserve the external HTTPS URL. Adapter-specific streaming, timeouts and deployment behavior must be verified for your hosting target.

The `get_app_info` sample tool also requires `MCP_ENABLE_EXAMPLE_TOOL=true`; it returns only generic public text. Modern 2026-07-28 traffic is request-scoped. The SDK's default handler also supports its stateless 2025-era fallback; there is no session store or legacy GET/SSE transport. Use MCP Inspector against `https://<host>/mcp` with a token for the exact resource URL and required scope. For local testing, use `http://localhost/mcp`, localhost entries in both host/origin lists and a test-only verifier; production always requires HTTPS.
