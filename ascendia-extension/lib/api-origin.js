/* global __ALETHEIA_DEV_API_ORIGIN__ */
/**
 * The one place that says which server this extension may talk to.
 *
 * The store build talks only to production. A development build
 * (`node build.mjs --dev-api-origin=<https origin>`, written to `dist-dev/`)
 * adds exactly one more address, so a preview deployment can be tested before
 * a release. The address is fixed at build time; nothing a page or a stored
 * setting says can add another.
 */
export const PRODUCTION_API_URL = "https://www.aletheia.live";
const PRODUCTION_HOSTS = ["aletheia.live", "www.aletheia.live"];

/** A bare https origin that is not production, or null. */
export function parseDevApiOrigin(value) {
  try {
    const url = new URL(String(value ?? "").trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash ||
      (url.pathname !== "/" && url.pathname !== "") ||
      PRODUCTION_HOSTS.includes(url.hostname)
    )
      return null;
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveApiOrigin(devOrigin) {
  const origin = parseDevApiOrigin(devOrigin);
  return {
    defaultApiUrl: origin ?? PRODUCTION_API_URL,
    allowedHosts: origin
      ? [...PRODUCTION_HOSTS, new URL(origin).hostname]
      : [...PRODUCTION_HOSTS],
  };
}

const resolved = resolveApiOrigin(
  typeof __ALETHEIA_DEV_API_ORIGIN__ === "string"
    ? __ALETHEIA_DEV_API_ORIGIN__
    : "",
);

export const DEFAULT_API_URL = resolved.defaultApiUrl;
export const ALLOWED_API_HOSTS = resolved.allowedHosts;

export function isAllowedApiUrl(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return false;
  try {
    const url = new URL(normalized);
    return (
      url.protocol === "https:" && ALLOWED_API_HOSTS.includes(url.hostname)
    );
  } catch {
    return false;
  }
}
