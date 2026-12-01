#!/usr/bin/env bash
# VEKTRA – sikkerhetskopi av database, bilder og videoer.
#   sudo vektra-kopi                 full kopi til serverdisken og USB-disken (kjøres hver natt kl. 02 av vektra-kopi.timer)
#   sudo vektra-kopi for-oppdatering bare databasen, tas automatisk rett før hver oppdatering
# Hver kopi er en mappe med dato. Filer som ikke er endret, lagres som harde lenker til forrige kopi,
# så hver ny kopi tar bare plass for nye bilder og videoer.
set -uo pipefail
DATA="${VEKTRA_DATA:-/var/lib/vektra}"
LOKAL="${VEKTRA_KOPI_LOKAL:-/var/lib/vektra-kopi}"
USB="${VEKTRA_KOPI_USB:-/mnt/vektra-kopi}"
BEHOLD_LOKAL=7          # dager på serverdisken
BEHOLD_USB=90           # dager på USB-disken
MODUS="${1:-full}"
STATUS="$DATA/kopi.json"
NODE="$(command -v node || echo /usr/bin/node)"

[ "$(id -u)" -eq 0 ] || [ -n "${VEKTRA_TEST:-}" ] || { echo "Kjør med sudo:  sudo vektra-kopi"; exit 1; }

# status-fila leses av VEKTRA (Admin → Server). Hver del (lokal/usb/oppdatering) oppdateres for seg.
status() {  # status(del, ok|feil|mangler, melding)
  "$NODE" -e '
    const fs=require("fs"),[,fil,del,s,m]=process.argv;let o={};try{o=JSON.parse(fs.readFileSync(fil,"utf8"))}catch{}
    o[del]={status:s,melding:m,tid:new Date().toISOString()};fs.writeFileSync(fil+".tmp",JSON.stringify(o));fs.renameSync(fil+".tmp",fil)' \
    "$STATUS" "$1" "$2" "$3"
  chmod 644 "$STATUS" 2>/dev/null || true
}

# kopier databasen trygt mens VEKTRA kjører (SQLite sin egen backup)
dbkopi() {
  "$NODE" --disable-warning=ExperimentalWarning -e '
    const {DatabaseSync}=require("node:sqlite");const [,fra,til]=process.argv;const q="\x27";
    const db=new DatabaseSync(fra);db.exec("VACUUM INTO "+q+til.split(q).join(q+q)+q);db.close()' "$DATA/vektra.db" "$1"
}

lag_kopi() {  # lag_kopi(målmappe, behold_dager) → skriver størrelse
  local mal="$1" behold="$2" dag ny forrige
  dag="$(date +%F)"; ny="$mal/$dag"
  mkdir -p "$mal"; chmod 700 "$(dirname "$mal")" "$mal" 2>/dev/null || true
  forrige="$(ls -1d "$mal"/20??-??-?? 2>/dev/null | grep -v "/$dag$" | tail -1 || true)"
  rm -rf "$ny.tmp"; mkdir -p "$ny.tmp"
  dbkopi "$ny.tmp/vektra.db" || return 1
  cp -p "$DATA"/versjon.json "$ny.tmp/" 2>/dev/null || true
  if [ -n "$forrige" ] && [ -d "$forrige/media" ]; then
    rsync -a --delete --link-dest="$forrige/media" "$DATA/media/" "$ny.tmp/media/" || return 1
  else
    rsync -a --delete "$DATA/media/" "$ny.tmp/media/" || return 1
  fi
  rm -rf "$ny"; mv "$ny.tmp" "$ny"
  # rydd: behold de siste N dagene
  ls -1d "$mal"/20??-??-?? 2>/dev/null | head -n -"$behold" | xargs -r rm -rf
  du -sh "$ny" 2>/dev/null | cut -f1
}

if [ "$MODUS" = "for-oppdatering" ]; then
  mkdir -p "$LOKAL/for-oppdatering"
  fil="$LOKAL/for-oppdatering/vektra-$(date +%F-%H%M%S).db"
  if dbkopi "$fil"; then
    ls -1 "$LOKAL"/for-oppdatering/vektra-*.db | head -n -10 | xargs -r rm -f
    status oppdatering ok "Databasen ble kopiert før oppdateringen."
    echo "Databasen er kopiert: $fil"
  else
    status oppdatering feil "Kunne ikke kopiere databasen før oppdateringen."; exit 1
  fi
  exit 0
fi

command -v rsync >/dev/null || { status lokal feil "Programmet rsync mangler. Kjør: sudo apt install rsync"; echo "rsync mangler"; exit 1; }
FEIL=0

# 1) serverdisken
if str="$(lag_kopi "$LOKAL/daglig" "$BEHOLD_LOKAL")"; then
  status lokal ok "Kopi tatt på serverdisken ($str, de siste $BEHOLD_LOKAL dagene beholdes)."
  echo "Serverdisken: OK ($str)"
else
  status lokal feil "Sikkerhetskopien på serverdisken feilet."; echo "Serverdisken: FEIL"; FEIL=1
fi

# 2) USB-disken (bare hvis den er koblet til og montert)
# Er disken koblet til, men ikke montert (f.eks. etter omstart eller at pluggen har vært ute), monteres den nå.
if ! mountpoint -q "$USB" 2>/dev/null && [ -z "${VEKTRA_TEST:-}" ] && grep -q "LABEL=vektra-kopi" /etc/fstab 2>/dev/null && blkid -L vektra-kopi >/dev/null 2>&1; then
  mkdir -p "$USB"; mount "$USB" 2>/dev/null && echo "USB-disken var ikke montert – montert nå."
fi
if mountpoint -q "$USB" 2>/dev/null || [ -n "${VEKTRA_TEST_USB:-}" ]; then
  if str="$(lag_kopi "$USB/vektra" "$BEHOLD_USB")"; then
    status usb ok "Kopi tatt på USB-disken ($str, de siste $BEHOLD_USB dagene beholdes)."
    echo "USB-disken: OK ($str)"
  else
    status usb feil "Sikkerhetskopien på USB-disken feilet. Sjekk disken."; echo "USB-disken: FEIL"; FEIL=1
  fi
else
  status usb mangler "USB-disken er ikke koblet til, så det ble ikke tatt kopi på den."
  echo "USB-disken: ikke koblet til"
fi
exit $FEIL
