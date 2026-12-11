/**
 * The caller uses this lookup only inside the exact MCP resource route.
 * Dependency errors propagate so the ingress can distinguish unavailability.
 */
export function createMcpIssuerBearerVerifier({
  issuer,
  resource,
  provider,
  verifyActiveGrant,
  now = Date.now,
}) {
  if (provider.issuer !== issuer) throw new TypeError("OAuth issuer mismatch");

  return async function verifyMcpIssuerBearer(request, consentQuery) {
    const header = request.headers.get("authorization");
    const bearer = /^Bearer ([A-Za-z0-9_-]{16,512})$/i.exec(header ?? "")?.[1];
    if (!bearer) return null;

    const token = await provider.AccessToken.find(bearer);
    if (
      !token?.isValid ||
      token.isSenderConstrained?.() ||
      token.jkt ||
      token["x5t#S256"] ||
      token.aud !== resource ||
      token.scope !== "openid" ||
      !token.accountId ||
      !token.clientId ||
      !token.grantId ||
      token.exp * 1000 <= now()
    ) {
      return null;
    }
    const grant = await provider.Grant.find(token.grantId);
    if (
      !grant?.isValid ||
      grant.accountId !== token.accountId ||
      grant.clientId !== token.clientId ||
      grant.getResourceScope(resource) !== "openid" ||
      Object.keys(grant.resources ?? {}).length !== 1
    ) {
      return null;
    }
    const subject = {
      issuer,
      resource,
      accountId: token.accountId,
      clientId: token.clientId,
      grantId: token.grantId,
    };
    const live = await verifyActiveGrant(subject, request.signal, consentQuery);
    if (!live || live.accountId !== subject.accountId || !(live.expiresAt > now()))
      return null;

    return {
      ...subject,
      tokenId: token.jti,
      expiresAt: Math.min(token.exp * 1000, live.expiresAt),
      authority: live,
    };
  };
}
