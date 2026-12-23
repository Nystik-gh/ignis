import { describe, it, expect } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { createHostAllowlist } = require("./host-allowlist.js");

describe("createHostAllowlist", () => {
  it("is null for an empty or missing list", () => {
    expect(createHostAllowlist([])).toBe(null);
    expect(createHostAllowlist(undefined)).toBe(null);
  });

  it("allows a listed name with any port and rejects other names", () => {
    const allowlist = createHostAllowlist(["notes.example.com"]);

    expect(allowlist.allows("notes.example.com")).toBe(true);
    expect(allowlist.allows("notes.example.com:8080")).toBe(true);
    expect(allowlist.allows("evil.example")).toBe(false);
    expect(allowlist.allows("evil.example:8080")).toBe(false);
  });

  it("does not match a name that only contains a listed name", () => {
    const allowlist = createHostAllowlist(["example.com"]);

    expect(allowlist.allows("notes.example.com")).toBe(false);
    expect(allowlist.allows("example.com.evil.example")).toBe(false);
    expect(allowlist.allows("evilexample.com")).toBe(false);
  });

  it("ignores case and a trailing dot", () => {
    const allowlist = createHostAllowlist(["Notes.Example.com"]);

    expect(allowlist.allows("NOTES.example.COM:8080")).toBe(true);
    expect(allowlist.allows("notes.example.com.")).toBe(true);
    expect(allowlist.allows("notes.example.com.:8080")).toBe(true);
  });

  it("ignores a port written in a list entry", () => {
    const allowlist = createHostAllowlist(["localhost:8080"]);

    expect(allowlist.allows("localhost")).toBe(true);
    expect(allowlist.allows("localhost:9000")).toBe(true);
  });

  it("matches IPv4 addresses", () => {
    const allowlist = createHostAllowlist(["192.168.1.10"]);

    expect(allowlist.allows("192.168.1.10:8080")).toBe(true);
    expect(allowlist.allows("192.168.1.11:8080")).toBe(false);
  });

  it("matches IPv6 addresses with or without brackets in the list", () => {
    expect(createHostAllowlist(["::1"]).allows("[::1]:8080")).toBe(true);
    expect(createHostAllowlist(["[::1]"]).allows("[::1]")).toBe(true);
    expect(createHostAllowlist(["[::1]:8080"]).allows("[::1]:9000")).toBe(true);
    expect(createHostAllowlist(["::1"]).allows("[::2]:8080")).toBe(false);
  });

  it("rejects a missing, empty or malformed Host header", () => {
    const allowlist = createHostAllowlist(["localhost"]);

    expect(allowlist.allows(undefined)).toBe(false);
    expect(allowlist.allows("")).toBe(false);
    expect(allowlist.allows("   ")).toBe(false);
    expect(allowlist.allows("[::1")).toBe(false);
    expect(allowlist.allows("[::1]localhost")).toBe(false);
    expect(allowlist.allows(["localhost"])).toBe(false);
  });

  it("rejects every host when no list entry is usable", () => {
    const allowlist = createHostAllowlist(["["]);

    expect(allowlist.allows("localhost")).toBe(false);
    expect(allowlist.hostnames).toEqual([]);
  });

  it("does not use an entry written as a URL", () => {
    const allowlist = createHostAllowlist([
      "https://notes.example.com",
      "http://localhost:8080",
      "nas",
    ]);

    expect(allowlist.hostnames).toEqual(["nas"]);
    expect(allowlist.allows("https")).toBe(false);
    expect(allowlist.allows("notes.example.com")).toBe(false);
    expect(allowlist.allows("localhost:8080")).toBe(false);
  });
});
