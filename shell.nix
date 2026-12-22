# Development environment: `nix develop`, `nix-shell`, or direnv with `use flake`.
{
  pkgs ? import <nixpkgs> { },
}:

let
  # Libraries the window and the keychain need at run time.
  libs = with pkgs; [
    openssl
    dbus
    sqlite
    zstd
    onnxruntime
    oniguruma
    glib-networking
    gtk3
    webkitgtk_4_1
    libsoup_3
    librsvg
    libayatana-appindicator
  ];
in
pkgs.mkShell {
  nativeBuildInputs = with pkgs; [
    # Rust
    cargo
    rustc
    clippy
    rustfmt
    rust-analyzer
    cargo-tauri
    # build
    pkg-config
    protobuf
    perl
    cmake
    rustPlatform.bindgenHook
    just
    fish
    jq
    # frontend
    bun
    nodejs
    # flake.nix and nix/*.nix
    nixfmt
  ];

  buildInputs = libs;

  # fastembed would download onnxruntime at build time; link the one from nixpkgs.
  ORT_LIB_PATH = "${pkgs.lib.getLib pkgs.onnxruntime}/lib";
  ORT_PREFER_DYNAMIC_LINK = "1";
  GIO_MODULE_DIR = "${pkgs.glib-networking}/lib/gio/modules";
  # rust-analyzer reads the standard library sources from here
  RUST_SRC_PATH = "${pkgs.rustPlatform.rustLibSrc}";
}
