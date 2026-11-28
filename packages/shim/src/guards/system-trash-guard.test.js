import { describe, it, expect } from "vitest";
import { installSystemTrashGuard } from "./system-trash-guard.js";

describe("installSystemTrashGuard", () => {
  it("turns the system trash flag off", () => {
    const Platform = {
      isAndroidApp: false,
      get canUseSystemTrash() {
        return !this.isAndroidApp;
      },
    };

    installSystemTrashGuard({ Platform });

    expect(Platform.canUseSystemTrash).toBe(false);
  });
});
