# home-manager module: services.mail-cat.
flake:
{
  config,
  lib,
  pkgs,
  ...
}:

let
  cfg = config.services.mail-cat;
  toml = pkgs.formats.toml { };
in
{
  options.services.mail-cat = {
    enable = lib.mkEnableOption "mail-cat, a local-first desktop email client";

    package = lib.mkOption {
      type = lib.types.package;
      default = flake.packages.${pkgs.stdenv.hostPlatform.system}.default;
      defaultText = lib.literalExpression "mail-cat.packages.\${system}.default";
      description = "The mail-cat package.";
    };

    settings = lib.mkOption {
      inherit (toml) type;
      default = { };
      example = lib.literalExpression ''
        {
          db_path = "~/.local/share/mail-cat/mail-cat.db";
          index_path = "~/.local/share/mail-cat/search-index";
        }
      '';
      description = ''
        Written to {file}`$XDG_CONFIG_HOME/mail-cat/config.toml`. Every option is in
        <https://github.com/AttilioGreco/mail-cat/blob/main/deploy/config.toml.example>.
        When empty the file is left alone, so you can still edit it by hand.

        The server rewrites this file: it moves passwords into the keychain and
        saves accounts added from the window. A file from Nix is read-only, so
        leave this empty if you add accounts from the window.
      '';
    };

    mailtoHandler = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = ''
        Open `mailto:` links in mail-cat. Takes effect only with
        {option}`xdg.mimeApps.enable`, which makes home-manager own {file}`mimeapps.list`.
      '';
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ cfg.package ];

    xdg.configFile."mail-cat/config.toml" = lib.mkIf (cfg.settings != { }) {
      source = toml.generate "mail-cat-config.toml" cfg.settings;
    };

    xdg.mimeApps.defaultApplications = lib.mkIf cfg.mailtoHandler {
      "x-scheme-handler/mailto" = [ "mail-cat.desktop" ];
    };

    systemd.user.services.mail-cat-server = {
      Unit = {
        Description = "Mail Cat - gRPC email server";
        Documentation = "https://github.com/AttilioGreco/mail-cat";
        After = [ "network-online.target" ];
        X-Restart-Triggers = lib.mkIf (cfg.settings != { }) [
          config.xdg.configFile."mail-cat/config.toml".source
        ];
      };
      Service = {
        # Relative paths in config.toml resolve against this directory.
        WorkingDirectory = "%h";
        ExecStart = lib.getExe' cfg.package "mail-cat-server";
        Restart = "on-failure";
        RestartSec = 5;
        # glibc gives every thread that allocates concurrently its own 64 MB arena.
        Environment = [ "MALLOC_ARENA_MAX=2" ];
        SyslogIdentifier = "mail-cat-server";
      };
      Install.WantedBy = [ "default.target" ];
    };
  };
}
