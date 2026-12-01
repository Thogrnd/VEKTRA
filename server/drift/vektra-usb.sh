#!/usr/bin/env bash
# VEKTRA – gjør en ekstern USB-disk klar for sikkerhetskopier.
#   sudo vektra-usb          finner USB-disken, formaterer den (ALT PÅ DEN SLETTES) og kobler den til fast
# Sperrer: skriptet godtar bare disker som er koblet til med USB, aldri disken serveren kjører fra,
# og du må skrive SLETT før noe skjer.
set -euo pipefail
MAL=/mnt/vektra-kopi
ETIKETT=vektra-kopi

rod() { printf '\033[1;31m%s\033[0m\n' "$*"; }
gronn() { printf '\033[1;32m%s\033[0m\n' "$*"; }
[ "$(id -u)" -eq 0 ] || { echo "Kjør med sudo:  sudo vektra-usb"; exit 1; }

# allerede satt opp?
if findmnt -rno SOURCE "$MAL" >/dev/null 2>&1; then
  gronn "USB-disken er allerede koblet til på $MAL:"; df -h "$MAL"; exit 0
fi
if grep -q "LABEL=$ETIKETT" /etc/fstab && blkid -L "$ETIKETT" >/dev/null 2>&1; then
  mkdir -p "$MAL"; mount "$MAL" && { gronn "USB-disken er koblet til igjen på $MAL."; df -h "$MAL"; exit 0; }
fi

# disken serveren kjører fra (skal aldri røres)
# (finner den fysiske disken også når serveren bruker LVM)
ROT=""
for d in $(lsblk -sno NAME "$(findmnt -no SOURCE /)" 2>/dev/null | sed 's/[^a-zA-Z0-9]//g'); do
  if [ "$(lsblk -dno TYPE "/dev/$d" 2>/dev/null)" = "disk" ]; then ROT="$d"; fi
done

mapfile -t USBDISKER < <(lsblk -dnpo NAME,TRAN,TYPE | awk '$2=="usb" && $3=="disk" {print $1}')
KANDIDATER=()
for d in "${USBDISKER[@]}"; do [ "$(basename "$d")" = "$ROT" ] || KANDIDATER+=("$d"); done

if [ "${#KANDIDATER[@]}" -eq 0 ]; then
  rod "Fant ingen USB-disk. Sjekk at disken er koblet til serveren og har strøm, og prøv igjen om 10 sekunder."; exit 1
fi
if [ "${#KANDIDATER[@]}" -gt 1 ]; then
  rod "Fant flere USB-disker. Koble fra alle unntatt den som skal brukes til VEKTRA, og prøv igjen."
  lsblk -dpo NAME,SIZE,MODEL,TRAN "${KANDIDATER[@]}"; exit 1
fi
DISK="${KANDIDATER[0]}"
[ -n "$ROT" ] || { rod "Fant ikke ut hvilken disk serveren kjører fra. Avbryter for sikkerhets skyld."; exit 1; }
[ "$(basename "$DISK")" != "$ROT" ] || { rod "Stopp: dette er disken serveren kjører fra."; exit 1; }

echo
echo "Fant denne USB-disken:"
lsblk -po NAME,SIZE,FSTYPE,LABEL,MODEL "$DISK"
echo
rod "ALT som ligger på $DISK blir slettet."
read -r -p "Skriv SLETT (med store bokstaver) for å fortsette: " SVAR
[ "$SVAR" = "SLETT" ] || { echo "Avbrutt. Ingenting er endret."; exit 1; }

echo "Formaterer … (kan ta litt tid)"
for p in $(lsblk -lnpo NAME "$DISK" | tail -n +2); do umount "$p" 2>/dev/null || true; done
wipefs -aq "$DISK"
parted -s "$DISK" mklabel gpt mkpart vektra ext4 0% 100%
udevadm settle; sleep 2
DEL="$(lsblk -lnpo NAME "$DISK" | tail -n +2 | head -1)"
mkfs.ext4 -q -F -L "$ETIKETT" "$DEL"
udevadm settle

mkdir -p "$MAL"; chmod 700 "$MAL"
sed -i "\|$MAL|d" /etc/fstab
# nofail: serveren starter normalt også når disken ikke står i
echo "LABEL=$ETIKETT  $MAL  ext4  defaults,nofail,x-systemd.device-timeout=10s  0  2" >> /etc/fstab
systemctl daemon-reload
mount "$MAL"
chmod 700 "$MAL"
gronn "USB-disken er klar og koblet til på $MAL:"
df -h "$MAL"

if [ -x /usr/local/bin/vektra-kopi ]; then
  echo; echo "Tar første sikkerhetskopi nå …"
  /usr/local/bin/vektra-kopi || true
fi
