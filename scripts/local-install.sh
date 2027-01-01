#!/usr/bin/env bash
# Runs the working tree's build in place of the mail-cat installed by
# home-manager, without a release. `just local-install` / `just local-remove`.
#
# Nothing owned by home-manager is touched: the unit gets a drop-in and the
# launcher a per-user entry, which both win over the ones from Nix.
set -euo pipefail

cd "$(dirname "$0")/.."

UNIT=mail-cat-server.service
DATA_HOME="${XDG_DATA_HOME:-$HOME/.local/share}"
CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
DATA="$DATA_HOME/mail-cat"
BACKUP="$DATA_HOME/mail-cat.before-local"
CONFIG="$CONFIG_HOME/mail-cat/config.toml"
OAUTH_ENV="$CONFIG_HOME/mail-cat/oauth.env"
PREFIX="$HOME/.local/lib/mail-cat-local"
DROP_IN="$CONFIG_HOME/systemd/user/$UNIT.d/local.conf"
DESKTOP="$DATA_HOME/applications/mail-cat.desktop"
LINK="$HOME/.local/bin/mail-cat-ui"

die() { echo "✗ $*" >&2; exit 1; }

# The release has the OAuth client IDs baked in, a local build does not: without
# them the Gmail and Outlook accounts would stop refreshing their tokens.
check_oauth() {
    local provider="$1" var
    shift
    grep -Eq "^\s*oauth_provider\s*=\s*\"$provider\"" "$CONFIG" || return 0
    for var in "$@"; do
        grep -Eq "^$var=.+" "$OAUTH_ENV" 2>/dev/null ||
            die "manca $var in $OAUTH_ENV: senza, gli account $provider non si collegano"
    done
}

close_all() {
    systemctl --user stop "$UNIT"
    # The installed window runs under its wrapped name, hence no exact match.
    pkill -u "$(id -u)" 'mail-cat-ui' || true
}

start() {
    systemctl --user daemon-reload
    systemctl --user restart "$UNIT"
    sleep 4
    [ "$(systemctl --user show -P SubState "$UNIT")" = running ] ||
        die "il server non parte: journalctl --user -u $UNIT -n 30"
}

install_local() {
    [ -f "$CONFIG" ] || die "manca $CONFIG"
    [ -f "$DATA/db" ] || die "archivio non trovato in $DATA"
    [ -n "${GSETTINGS_SCHEMAS_PATH:-}" ] || die "serve l'ambiente di sviluppo: nix develop (o direnv)"
    systemctl --user cat "$UNIT" >/dev/null 2>&1 || die "$UNIT non è installato: usa \`just install\`"
    check_oauth google MAILCAT_GOOGLE_CLIENT_ID MAILCAT_GOOGLE_CLIENT_SECRET
    check_oauth microsoft MAILCAT_MICROSOFT_CLIENT_ID

    just build-release

    close_all
    # Migrations are one-way: the release refuses an archive the new build has
    # opened. The first install keeps a copy for `remove` to go back to.
    if [ ! -e "$BACKUP" ]; then
        echo "→ copia dell'archivio in $BACKUP"
        rm -rf "$BACKUP.tmp"
        cp -a --reflink=auto "$DATA" "$BACKUP.tmp"
        mv "$BACKUP.tmp" "$BACKUP"
    fi

    # The window sits apart, so that what the server finds beside itself is the wrapper.
    mkdir -p "$PREFIX/bin" "$PREFIX/libexec" "$(dirname "$DROP_IN")" "$(dirname "$DESKTOP")" "$(dirname "$LINK")"
    install -m755 target/release/mail-cat-server target/release/mc "$PREFIX/bin/"
    install -m755 target/release/mail-cat-ui "$PREFIX/libexec/"

    # What wrapGAppsHook does in the Nix package.
    # ponytail: store paths of the current dev shell, not GC roots; after a
    # garbage collection that removes them, install again.
    cat > "$PREFIX/bin/mail-cat-ui" <<WRAPPER
#!/bin/sh
export MAILCAT_MANAGE_SERVICE=0
export GIO_EXTRA_MODULES="$GIO_MODULE_DIR\${GIO_EXTRA_MODULES:+:\$GIO_EXTRA_MODULES}"
export XDG_DATA_DIRS="$GSETTINGS_SCHEMAS_PATH:\${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
export LD_LIBRARY_PATH="$(pkg-config --variable=libdir ayatana-appindicator3-0.1)\${LD_LIBRARY_PATH:+:\$LD_LIBRARY_PATH}"
exec "$PREFIX/libexec/mail-cat-ui" "\$@"
WRAPPER
    chmod 755 "$PREFIX/bin/mail-cat-ui"
    ln -sfn "$PREFIX/bin/mail-cat-ui" "$LINK"
    sed "s|^Exec=mail-cat-ui|Exec=$PREFIX/bin/mail-cat-ui|" deploy/mail-cat.desktop > "$DESKTOP"
    cat > "$DROP_IN" <<UNIT_CONF
[Service]
EnvironmentFile=-$OAUTH_ENV
ExecStart=
ExecStart=$PREFIX/bin/mail-cat-server
UNIT_CONF

    start
    echo "✓ attiva la build locale: $("$PREFIX/bin/mail-cat-server" --version)"
    echo "  apri Mail Cat dal menu; per tornare alla release: just local-remove"
}

remove_local() {
    [ -e "$DROP_IN" ] || die "la build locale non è installata"
    [ -d "$BACKUP" ] || die "manca la copia dell'archivio $BACKUP: la release potrebbe non aprire quello attuale"
    [ ! -e "$DATA.local" ] || die "esiste già $DATA.local: spostalo o cancellalo, poi riprova"

    close_all
    # Set aside, not deleted: it holds whatever changed since the install.
    mv "$DATA" "$DATA.local"
    mv "$BACKUP" "$DATA"
    rm -f "$DROP_IN" "$DESKTOP" "$LINK"
    rmdir --ignore-fail-on-non-empty "$(dirname "$DROP_IN")"
    rm -rf "$PREFIX"

    start
    echo "✓ di nuovo attiva la release; l'archivio della build locale è in $DATA.local"
}

case "${1:-}" in
    install) install_local ;;
    remove) remove_local ;;
    *) die "uso: $0 install|remove" ;;
esac
