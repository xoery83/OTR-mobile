/**
 * Completion entry point for the owning browser route after first-party session
 * and CSRF verification. Only the existing consent decision may authorize it.
 */
export function createMcpIssuerInteraction({
  issuer,
  resource,
  provider,
  store,
  readApproval,
  verifyBrowserIdentity,
  lockInteraction,
}) {
  if (provider.issuer !== issuer) throw new TypeError("OAuth issuer mismatch");

  return async function approve(req, res, browserContext) {
    if (req.method !== "POST") return null;
    const details = await provider.interactionDetails(req, res);
    const { uid } = details;
    const identity = await verifyBrowserIdentity(browserContext);
    if (!identity || identity.expiresAt <= Date.now()) return null;

    return store.transaction(async () => {
      // One interaction may yield only one linked provider Grant across nodes.
      if (!(await lockInteraction(uid))) return null;
      const current = await provider.interactionDetails(req, res);
      const { params, session, prompt } = current;
      if (
        current.uid !== uid ||
        current.result ||
        prompt.name !== "consent" ||
        session?.accountId !== identity.accountId ||
        !params.client_id ||
        params.resource !== resource ||
        params.code_challenge_method !== "S256" ||
        !params.code_challenge
      )
        return null;
      const approval = await readApproval(
        {
          issuer,
          resource,
          interactionId: uid,
          clientId: params.client_id,
          accountId: identity.accountId,
          scope: params.scope,
          redirectUri: params.redirect_uri,
        },
        identity,
      );
      if (
        !approval ||
        approval.scope !== params.scope ||
        Math.min(approval.expiresAt, identity.expiresAt) <= Date.now()
      )
        return null;

      const grant = new provider.Grant({
        accountId: identity.accountId,
        clientId: params.client_id,
      });
      grant.addOIDCScope(approval.scope);
      grant.addResourceScope(resource, "openid");
      const grantId = await grant.save();
      await store.grantBindings.bind({
        grantId,
        resource,
        accountId: identity.accountId,
        clientId: params.client_id,
        sessionId: approval.sessionId,
        consentEvidenceId: approval.evidenceId,
        policyHash: approval.policyHash,
        scope: approval.scope,
        authIssuer: identity.authIssuer,
        authSessionId: identity.authSessionId,
        authenticatedAt: identity.authenticatedAt,
        loginExpiresAt: identity.loginExpiresAt,
        identityExpiresAt: identity.expiresAt,
        expiresAt: Math.min(approval.expiresAt, identity.expiresAt),
      });

      // Return the redirect to the owning route only after the transaction commits.
      return provider.interactionResult(
        req,
        res,
        { consent: { grantId } },
        { mergeWithLastSubmission: true },
      );
    });
  };
}
