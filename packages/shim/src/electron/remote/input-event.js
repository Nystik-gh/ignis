const MOUSE_EVENT_TYPES = {
  mouseDown: "mousedown",
  mouseUp: "mouseup",
  mouseMove: "mousemove",
  contextMenu: "contextmenu",
};

const BUTTONS = {
  left: { button: 0, buttons: 1 },
  middle: { button: 1, buttons: 4 },
  right: { button: 2, buttons: 2 },
};

function hasModifier(modifiers, ...names) {
  return names.some((name) => modifiers.includes(name));
}

function dispatchMouseEvent(type, event, x, y, target) {
  const modifiers = (event.modifiers || []).map((m) => m.toLowerCase());
  const { button, buttons } = BUTTONS[event.button] || BUTTONS.left;

  target.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      view: window,
      detail: event.clickCount || 1,
      clientX: x,
      clientY: y,
      button,
      buttons: type === "mousedown" ? buttons : 0,
      shiftKey: hasModifier(modifiers, "shift"),
      ctrlKey: hasModifier(modifiers, "control", "ctrl"),
      altKey: hasModifier(modifiers, "alt"),
      metaKey: hasModifier(modifiers, "meta", "cmd", "command"),
    }),
  );
}

export function dispatchInputEvent(event, webContentsZoomFactor) {
  const type = MOUSE_EVENT_TYPES[event.type];

  if (!type) {
    console.log("[shim:webContents] sendInputEvent (unsupported):", event.type);
    return;
  }

  const x = event.x / webContentsZoomFactor;
  const y = event.y / webContentsZoomFactor;
  const target = document.elementFromPoint(x, y) || document.body;

  dispatchMouseEvent(type, event, x, y, target);

  const opensContextMenu = type === "mouseup" && event.button === "right";

  if (opensContextMenu) {
    dispatchMouseEvent("contextmenu", event, x, y, target);
  }
}
