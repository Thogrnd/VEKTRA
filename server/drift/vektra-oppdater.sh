#!/usr/bin/env bash
# VEKTRA – henter nyeste kode fra GitHub og starter VEKTRA på nytt. Dataene blir liggende.
#   sudo vektra-oppdater           oppdater til nyeste versjon
#   sudo vektra-oppdater tilbake   gå tilbake til versjonen før siste oppdatering
# Knappene under Admin → Oppdateringer legger en lapp (oppdater-na) som vakt-tjenesten
# vektra-oppdater.path ser; da kjøres «vektra-oppdater lapp», som leser hva lappen ber om.
set -uo pipefail
KODE=/opt/vektra
DATA=/var/lib/vektra
GREN="${VEKTRA_GREN:-v2}"
STATUS="$DATA/oppdatering.json"
MODUS="${1:-oppdater}"

[ "$(id -u)" -eq 0 ] || { echo "Kjør med sudo:  sudo vektra-oppdater"; exit 1; }

NODE="$(command -v node || echo /usr/bin/node)"
json() {  # json(fil, nøkkel1, verdi1, …) – skriver trygg JSON som VEKTRA leser
  local fil="$1"; shift
  "$NODE" -e 'const a=process.argv.slice(1),o={};for(let i=0;i<a.length;i+=2)o[a[i]]=a[i+1];process.stdout.write(JSON.stringify(o))' "$@" > "$fil.tmp" \
    && chmod 644 "$fil.tmp" && mv -f "$fil.tmp" "$fil"
}
skriv() { json "$STATUS" status "$1" melding "$2" tid "$(date -Iseconds)"; }   # vises under Admin → Oppdateringer
versjon() { json "$DATA/versjon.json" sha "$(git -C "$KODE" rev-parse HEAD)" melding "$(git -C "$KODE" log -1 --format=%s)" dato "$(git -C "$KODE" log -1 --format=%cI)"; }

drift() {
# hjelpekommandoene og vakt-tjenestene oppdaterer seg selv
install -m 755 "$KODE/server/drift/vektra-oppdater.sh" /usr/local/bin/vektra-oppdater
[ -f "$KODE/server/drift/vektra-kopi.sh" ] && install -m 755 "$KODE/server/drift/vektra-kopi.sh" /usr/local/bin/vektra-kopi
[ -f "$KODE/server/drift/vektra-usb.sh" ] && install -m 755 "$KODE/server/drift/vektra-usb.sh" /usr/local/bin/vektra-usb
ENDRET=0
for f in vektra-oppdater.service vektra-oppdater.path vektra-kopi.service vektra-kopi.timer vektra-usbmount.service; do
  [ -f "$KODE/server/drift/$f" ] || continue
  cmp -s "$KODE/server/drift/$f" "/etc/systemd/system/$f" || { install -m 644 "$KODE/server/drift/$f" /etc/systemd/system/; ENDRET=1; }
done
if [ "$ENDRET" = 1 ]; then
  systemctl daemon-reload
  systemctl enable --now vektra-kopi.timer >/dev/null 2>&1 || true
fi
# USB-disken monteres av seg selv når den kobles til (udev-regel)
if [ -f "$KODE/server/drift/99-vektra-kopi.rules" ] && ! cmp -s "$KODE/server/drift/99-vektra-kopi.rules" /etc/udev/rules.d/99-vektra-kopi.rules; then
  install -m 644 "$KODE/server/drift/99-vektra-kopi.rules" /etc/udev/rules.d/
  udevadm control --reload >/dev/null 2>&1 || true
fi
# er disken koblet til, men ikke montert, monteres den nå
if grep -q "LABEL=vektra-kopi" /etc/fstab 2>/dev/null && blkid -L vektra-kopi >/dev/null 2>&1; then
  systemctl start vektra-usbmount.service >/dev/null 2>&1 || true
fi

systemctl restart vektra
for i in 1 2 3 4 5 6 7 8 9 10; do
  curl -fsS http://127.0.0.1:3000/api/status >/dev/null 2>&1 && break; sleep 1
done
if curl -fsS http://127.0.0.1:3000/api/status >/dev/null 2>&1; then
  TEKST="$(git -C "$KODE" log -1 --format='%h %s')"
  if [ "$FORRIGE" = "$NY" ]; then skriv ok "VEKTRA var allerede på denne versjonen ($TEKST)."
  elif [ "$MODUS" = "tilbake" ]; then skriv ok "Gikk tilbake til: $TEKST"
  else skriv ok "Oppdatert til: $TEKST"; fi
  echo "VEKTRA kjører: $TEKST"
else
  skriv feil "VEKTRA startet ikke. Prøv «Gå tilbake til forrige versjon», eller se loggen med: journalctl -u vektra -n 50"
  echo "VEKTRA startet ikke. Se: journalctl -u vektra -n 50"; exit 1
fi
}

# «drift»: bare oppsett av hjelpekommandoer, vakt-tjenester og USB-montering, og omstart.
# Kjøres av den nye versjonen av dette skriptet rett etter at den er hentet (se nederst).
if [ "$MODUS" = "drift" ]; then FORRIGE="${VEKTRA_FORRIGE:-}"; NY="${VEKTRA_NY:-}"; MODUS="${VEKTRA_MODUS:-oppdater}"; drift; exit 0; fi

if [ "$MODUS" = "lapp" ]; then
  MODUS="$(cat "$DATA/oppdater-na" 2>/dev/null | tr -dc 'a-z')"; rm -f "$DATA/oppdater-na"
  [ "$MODUS" = "tilbake" ] || MODUS="oppdater"
fi

FORRIGE="$(git -C "$KODE" rev-parse HEAD 2>/dev/null || true)"

# sikkerhetskopi av databasen før noe endres
[ -x /usr/local/bin/vektra-kopi ] && /usr/local/bin/vektra-kopi for-oppdatering >/dev/null 2>&1

if [ "$MODUS" = "tilbake" ]; then
  MAL="$("$NODE" -e 'try{process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).sha||"")}catch{}' "$DATA/forrige.json")"
  if [ -z "$MAL" ]; then skriv feil "Det finnes ingen tidligere versjon å gå tilbake til."; echo "Ingen tidligere versjon."; exit 1; fi
  skriv oppdaterer "Går tilbake til forrige versjon …"
  if ! git -C "$KODE" fetch -q --depth 1 origin "$MAL" 2>"$DATA/.oppd-feil"; then
    skriv feil "Fikk ikke hentet forrige versjon fra GitHub: $(tail -1 "$DATA/.oppd-feil")"; exit 1
  fi
  git -C "$KODE" checkout -q -B "$GREN" FETCH_HEAD
else
  skriv oppdaterer "Henter nyeste versjon fra GitHub …"
  if ! git -C "$KODE" fetch -q --depth 1 origin "$GREN" 2>"$DATA/.oppd-feil"; then
    skriv feil "Fikk ikke kontakt med GitHub: $(tail -1 "$DATA/.oppd-feil")"; echo "Fikk ikke kontakt med GitHub."; exit 1
  fi
  git -C "$KODE" checkout -q -B "$GREN" FETCH_HEAD
fi
chown -R root:root "$KODE"; chmod -R go-w "$KODE"
NY="$(git -C "$KODE" rev-parse HEAD)"
# husk versjonen vi kom fra, så «Gå tilbake» vet hvor den skal
if [ -n "$FORRIGE" ] && [ "$FORRIGE" != "$NY" ]; then
  json "$DATA/forrige.json" sha "$FORRIGE" melding "$(git -C "$KODE" log -1 --format=%s "$FORRIGE" 2>/dev/null || echo '')" tid "$(date -Iseconds)"
fi
versjon

# installer den nye versjonen av dette skriptet og la den gjøre resten,
# så nye vakt-tjenester og regler kommer med allerede ved denne oppdateringen
install -m 755 "$KODE/server/drift/vektra-oppdater.sh" /usr/local/bin/vektra-oppdater
VEKTRA_FORRIGE="$FORRIGE" VEKTRA_NY="$NY" VEKTRA_MODUS="$MODUS" exec /usr/local/bin/vektra-oppdater drift
