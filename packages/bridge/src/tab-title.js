import { vaultService } from "@ignis/services";
import * as serverSettings from "./settings/server-settings.js";

const DEFAULT_FORMAT = "note-vault";

const FORMATS = {
  "note-vault": (note, vault) => (note ? `${note} - ${vault}` : vault),
  vault: (note, vault) => vault,
  note: (note, vault) => note || vault,
};

function savedFormat() {
  const saved = serverSettings.get()?.tabTitle;

  return Object.hasOwn(FORMATS, saved) ? saved : DEFAULT_FORMAT;
}

function tabTitle(note) {
  return FORMATS[savedFormat()](note, vaultService.getCurrentVaultId());
}

function installTabTitle(app) {
  app.getAppTitle = tabTitle;
  window.__ignis.removeLoadingTitle();
  app.workspace.updateTitle();

  const stopFollowingSettings = serverSettings.onChange(() =>
    app.workspace.updateTitle(),
  );

  return () => {
    stopFollowingSettings();
    delete app.getAppTitle;
    app.workspace.updateTitle();
  };
}

export { installTabTitle, savedFormat };
