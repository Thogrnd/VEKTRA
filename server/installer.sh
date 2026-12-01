#!/usr/bin/env bash
# VEKTRA-server – installasjon på Ubuntu Server (vektraserver)
# Kjør med:  sudo bash installer.sh
# Trygg å kjøre flere ganger: oppdaterer koden og tjenesten uten å røre dataene.
set -euo pipefail

GREN="${VEKTRA_GREN:-v2}"
REPO="https://github.com/Thogrnd/VEKTRA.git"
KODE=/opt/vektra
DATA=/var/lib/vektra
PORT=3000

rod() { printf '\033[1;31m%s\033[0m\n' "$*"; }
gronn() { printf '\033[1;32m%s\033[0m\n' "$*"; }
steg() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" -eq 0 ] || { rod "Kjør med sudo:  sudo bash installer.sh"; exit 1; }

steg "Sjekker Node.js og git"
NODE="$(command -v node || true)"
[ -n "$NODE" ] || { rod "Fant ikke Node.js. Installer Node.js 22 først."; exit 1; }
"$NODE" -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit(a>22||(a===22&&b>=13)?0:1)' \
  || { rod "Node.js må være 22.13 eller nyere (har $("$NODE" -v))."; exit 1; }
command -v git >/dev/null || { rod "Fant ikke git."; exit 1; }
gronn "Node.js $("$NODE" -v) og git er på plass."

steg "Lager systembrukeren «vektra» (kan ikke logge inn)"
if ! id vektra >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin vektra
fi
install -d -o vektra -g vektra -m 750 "$DATA"
gronn "OK"

steg "Henter koden fra GitHub (grenen $GREN)"
if [ -d "$KODE/.git" ]; then
  git -C "$KODE" fetch --depth 1 origin "$GREN"
  git -C "$KODE" checkout -q -B "$GREN" FETCH_HEAD
else
  git clone --depth 1 --branch "$GREN" "$REPO" "$KODE"
fi
chown -R root:root "$KODE"; chmod -R go-w "$KODE"
gronn "Versjon: $(git -C "$KODE" log -1 --format='%h %s')"

steg "Setter opp tjenesten «vektra»"
cat > /etc/systemd/system/vektra.service <<EOF
[Unit]
Description=VEKTRA-server
After=network-online.target
Wants=network-online.target

[Service]
User=vektra
Group=vektra
Environment=VEKTRA_DATA=$DATA
Environment=VEKTRA_PORT=$PORT
Environment=VEKTRA_HOST=127.0.0.1
ExecStart=$NODE --disable-warning=ExperimentalWarning $KODE/server/server.js
Restart=on-failure
RestartSec=5
# sikkerhet: tjenesten kan bare skrive i datamappa
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ReadWritePaths=$DATA
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable vektra >/dev/null 2>&1
systemctl restart vektra
gronn "OK"

steg "Lager hjelpekommandoene vektra-admin og vektra-oppdater"
cat > /usr/local/bin/vektra-admin <<EOF
#!/usr/bin/env bash
# Eksempel: sudo vektra-admin ny-admin "Navn" epost@skole.no
cd /tmp && exec sudo -u vektra VEKTRA_DATA=$DATA $NODE --disable-warning=ExperimentalWarning $KODE/server/admin.js "\$@"
EOF
chmod 755 /usr/local/bin/vektra-admin
install -m 755 "$KODE/server/drift/vektra-oppdater.sh" /usr/local/bin/vektra-oppdater
install -m 755 "$KODE/server/drift/vektra-kopi.sh" /usr/local/bin/vektra-kopi
install -m 755 "$KODE/server/drift/vektra-usb.sh" /usr/local/bin/vektra-usb
gronn "OK"

steg "Setter opp sikkerhetskopi hver natt kl. 02 (vektra-kopi.timer)"
command -v rsync >/dev/null || apt-get install -y -qq rsync >/dev/null
install -d -m 700 /var/lib/vektra-kopi
install -m 644 "$KODE/server/drift/vektra-kopi.service" "$KODE/server/drift/vektra-kopi.timer" "$KODE/server/drift/vektra-usbmount.service" /etc/systemd/system/
install -m 644 "$KODE/server/drift/99-vektra-kopi.rules" /etc/udev/rules.d/
udevadm control --reload >/dev/null 2>&1 || true
systemctl daemon-reload
systemctl enable --now vektra-kopi.timer >/dev/null 2>&1
gronn "OK – USB-disken settes opp med:  sudo vektra-usb"

steg "Setter opp knappen Admin → Oppdateringer (vakt-tjenesten vektra-oppdater.path)"
install -m 644 "$KODE/server/drift/vektra-oppdater.service" "$KODE/server/drift/vektra-oppdater.path" /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now vektra-oppdater.path >/dev/null 2>&1
"$NODE" -e 'const [,s,m,d]=process.argv;process.stdout.write(JSON.stringify({sha:s,melding:m,dato:d}))' \
  "$(git -C "$KODE" rev-parse HEAD)" "$(git -C "$KODE" log -1 --format=%s)" "$(git -C "$KODE" log -1 --format=%cI)" > "$DATA/versjon.json"
chmod 644 "$DATA/versjon.json"
gronn "OK"

steg "Sjekker at VEKTRA svarer"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:$PORT/api/status" >/dev/null 2>&1; then break; fi
  sleep 1
done
if curl -fsS "http://127.0.0.1:$PORT/api/status"; then
  echo
  gronn "VEKTRA-serveren kjører på http://127.0.0.1:$PORT (bare lokalt på serveren)."
else
  rod "VEKTRA svarer ikke. Se loggen med:  journalctl -u vektra -n 50"; exit 1
fi

if ! sudo -u vektra VEKTRA_DATA=$DATA "$NODE" --disable-warning=ExperimentalWarning "$KODE/server/admin.js" liste 2>/dev/null | grep -q '^  admin'; then
  echo
  echo "Neste steg: lag administratorkontoen din med"
  echo '  sudo vektra-admin ny-admin "Ditt navn" din@epost.no'
fi
