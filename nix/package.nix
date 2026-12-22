# The mail-cat package: the server, the window and the `mc` command line program.
# Built by flake.nix; also usable with callPackage.
{
  lib,
  callPackage,
  rustPlatform,
  pkg-config,
  protobuf,
  perl,
  cmake,
  wrapGAppsHook3,
  openssl,
  aws-lc,
  dbus,
  sqlite,
  zstd,
  onnxruntime,
  oniguruma,
  glib-networking,
  gtk3,
  webkitgtk_4_1,
  libsoup_3,
  librsvg,
  libayatana-appindicator,
  commit ? "",
  commitDate ? "",
}:

let
  cargo = lib.importTOML ../Cargo.toml;
  frontend = callPackage ./frontend.nix { };
in
rustPlatform.buildRustPackage {
  pname = "mail-cat";
  inherit (cargo.workspace.package) version;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../Cargo.toml
      ../Cargo.lock
      ../proto
      ../deploy
      ../packaging
      (lib.fileset.difference ../crates (
        lib.fileset.unions [
          (lib.fileset.maybeMissing ../crates/mc-ui/src-ui/node_modules)
          (lib.fileset.maybeMissing ../crates/mc-ui/src-ui/dist)
        ]
      ))
    ];
  };
  cargoLock.lockFile = ../Cargo.lock;

  nativeBuildInputs = [
    pkg-config
    protobuf
    perl
    cmake
    rustPlatform.bindgenHook
    wrapGAppsHook3
  ];
  buildInputs = [
    openssl
    # rustls through aws-lc-rs: nixpkgs links the system library (AWS_LC_SYS_USE_SYSTEM).
    aws-lc
    dbus
    sqlite
    zstd
    onnxruntime
    # tokenizers through onig_sys: nixpkgs links the system library (RUSTONIG_SYSTEM_LIBONIG).
    oniguruma
    glib-networking
    gtk3
    webkitgtk_4_1
    libsoup_3
    librsvg
    libayatana-appindicator
  ];

  # mc-ui embeds the frontend at compile time (tauri::generate_context!).
  preBuild = ''
    cp -R ${frontend} crates/mc-ui/src-ui/dist
    chmod -R u+w crates/mc-ui/src-ui/dist
  '';

  cargoBuildFlags = [
    "-p"
    "mc-server"
    "-p"
    "mc-cli"
    "-p"
    "mc-ui"
    # What `cargo tauri build` adds: serve the embedded frontend, not the Vite dev server.
    "--features"
    "tauri/custom-protocol"
  ];
  # The tests need a keychain, network, and the embedding model.
  doCheck = false;

  env = {
    # fastembed would download onnxruntime at build time; link the one from nixpkgs.
    ORT_LIB_PATH = "${lib.getLib onnxruntime}/lib";
    ORT_PREFER_DYNAMIC_LINK = "1";
    MAILCAT_COMMIT = commit;
    MAILCAT_COMMIT_DATE = commitDate;
  };

  postInstall = ''
    install -Dm644 deploy/mail-cat.desktop $out/share/applications/mail-cat.desktop
    substituteInPlace $out/share/applications/mail-cat.desktop \
      --replace-fail "Exec=mail-cat-ui" "Exec=$out/bin/mail-cat-ui"
    for size in 32x32 64x64 128x128; do
      install -Dm644 crates/mc-ui/icons/$size.png \
        $out/share/icons/hicolor/$size/apps/mail-cat.png
    done
    install -Dm644 crates/mc-ui/icons/icon.png \
      $out/share/icons/hicolor/256x256/apps/mail-cat.png
    install -Dm644 packaging/systemd/mail-cat-server.service \
      $out/lib/systemd/user/mail-cat-server.service
    substituteInPlace $out/lib/systemd/user/mail-cat-server.service \
      --replace-fail "ExecStart=/usr/bin/mail-cat-server" "ExecStart=$out/bin/mail-cat-server"
    install -Dm644 deploy/config.toml.example $out/share/doc/mail-cat/config.toml.example
  '';

  preFixup = ''
    gappsWrapperArgs+=(
      # The unit comes from Nix; the window must not rewrite it.
      --set MAILCAT_MANAGE_SERVICE 0
    )
  '';
  # Only the window needs the GTK environment.
  dontWrapGApps = true;
  postFixup = ''
    wrapGApp $out/bin/mail-cat-ui
  '';

  passthru = { inherit frontend; };

  meta = {
    description = "Local-first desktop email client: gRPC daemon, Tauri UI and CLI";
    homepage = "https://github.com/AttilioGreco/mail-cat";
    license = lib.licenses.mit;
    mainProgram = "mail-cat-ui";
    platforms = lib.platforms.linux;
  };
}
