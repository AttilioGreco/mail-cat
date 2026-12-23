# mail-cat from the .deb that the release workflow builds and publishes.
# Use this instead of package.nix when the build needs what only CI has: the
# shared OAuth client IDs (MAILCAT_GOOGLE_*, MAILCAT_MICROSOFT_*) are baked into
# mail-cat-server at compile time, so a local source build cannot sign in to
# Gmail or Outlook.
# To bump: change `version` and `hash` (nix store prefetch-file <url>).
{
  lib,
  stdenv,
  fetchurl,
  dpkg,
  autoPatchelfHook,
  wrapGAppsHook3,
  openssl,
  dbus,
  glib,
  glib-networking,
  gtk3,
  cairo,
  gdk-pixbuf,
  webkitgtk_4_1,
  libsoup_3,
  libayatana-appindicator,
}:

stdenv.mkDerivation rec {
  pname = "mail-cat-bin";
  version = "0.2.0-rc.2";

  src = fetchurl {
    url = "https://github.com/AttilioGreco/mail-cat/releases/download/v${version}/mail-cat_${version}_amd64.deb";
    hash = "sha256-vpTzWQhj49O6P6fFH2CELB2uW8U5Qm/42VuCe9tC8rM=";
  };

  nativeBuildInputs = [
    dpkg
    autoPatchelfHook
    wrapGAppsHook3
  ];

  buildInputs = [
    stdenv.cc.cc.lib
    openssl
    dbus
    glib
    glib-networking
    gtk3
    cairo
    gdk-pixbuf
    webkitgtk_4_1
    libsoup_3
  ];

  unpackPhase = "dpkg-deb -x $src .";

  installPhase = ''
    runHook preInstall
    mkdir -p $out
    cp -r usr/bin usr/share $out/
    install -Dm644 usr/lib/systemd/user/mail-cat-server.service \
      $out/lib/systemd/user/mail-cat-server.service
    substituteInPlace $out/lib/systemd/user/mail-cat-server.service \
      --replace-fail "ExecStart=/usr/bin/mail-cat-server" "ExecStart=$out/bin/mail-cat-server"
    substituteInPlace $out/share/applications/mail-cat.desktop \
      --replace-fail "Exec=mail-cat-ui" "Exec=$out/bin/mail-cat-ui"
    runHook postInstall
  '';

  preFixup = ''
    gappsWrapperArgs+=(
      # The unit comes from Nix; the window must not rewrite it.
      --set MAILCAT_MANAGE_SERVICE 0
      # The tray icon library is dlopen()ed, autoPatchelf cannot see it.
      --prefix LD_LIBRARY_PATH : ${lib.makeLibraryPath [ libayatana-appindicator ]}
    )
  '';
  # Only the window needs the GTK environment.
  dontWrapGApps = true;
  postFixup = ''
    wrapGApp $out/bin/mail-cat-ui
  '';

  meta = {
    description = "A local-first desktop email client (prebuilt release)";
    homepage = "https://github.com/AttilioGreco/mail-cat";
    sourceProvenance = [ lib.sourceTypes.binaryNativeCode ];
    platforms = [ "x86_64-linux" ];
    mainProgram = "mail-cat-ui";
  };
}
