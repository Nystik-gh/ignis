const LOADING_TITLE = "Ignis";

export function installLoadingTitle() {
  document.title = LOADING_TITLE;

  Object.defineProperty(document, "title", {
    configurable: true,
    get: () => LOADING_TITLE,
    set: () => {},
  });

  window.__ignis.removeLoadingTitle = () => {
    delete document.title;
  };
}
