# NixOS module: programs.mail-cat. Settings and accounts are per user, in
# ~/.config/mail-cat/config.toml or through the home-manager module.
flake:
{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.programs.mail-cat;
in
{
  options.programs.mail-cat = {
    enable = lib.mkEnableOption "mail-cat, a local-first desktop email client";

    package = lib.mkOption {
      type = lib.types.package;
      default = flake.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "mail-cat.packages.\${system}.default";
      description = "The mail-cat package.";
    };

    startAtLogin = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Start the server, mail-cat-server, when any user logs in.";
    };
  };

  config = lib.mkIf cfg.enable {
    environment.systemPackages = [ cfg.package ];
    systemd.packages = [ cfg.package ];
    systemd.user.services.mail-cat-server.wantedBy = lib.mkIf cfg.startAtLogin [ "default.target" ];
    # Passwords and OAuth tokens go to the Secret Service (keyring crate).
    services.gnome.gnome-keyring.enable = lib.mkDefault true;
  };
}
