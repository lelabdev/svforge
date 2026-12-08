import type { OAuthMetadata, OAuthTokenVerifier } from '@modelcontextprotocol/server';

/**
 * Connect this resource server to your OAuth provider. Return verified token
 * claims (including exp, issuer, scopes and resource/audience) as AuthInfo.
 * Do not trust a decoded-but-unverified JWT or forward the token to tools.
 * Leaving this unset keeps the remote endpoint disabled.
 */
export const tokenVerifier: OAuthTokenVerifier | undefined = undefined;

/** OAuth authorization-server discovery document, supplied by your provider. */
export const oauthMetadata: OAuthMetadata | undefined = undefined;
