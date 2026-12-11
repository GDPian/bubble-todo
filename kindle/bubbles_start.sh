#!/bin/sh
# Name: Bubbles display – start
# Author: Ian
# DontUseFBInk
#
# Shows the Bubbles overview page on the screen and refreshes it every 15 minutes.
# Tap "Bubbles display – stop" in the library (or restart the Kindle) to go back to normal.
# Log: /mnt/us/bubbles.log  (open the Kindle drive on the laptop to read it)

URL="https://fcfeulmuvzkrxtkekcsx.supabase.co/functions/v1/kindle?token=PASTE_TOKEN_HERE"
PAGE=1          # 1 = overview, 2 = bubbles, 3 = weight and gym
ROTATE=1        # 1 = picture turned for the Kindle's screen; set 0 if it shows sideways
MINUTES=15      # how often to refresh

DIR=/mnt/us/bubbles
mkdir -p "$DIR"
LOG=/mnt/us/bubbles.log
PIDFILE="$DIR/loop.pid"

# Stop an earlier copy of the loop, if one is running
if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null; rm -f "$PIDFILE"; fi

loop() {
  # Keep the screensaver away and Wi-Fi on while the display runs
  lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null
  lipc-set-prop com.lab126.cmd wirelessEnable 1 2>/dev/null
  while true; do
    ADDR="$URL&page=$PAGE&rotate=$ROTATE"
    # Try with certificate checks first; old Kindles may not know newer certificates, so fall back without
    if curl -s -f -m 60 -o "$DIR/new.png" "$ADDR" 2>>"$LOG" || curl -s -f -k -m 60 -o "$DIR/new.png" "$ADDR" 2>>"$LOG" \
       || wget -q -T 60 -O "$DIR/new.png" "$ADDR" 2>>"$LOG"; then
      mv "$DIR/new.png" "$DIR/page.png"
      eips -c
      eips -f -g "$DIR/page.png" >>"$LOG" 2>&1
      echo "$(date) shown page $PAGE" >>"$LOG"
    else
      echo "$(date) download failed (Wi-Fi off?)" >>"$LOG"
      eips 2 2 "Bubbles: no connection, retrying" >/dev/null 2>&1
    fi
    sleep $((MINUTES * 60))
  done
}

echo "$(date) starting" >>"$LOG"
loop </dev/null >/dev/null 2>&1 &
echo $! >"$PIDFILE"
