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
		// A browser sends the serialized origin and nothing else: scheme, host
		// and port. Anything that does not round-trip is not an Origin value.
		const url = new URL(origin);
		return url.origin === origin && allowed.has(url.hostname);
	} catch {
		return false;
	}
}

/** Milliseconds between two warnings about refused requests. */
export const REFUSAL_LOG_INTERVAL_MS = 60_000;

/**
 * Decides when a refused request is worth a log line. Refusals are cheap for
 * a sender to produce and happen before the rate limiter, so logging each one
 * would let any client write the log at will. One warning per interval, with
 * the number of refusals it stands for, still tells an operator that
 * ALLOWED_HOSTS is missing an entry.
 */
export class RefusalLog {
	private lastWarned = Number.NEGATIVE_INFINITY;
	private suppressed = 0;

	constructor(private readonly intervalMs = REFUSAL_LOG_INTERVAL_MS) {}

	/**
	 * Record one refusal at time `now`. Returns the number of refusals to
	 * report (this one plus those suppressed since the last warning), or
	 * `null` when this one should stay silent.
	 */
	record(now: number): number | null {
		if (now - this.lastWarned < this.intervalMs) {
			this.suppressed++;
			return null;
		}
		const count = this.suppressed + 1;
		this.suppressed = 0;
		this.lastWarned = now;
		return count;
	}
}
