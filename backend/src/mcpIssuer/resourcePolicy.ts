type ResourceRequest = {
  grant_type?: unknown;
  resource?: unknown;
};

type OriginalAuthorization = {
  resource?: unknown;
  resources?: Readonly<Record<string, string | undefined>>;
};

export function isExactMcpResource(value: unknown, resource: string): boolean {
  return (
    value === resource ||
    (Array.isArray(value) && value.length === 1 && value[0] === resource)
  );
}

export function permitsMcpTokenResource(
  request: ResourceRequest,
  original: OriginalAuthorization,
  resource: string,
): boolean {
  if (
    request.grant_type !== "authorization_code" &&
    request.grant_type !== "refresh_token"
  ) {
    return false;
  }
  if (
    !isExactMcpResource(original.resource, resource) ||
    !original.resources ||
    Object.keys(original.resources).length !== 1 ||
    !Object.hasOwn(original.resources, resource) ||
    original.resources[resource] !== "openid"
  ) {
    return false;
  }

  if (request.resource === undefined) {
    return request.grant_type === "refresh_token";
  }
  return request.resource === resource;
}
