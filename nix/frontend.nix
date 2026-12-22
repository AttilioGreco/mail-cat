# The Tauri frontend (src-ui/dist), which mc-ui embeds at compile time.
{
  lib,
  stdenvNoCC,
  bun,
  nodejs,
}:

let
  src = lib.fileset.toSource {
    root = ../crates/mc-ui/src-ui;
    fileset = lib.fileset.difference ../crates/mc-ui/src-ui (
      lib.fileset.unions [
        (lib.fileset.maybeMissing ../crates/mc-ui/src-ui/node_modules)
        (lib.fileset.maybeMissing ../crates/mc-ui/src-ui/dist)
      ]
    );
  };

  # bun.lock has no Nix fetcher: download once, pinned by the hash of the result.
  # After a change to bun.lock, set the hash to lib.fakeHash and copy the right
  # one from the error `nix build` prints.
  node_modules = stdenvNoCC.mkDerivation {
    pname = "mail-cat-ui-node-modules";
    version = "0";
    inherit src;
    nativeBuildInputs = [ bun ];
    dontConfigure = true;
    buildPhase = ''
      export HOME=$TMPDIR
      bun install --frozen-lockfile --ignore-scripts --no-progress \
        --backend=copyfile --linker=hoisted
    '';
    installPhase = ''
      mkdir -p $out
      cp -R node_modules $out/
    '';
    dontFixup = true;
    outputHashMode = "recursive";
    outputHashAlgo = "sha256";
    outputHash = "sha256-l85tkLZgtmtqklYzEC6ZzqtkjxwAjk21vMkFXHFlG94=";
  };
in
stdenvNoCC.mkDerivation {
  pname = "mail-cat-ui-frontend";
  version = "0";
  inherit src;
  nativeBuildInputs = [
    bun
    nodejs
  ];
  # Updates come from Nix, not from the in-app updater.
  env.VITE_MAILCAT_NO_UPDATER = "1";
  buildPhase = ''
    export HOME=$TMPDIR
    cp -R ${node_modules}/node_modules .
    chmod -R u+w node_modules
    patchShebangs node_modules
    bun run build
  '';
  installPhase = ''
    cp -R dist $out
  '';
  passthru = { inherit node_modules; };
}
