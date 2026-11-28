export function installSystemTrashGuard(obsidian) {
  Object.defineProperty(obsidian.Platform, "canUseSystemTrash", {
    get: () => false,
    configurable: true,
  });
}
