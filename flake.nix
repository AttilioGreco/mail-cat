{
  description = "mail-cat: a local-first desktop email client";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
      ];
      forAll = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
      # YYYYMMDDhhmmss -> YYYY-MM-DD, like `git log --date=short`
      d = self.lastModifiedDate or "";
      commitDate =
        if d == "" then
          ""
        else
          "${builtins.substring 0 4 d}-${builtins.substring 4 2 d}-${builtins.substring 6 2 d}";
    in
    {
      packages = forAll (pkgs: rec {
        mail-cat = pkgs.callPackage ./nix/package.nix {
          commit = self.shortRev or self.dirtyShortRev or "";
          inherit commitDate;
        };
        default = mail-cat;
      } // nixpkgs.lib.optionalAttrs (pkgs.stdenv.hostPlatform.system == "x86_64-linux") {
        # The release .deb: the only build with the OAuth client IDs baked in.
        mail-cat-bin = pkgs.callPackage ./nix/package-bin.nix { };
      });

      overlays.default = final: _: {
        mail-cat = final.callPackage ./nix/package.nix { };
      };

      nixosModules.default = import ./nix/nixos-module.nix self;
      homeModules.default = import ./nix/hm-module.nix self;
      # The name older home-manager releases look for.
      homeManagerModules = self.homeModules;

      devShells = forAll (pkgs: {
        default = import ./shell.nix { inherit pkgs; };
      });

      checks = forAll (pkgs: {
        package = self.packages.${pkgs.stdenv.hostPlatform.system}.default;
        nixos-module =
          (nixpkgs.lib.nixosSystem {
            inherit (pkgs.stdenv.hostPlatform) system;
            modules = [
              self.nixosModules.default
              {
                programs.mail-cat.enable = true;
                fileSystems."/" = {
                  device = "none";
                  fsType = "tmpfs";
                };
                boot.loader.grub.enable = false;
                system.stateVersion = "26.11";
              }
            ];
          }).config.system.build.etc;
      });

      formatter = forAll (pkgs: pkgs.nixfmt);
    };
}
