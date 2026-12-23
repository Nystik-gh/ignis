{ config, lib, pkgs, ... }:

let
  cfg = config.services.ignis-server;
  appDir = "${cfg.package}/lib/ignis";
in
{
  options.services.ignis-server = {
    enable = lib.mkEnableOption "the Ignis server";

    package = lib.mkOption {
      type = lib.types.package;
      description = "The ignis-server derivation. Its lib/ignis output is mounted as /app.";
    };

    user = lib.mkOption {
      type = lib.types.str;
      default = "ignis";
      description = "User the server runs as after the entrypoint drops privileges. Also used for PUID.";
    };

    group = lib.mkOption {
      type = lib.types.str;
      default = "ignis";
      description = "Group the server runs as. Also used for PGID.";
    };

    uid = lib.mkOption {
      type = lib.types.int;
      default = 7000;
      description = "UID of the user. Exported as PUID.";
    };

    gid = lib.mkOption {
      type = lib.types.int;
      default = 7000;
      description = "GID of the group. Exported as PGID.";
    };

    port = lib.mkOption {
      type = lib.types.port;
      default = 8080;
      description = "Port the server listens on.";
    };

    openFirewall = lib.mkOption {
      type = lib.types.bool;
      default = false;
      description = ''
        Whether to open the default ports in the firewall for the ignis server.
      '';
    };

    obsidianAssetsDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/ignis-server/obsidian-app";
      description = "Host directory bind-mounted to /app/obsidian-app";
    };

    dataDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/ignis-server/data";
      description = "Host directory bind-mounted to /app/data.";
    };

    vaultsDir = lib.mkOption {
      type = lib.types.str;
      default = "/var/lib/ignis-server/vaults";
      description = "Host directory bind-mounted to /vaults.";
    };
  };

  config = lib.mkIf cfg.enable {
    # avoid useradd/groupadd
    users.groups.${cfg.group} = {
      gid = cfg.gid;
    };

    users.users.${cfg.user} = {
      uid = cfg.uid;
      group = cfg.group;
      isSystemUser = true;
    };

    # avoid chown
    systemd.tmpfiles.rules = [
      "d ${cfg.obsidianAssetsDir} 0750 ${toString cfg.uid} ${toString cfg.gid} -"
      "d ${cfg.dataDir} 0750 ${toString cfg.uid} ${toString cfg.gid} -"
      "d ${cfg.vaultsDir} 0750 ${toString cfg.uid} ${toString cfg.gid} -"
    ];

    networking.firewall = lib.mkIf cfg.openFirewall {
      allowedTCPPorts = [ cfg.port ];
      allowedUDPPorts = [ cfg.port ];
    };

    systemd.services.ignis-server = {
      description = "Ignis server";
      wantedBy = [ "multi-user.target" ];
      after = [ "network-online.target" ];
      wants = [ "network-online.target" ];

      path = with pkgs; [
        nodejs_22
        bash
        coreutils
        findutils
        gnugrep
        gnused
        gzip
        dpkg
        curl
        getent
        obsidian-headless
      ];

      environment = {
        PORT = toString cfg.port;
        PUID = toString cfg.uid;
        PGID = toString cfg.gid;
        VAULT_ROOT = "/vaults";
        SSL_CERT_FILE = "${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt";
        OBSIDIAN_ASSETS_PATH = "/app/obsidian-app";
      };

      serviceConfig = {
        Type = "simple";
        User = cfg.user;
        Group = cfg.group;
        WorkingDirectory = "/app";
        ExecStart = "${pkgs.bash}/bin/bash /app/apps/ignis-server/scripts/entrypoint.sh";
        Restart = "on-failure";

        # technically, it's possible to configure those from environment,
        # but I'd rather stick close to the docker setup
        BindReadOnlyPaths = [ "${appDir}:/app" ];
        BindPaths = [
          "${cfg.obsidianAssetsDir}:/app/obsidian-app"
          "${cfg.dataDir}:/app/data"
          "${cfg.vaultsDir}:/vaults"
        ];

        ProtectSystem = "strict";
        ReadWritePaths = [
          "/app/obsidian-app"
          "/app/data"
          "/vaults"
        ];
        PrivateTmp = true;
        ProtectHome = true;
      };
    };
  };
}
