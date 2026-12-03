import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";

describe("dispatchInputEvent", () => {
  let dispatchInputEvent;
  let dispatched;
  let pointsQueried;

  beforeAll(async () => {
    globalThis.window = {};
    globalThis.MouseEvent = class {
      constructor(type, init) {
        this.type = type;
        Object.assign(this, init);
      }
    };
    globalThis.document = {
      body: { dispatchEvent: () => {} },
      elementFromPoint(x, y) {
        pointsQueried.push([x, y]);
        return { dispatchEvent: (e) => dispatched.push(e) };
      },
    };
    ({ dispatchInputEvent } = await import("./input-event.js"));
  });

  afterAll(() => {
    delete globalThis.window;
    delete globalThis.document;
    delete globalThis.MouseEvent;
  });

  beforeEach(() => {
    dispatched = [];
    pointsQueried = [];
  });

  it("opens the context menu on a right button release", () => {
    dispatchInputEvent(
      { type: "mouseDown", x: 120, y: 60, button: "right" },
      1,
    );
    dispatchInputEvent({ type: "mouseUp", x: 120, y: 60, button: "right" }, 1);

    expect(dispatched.map((e) => e.type)).toEqual([
      "mousedown",
      "mouseup",
      "contextmenu",
    ]);
    expect(dispatched.every((e) => e.button === 2)).toBe(true);
    expect(dispatched[0].buttons).toBe(2);
    expect(dispatched[1].buttons).toBe(0);
  });

  it("maps window coordinates to page coordinates", () => {
    dispatchInputEvent({ type: "mouseMove", x: 144, y: 72 }, 1.2);

    expect(pointsQueried[0][0]).toBeCloseTo(120);
    expect(pointsQueried[0][1]).toBeCloseTo(60);
    expect(dispatched[0].clientX).toBeCloseTo(120);
    expect(dispatched[0].clientY).toBeCloseTo(60);
  });

  it("sets modifier keys", () => {
    dispatchInputEvent(
      { type: "mouseDown", x: 1, y: 1, modifiers: ["Shift", "meta"] },
      1,
    );

    expect(dispatched[0].shiftKey).toBe(true);
    expect(dispatched[0].metaKey).toBe(true);
    expect(dispatched[0].ctrlKey).toBe(false);
  });

  it("dispatches nothing for keyboard events", () => {
    dispatchInputEvent({ type: "keyDown", keyCode: "A" }, 1);

    expect(dispatched).toEqual([]);
  });
});
