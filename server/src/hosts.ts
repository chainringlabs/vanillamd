/**
 * Allowlist of the hostnames this server answers to.
 *
 * The app has no authentication of its own, so "which origin is talking" is
 * the only thing separating the user's own tab from any other page in the same
 * browser. A page on another site can point its own hostname at this server's
 * address (DNS rebinding); the browser then treats its requests as same-origin
 * and the CORS preflight that guards the API never happens. Such a request
 * still carries the page's hostname in `Host`, so refusing every name that is
 * not ours closes it.
 */

/** Names that always reach the server: the healthcheck and local use need them. */
export const LOOPBACK_HOSTS: readonly string[] = [
	"localhost",
	"127.0.0.1",
	"[::1]",
];

/** Characters that never appear in a bare `host` or `host:port`. */
const NOT_A_HOST = /[\s/@?#\\]/;

/** A bracketed IPv6 literal, the only allowlist entry that may hold a colon. */
const IPV6_LITERAL = /^\[[0-9a-f:.]+\]$/i;

/**
 * The lowercased hostname of a `Host` header value (`name` or `name:port`),
 * or `null` when the value is not one.
 */
export function hostnameOf(value: string): string | null {
	const trimmed = value.trim();
	if (trimmed === "" || NOT_A_HOST.test(trimmed)) return null;
	try {
		const { hostname } = new URL(`http://${trimmed}`);
		return hostname === "" ? null : hostname;
	} catch {
		return null;
	}
}

/**
 * Parse ALLOWED_HOSTS into the full allowlist: the loopback names plus each
 * comma-separated hostname. Unset or empty means loopback only, so a
 * deployment that forgets to configure it fails closed.
 *
 * An entry is a bare hostname. A scheme, a port or a path is refused at
 * startup rather than silently never matching.
 */
export function parseAllowedHosts(raw: string | undefined): string[] {
	const allowed = new Set<string>(LOOPBACK_HOSTS);
	for (const entry of (raw ?? "").split(",")) {
		const value = entry.trim();
		if (value === "") continue;
		const hasPort = value.includes(":") && !IPV6_LITERAL.test(value);
		const hostname = hasPort ? null : hostnameOf(value);
		if (hostname === null) {
			throw new Error(
				`Invalid value for ALLOWED_HOSTS: ${value} (use bare hostnames, without scheme, port or path)`,
			);
		}
		allowed.add(hostname);
	}
	return [...allowed];
}

/**
 * True when a request may be served: its `Host` names an allowed host and, if
 * it carries an `Origin`, that origin's host is allowed too. A missing or
 * malformed `Host`, and an `Origin` that is not a URL (`null` included), fail.
 */
export function isAllowedRequest(
	host: string | undefined,
	origin: string | undefined,
	allowed: ReadonlySet<string>,
): boolean {
	const hostname = host === undefined ? null : hostnameOf(host);
	if (hostname === null || !allowed.has(hostname)) return false;
	if (origin === undefined) return true;
	try {
		return allowed.has(new URL(origin).hostname);
	} catch {
		return false;
	}
}
