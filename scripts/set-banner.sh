#!/usr/bin/env bash
# Show the banner scene for the current Thailand time by copying it to assets/room.svg,
# the image README.md displays.
#
#   bash scripts/set-banner.sh          # pick by Asia/Bangkok time
#   bash scripts/set-banner.sh golden   # force one: morning | day | golden | night | auto
#
# Prints "phase=<scene>" (the workflow appends it to $GITHUB_OUTPUT).  On an unknown
# scene or a missing file it exits non-zero and leaves assets/room.svg untouched.
set -euo pipefail
cd "$(dirname "$0")/.."

phase="${1:-auto}"
if [ "$phase" = auto ]; then
  # Keep the [ ... -ge ... ] form: it reads "0830" as decimal, whereas [[ ]] and $(( ))
  # would read it as an invalid octal number.  tests/test_banner.py runs every minute.
  hm=$(TZ=Asia/Bangkok date +%H%M)
  if [ "$hm" -ge 0600 ] && [ "$hm" -lt 1100 ]; then
    phase=morning
  elif [ "$hm" -ge 1100 ] && [ "$hm" -lt 1630 ]; then
    phase=day
  elif [ "$hm" -ge 1630 ] && [ "$hm" -lt 1900 ]; then
    phase=golden
  else
    phase=night
  fi
fi

case "$phase" in
  morning | day | golden | night) ;;
  *) echo "unknown scene: $phase" >&2; exit 1 ;;
esac
cp "assets/room-$phase.svg" assets/room.svg
echo "phase=$phase"
