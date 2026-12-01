#!/usr/bin/env bash
# VEKTRA – henter nyeste kode fra GitHub og starter VEKTRA på nytt. Dataene blir liggende.
# Kjøres med «sudo vektra-oppdater», eller fra knappen Admin → Oppdateringer (via vektra-oppdater.path).
set -uo pipefail
KODE=/opt/vektra
DATA=/var/lib/vektra
GREN="${VEKTRA_GREN:-v2}"
STATUS="$DATA/oppdatering.json"

[ "$(id -u)" -eq 0 ] || { echo "Kjør med sudo:  sudo vektra-oppdater"; exit 1; }

NODE="$(command -v node || echo /usr/bin/node)"
json() {  # json(fil, nøkkel1, verdi1, …) – skriver trygg JSON som VEKTRA leser
  local fil="$1"; shift
  "$NODE" -e 'const a=process.argv.slice(1),o={};for(let i=0;i<a.length;i+=2)o[a[i]]=a[i+1];process.stdout.write(JSON.stringify(o))' "$@" > "$fil.tmp" \
    && chmod 644 "$fil.tmp" && mv -f "$fil.tmp" "$fil"
}
skriv() { json "$STATUS" status "$1" melding "$2" tid "$(date -Iseconds)"; }   # vises under Admin → Oppdateringer
versjon() { json "$DATA/versjon.json" sha "$(git -C "$KODE" rev-parse HEAD)" melding "$(git -C "$KODE" log -1 --format=%s)" dato "$(git -C "$KODE" log -1 --format=%cI)"; }

skriv oppdaterer "Henter nyeste versjon fra GitHub …"
FORRIGE="$(git -C "$KODE" rev-parse HEAD 2>/dev/null || true)"
if ! git -C "$KODE" fetch -q --depth 1 origin "$GREN" 2>"$DATA/.oppd-feil"; then
  skriv feil "Fikk ikke kontakt med GitHub: $(tail -1 "$DATA/.oppd-feil")"; echo "Fikk ikke kontakt med GitHub."; exit 1
fi
git -C "$KODE" checkout -q -B "$GREN" FETCH_HEAD
chown -R root:root "$KODE"; chmod -R go-w "$KODE"
versjon

# hjelpekommandoen og vakt-tjenesten oppdaterer seg selv
install -m 755 "$KODE/server/drift/vektra-oppdater.sh" /usr/local/bin/vektra-oppdater
for f in vektra-oppdater.service vektra-oppdater.path; do
  cmp -s "$KODE/server/drift/$f" "/etc/systemd/system/$f" || { install -m 644 "$KODE/server/drift/$f" /etc/systemd/system/; systemctl daemon-reload; }
done

systemctl restart vektra
for i in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsS http://127.0.0.1:3000/api/status >/dev/null 2>&1 && break; sleep 1
done
if curl -fsS http://127.0.0.1:3000/api/status >/dev/null 2>&1; then
  NY="$(git -C "$KODE" log -1 --format='%h %s')"
  if [ "$FORRIGE" = "$(git -C "$KODE" rev-parse HEAD)" ]; then skriv ok "VEKTRA var allerede oppdatert ($NY)."; else skriv ok "Oppdatert til: $NY"; fi
  echo "VEKTRA er oppdatert: $NY"
else
  skriv feil "VEKTRA startet ikke etter oppdateringen. Se loggen med: journalctl -u vektra -n 50"
  echo "VEKTRA startet ikke. Se: journalctl -u vektra -n 50"; exit 1
fi
