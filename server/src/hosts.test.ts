import { describe, expect, it } from "vitest";
import {
	hostnameOf,
	isAllowedRequest,
	LOOPBACK_HOSTS,
	parseAllowedHosts,
} from "./hosts.js";

describe("hostnameOf", () => {
	it("drops the port and lowercases", () => {
		expect(hostnameOf("Notes.Example.com:8443")).toBe("notes.example.com");
		expect(hostnameOf("localhost")).toBe("localhost");
		expect(hostnameOf("[::1]:8080")).toBe("[::1]");
	});

	it("rejects anything that is not a bare host", () => {
		for (const value of [
			"",
			"  ",
			"a b",
			"a/b",
			"user@host",
			"host?x",
			"a\\b",
		]) {
			expect(hostnameOf(value)).toBeNull();
		}
	});
});

describe("parseAllowedHosts", () => {
	it("allows only loopback names when unset", () => {
		expect(parseAllowedHosts(undefined)).toEqual([...LOOPBACK_HOSTS]);
		expect(parseAllowedHosts("  ")).toEqual([...LOOPBACK_HOSTS]);
	});

	it("adds each configured hostname to the loopback names", () => {
		expect(parseAllowedHosts("Notes.example.com, 10.0.0.5 ,[fd00::1]")).toEqual(
			[...LOOPBACK_HOSTS, "notes.example.com", "10.0.0.5", "[fd00::1]"],
		);
	});

	it("refuses an entry with a scheme, a port or a path", () => {
		for (const value of [
			"https://notes.example.com",
			"notes.example.com:8080",
			"notes.example.com/app",
		]) {
			expect(() => parseAllowedHosts(value)).toThrow(/ALLOWED_HOSTS/);
		}
	});
});

describe("isAllowedRequest", () => {
	const allowed = new Set(parseAllowedHosts("notes.example.com"));

	it("accepts an allowed Host with no Origin", () => {
		expect(isAllowedRequest("localhost:8080", undefined, allowed)).toBe(true);
		expect(isAllowedRequest("notes.example.com", undefined, allowed)).toBe(
			true,
		);
	});

	it("rejects a missing, malformed or foreign Host", () => {
		expect(isAllowedRequest(undefined, undefined, allowed)).toBe(false);
		expect(isAllowedRequest("a b", undefined, allowed)).toBe(false);
		expect(isAllowedRequest("attacker.example:8080", undefined, allowed)).toBe(
			false,
		);
	});

	it("does not accept a name that merely contains an allowed one", () => {
		expect(
			isAllowedRequest(
				"notes.example.com.attacker.example",
				undefined,
				allowed,
			),
		).toBe(false);
		expect(isAllowedRequest("xlocalhost", undefined, allowed)).toBe(false);
	});

	it("checks the Origin when the request carries one", () => {
		expect(
			isAllowedRequest("localhost:8080", "http://localhost:5173", allowed),
		).toBe(true);
		expect(
			isAllowedRequest(
				"notes.example.com",
				"https://notes.example.com",
				allowed,
			),
		).toBe(true);
		expect(
			isAllowedRequest("localhost:8080", "https://attacker.example", allowed),
		).toBe(false);
		expect(isAllowedRequest("localhost:8080", "null", allowed)).toBe(false);
	});
});
