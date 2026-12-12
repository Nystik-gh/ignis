{
  lib,
  buildNpmPackage,
  importNpmLock,
  nodejs_22,
  cacert,
  makeWrapper,
  bash,
  coreutils,
  curl,
}:

let
  nodejs = nodejs_22;
  version = (lib.importJSON ./package.json).version;
  src = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./package.json
      ./package-lock.json
      ./build.js
      ./packages
      ./apps/ignis-server
      ./images
    ];
  };
in
buildNpmPackage {
  pname = "ignis-server";
  inherit src version nodejs;

  npmDeps = importNpmLock { npmRoot = ./.; };
  npmConfigHook = importNpmLock.npmConfigHook;

  npmFlags = [ "--ignore-scripts" ];
  npmInstallFlags = [ "--ignore-scripts" ];

  # we won't run as root, so no need to drop privs
  postPatch = ''
    sed -i 's/gosu "$RUN_USER" //' apps/ignis-server/scripts/entrypoint.sh
    sed -i "3i $(grep -o "IGNIS_OBSIDIAN_PIN=.*" apps/ignis-server/Dockerfile)" apps/ignis-server/scripts/entrypoint.sh
  '';

  installPhase = ''
    runHook preInstall

    npm prune --omit=dev --ignore-scripts

    app=$out/lib/ignis
    mkdir -p $app

    cp package.json package-lock.json $app/
    for p in services shim ui bridge server-core; do
      mkdir -p $app/packages/$p
      cp packages/$p/package.json $app/packages/$p/
    done
    mkdir -p $app/apps/ignis-server
    cp apps/ignis-server/package.json $app/apps/ignis-server/

    cp -r node_modules $app/

    cp -r apps/ignis-server/server $app/apps/ignis-server/
    cp -r apps/ignis-server/scripts $app/apps/ignis-server/
    cp -r images $app/
    mkdir -p $app/packages/server-core
    cp -r packages/server-core/src $app/packages/server-core/

    mkdir -p $app/packages/shim/dist $app/packages/ui/dist
    cp packages/shim/dist/shim-loader.js $app/packages/shim/dist/
    cp packages/ui/dist/ignis-ui.js $app/packages/ui/dist/
    cp apps/ignis-server/server/build-info.json $app/apps/ignis-server/server/
    mkdir -p $app/apps/ignis-server/server/plugins/headless-sync/obsidian/dist
    cp -r apps/ignis-server/server/plugins/headless-sync/obsidian/dist/. \
      $app/apps/ignis-server/server/plugins/headless-sync/obsidian/dist/

    runHook postInstall
  '';

  meta = {
    description = "Ignis server (Obsidian headless sync), built from the Dockerfile's multi-stage recipe";
    mainProgram = "ignis-server";
    platforms = lib.platforms.linux;
    license = lib.licenses.agpl3Only; 
    # TODO: [INVESTIGATE] seems to ignore allowUnfreePredicate for some reason
    /*lib.licenses.AND (with lib.licenses; [
      agpl3Only # ignis itself
      unfree    # obsidian
    ]);*/
  };
}
