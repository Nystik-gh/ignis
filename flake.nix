{
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs = { self, nixpkgs, ... }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      packages = forAllSystems (pkgs: {
        default = pkgs.callPackage ./package.nix {};
      });

      overlays.default = final: _prev: {
        ignis-server = final.callPackage ./package.nix {};
      };

      nixosModules.default = { lib, pkgs, ... }: {
        imports = [ ./ignis-server.nix ];
        services.ignis-server.package =
          lib.mkDefault self.packages.${pkgs.stdenv.hostPlatform.system}.default;
      };

      nixosModules.ignis-server = self.nixosModules.default;
    };
}
