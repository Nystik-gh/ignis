import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  confirmSentOp,
  forgetSentOps,
  isEchoOfSentOp,
  markSentOp,
} from "./echo-guard.js";

const ECHO_SUPPRESS_MS = 1500;
const SAVED = { mtime: 1000.5, size: 10 };
const OTHER = { mtime: 2000.25, size: 12 };

function save(path, stat) {
  markSentOp(path, { replyHasStat: true });
  confirmSentOp(path, stat);
}

describe("isEchoOfSentOp", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    forgetSentOps();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("is false for a path with no sent operation", () => {
    expect(isEchoOfSentOp("a.md", SAVED)).toBe(false);
  });

  it("is true for the stat a save's reply reported", () => {
    save("a.md", SAVED);

    expect(isEchoOfSentOp("a.md", { ...SAVED })).toBe(true);
  });

  it("is false for another stat after a confirmed save", () => {
    save("a.md", SAVED);

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(false);
    expect(isEchoOfSentOp("a.md", { ...SAVED, size: 11 })).toBe(false);
  });

  it("is true for the stat of an earlier save in the same window", () => {
    save("a.md", SAVED);
    save("a.md", { mtime: 1500.5, size: 20 });

    expect(isEchoOfSentOp("a.md", SAVED)).toBe(true);
  });

  it("is true for any stat while a save has no reply", () => {
    markSentOp("a.md", { replyHasStat: true });

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(true);
  });

  it("is true for any stat after an operation whose reply has no stat", () => {
    save("a.md", SAVED);
    markSentOp("a.md");

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(true);
  });

  it("compares again once the operation without a stat is out of the window", () => {
    markSentOp("a.md");
    vi.advanceTimersByTime(ECHO_SUPPRESS_MS - 100);
    save("a.md", SAVED);
    vi.advanceTimersByTime(200);

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(false);
    expect(isEchoOfSentOp("a.md", SAVED)).toBe(true);
  });

  it("is true for an event without a stat", () => {
    save("a.md", SAVED);

    expect(isEchoOfSentOp("a.md", null)).toBe(true);
  });

  it("is false for every stat once the window has passed", () => {
    save("a.md", SAVED);
    vi.advanceTimersByTime(ECHO_SUPPRESS_MS);

    expect(isEchoOfSentOp("a.md", SAVED)).toBe(false);
  });

  it("is true for any stat after a reply for a write the server buffered", () => {
    save("a.md", SAVED);
    save("a.md", { mtime: 1700, size: 12, buffered: true });

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(true);
  });

  it("is true for any stat after a reply without a modification time", () => {
    save("a.md", SAVED);
    save("a.md", { ok: true });

    expect(isEchoOfSentOp("a.md", OTHER)).toBe(true);
  });
});
