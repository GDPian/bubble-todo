#!/bin/sh
# Name: Bubbles display – start
# Author: Ian
# DontUseFBInk
#
# Shows the Bubbles pages full screen. Page-turn buttons flip between them
# (1 overview, 2 bubbles, 3 weight and gym); after a few minutes it goes back to the overview.
# Hold a page button for 2 seconds to exit.
# All three pages are downloaded every 15 minutes, so flipping is instant.
# Tap "Bubbles display – stop" in the library (or restart the Kindle) to go back to normal.
# Log: /mnt/us/bubbles.log  (open the Kindle drive on the laptop to read it)

URL="https://fcfeulmuvzkrxtkekcsx.supabase.co/functions/v1/kindle?token=PASTE_TOKEN_HERE"
PAGES=3
ROTATE=1        # 1 = picture turned for the Kindle's screen; set 0 if it shows sideways
MINUTES=15      # how often to download fresh pages
BACK_AFTER=5    # minutes on page 2 or 3 before going back to the overview

DIR=/mnt/us/bubbles
LOG=/mnt/us/bubbles.log
mkdir -p "$DIR"

# ---- stop an earlier copy (all its background parts) ----
if [ -f "$DIR/pids" ]; then for p in $(cat "$DIR/pids"); do kill "$p" 2>/dev/null; done; rm -f "$DIR/pids"; fi
if [ -f "$DIR/loop.pid" ]; then kill "$(cat "$DIR/loop.pid")" 2>/dev/null; rm -f "$DIR/loop.pid"; fi   # first version
pkill -f "dd if=/dev/input/event" 2>/dev/null

echo 1 >"$DIR/cur"
date +%s >"$DIR/touched"

# Draw the page in $DIR/cur from the downloaded copy
show() {
  n=$(cat "$DIR/cur" 2>/dev/null || echo 1)
  [ -f "$DIR/p$n.png" ] || return
  eips -f -g "$DIR/p$n.png" >/dev/null 2>&1
}

# Download all pages (keeps the old copy if a download fails)
fetch() {
  ok=0
  for n in $(seq 1 $PAGES); do
    a="$URL&page=$n&rotate=$ROTATE"
    if curl -s -f -m 60 -o "$DIR/t.png" "$a" 2>>"$LOG" || curl -s -f -k -m 60 -o "$DIR/t.png" "$a" 2>>"$LOG" \
       || wget -q -T 60 -O "$DIR/t.png" "$a" 2>>"$LOG"; then
      mv "$DIR/t.png" "$DIR/p$n.png"; ok=$((ok + 1))
    fi
  done
  echo "$(date) downloaded $ok of $PAGES pages" >>"$LOG"
}

# Every minute: refresh the downloads when due, return to the overview when idle, redraw.
timer() {
  last=0
  while true; do
    now=$(date +%s)
    if [ $((now - last)) -ge $((MINUTES * 60)) ]; then fetch; last=$now; redraw=1; fi
    t=$(cat "$DIR/touched"); cur=$(cat "$DIR/cur")
    if [ "$cur" != 1 ] && [ $((now - t)) -ge $((BACK_AFTER * 60)) ]; then echo 1 >"$DIR/cur"; redraw=1; fi
    if [ "$redraw" = 1 ]; then show; redraw=0; fi
    sleep 60
  done
}

# Turn 16 raw bytes into 8 numbers (hexdump if the Kindle has it, otherwise od)
if command -v hexdump >/dev/null 2>&1; then decode() { hexdump -v -e '8/2 "%u " "\n"'; }
else decode() { od -An -tu2 -v; }; fi

# Watch one input device. Each event is 16 bytes: time (8), type (2), code (2), value (4).
# A key is type 1: value 1 = pressed, 0 = released. Touch (330) and power (116) are ignored.
# A quick press turns the page; holding a page button for 2 seconds or more exits the display.
watch_dev() {
  dev=$1; down=0
  while true; do
    set -- $(dd if="$dev" bs=16 count=1 2>/dev/null | decode)
    [ $# -ge 8 ] || { sleep 1; continue; }
    sec=$(( $1 + $2 * 65536 )); typ=$5; code=$6; val=$7
    [ "$typ" = 1 ] || continue
    case "$code" in 330|116|325) continue ;; esac
    if [ "$val" = 1 ]; then down=$sec; continue; fi          # pressed: wait for the release
    [ "$val" = 0 ] || continue                               # ignore auto-repeat
    if [ "$down" -gt 0 ] && [ $((sec - down)) -ge 2 ]; then
      echo "$(date) button $code held: exiting" >>"$LOG"
      sh /mnt/us/documents/bubbles_stop.sh
      exit 0
    fi
    down=0
    echo "$(date) button $code on $dev" >>"$LOG"
    cur=$(cat "$DIR/cur")
    case "$code" in
      104|193|412) cur=$(( (cur + PAGES - 2) % PAGES + 1 )) ;;   # "back" style keys: previous page
      *)           cur=$(( cur % PAGES + 1 )) ;;               # any other page key: next page
    esac
    echo "$cur" >"$DIR/cur"; date +%s >"$DIR/touched"
    sleep 1        # let the Kindle finish its own redraw first, then draw over it
    show
  done
}

# ---- hide the Kindle's own top bar, keep the screen awake and Wi-Fi on ----
lipc-set-prop com.lab126.pillow disableEnablePillow disable 2>/dev/null
lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null
lipc-set-prop com.lab126.cmd wirelessEnable 1 2>/dev/null
echo "$(date) starting" >>"$LOG"

eips -c
timer </dev/null >/dev/null 2>&1 &
echo $! >>"$DIR/pids"
for dev in /dev/input/event*; do
  watch_dev "$dev" </dev/null >/dev/null 2>&1 &
  echo $! >>"$DIR/pids"
done
