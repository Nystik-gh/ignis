---
title: Deploy on NixOS
description: Set up an Ignis server on NixOS.
---

When used as a NixOS module, Ignis runs as a systemd unit.

## Basic setup

The basic setup looks as follows:

```nix
{
  inputs.ignis.url = "github:nystik-gh/ignis";

  outputs = { self, nixpkgs, ignis, ... }: {
    nixosConfigurations.myhost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        ignis.nixosModules.default
        {
          services.ignis-server = {
            enable = true;
            port = 8080;
            openFirewall = true;
            obsidianAssetsDir = "/var/lib/ignis-server/obsidian-app";
            dataDir = "/var/lib/ignis-server/data";
            vaultsDir = "/var/lib/ignis-server/vaults";
            user = "ignis";
            group = "ignis";
            uid = 7000;
            gid = 7000;
          };
        }
      ];
    };
  };
}
```

By default, the unit runs in a chroot jail with the ignis' store path mounted as `/app`. 
Only the following 3 paths are writable:

- vaultsDir (bind-mounted to `/vaults`) holds your vaults, one sub-folder per vault.
- dataDir (bind-mounted to `/app/data`) holds Ignis state, such as server plugin settings and sync configuration.
- obsidianAssetsDir (bind-mounted to `/app/obsidian-app`) caches the downloaded Obsidian.
