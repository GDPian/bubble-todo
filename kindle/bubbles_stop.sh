#!/bin/sh
# Name: Bubbles display – stop
# Author: Ian
# DontUseFBInk
#
# Stops the Bubbles display and gives the screen back to the normal Kindle.

DIR=/mnt/us/bubbles
LOG=/mnt/us/bubbles.log
if [ -f "$DIR/pids" ]; then for p in $(cat "$DIR/pids"); do kill "$p" 2>/dev/null; done; rm -f "$DIR/pids"; fi
# older versions
if [ -f "$DIR/loop.pid" ]; then kill "$(cat "$DIR/loop.pid")" 2>/dev/null; rm -f "$DIR/loop.pid"; fi
pkill -f "dd if=/dev/input/event" 2>/dev/null
lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null

# Clear the picture first, and tell the person what is happening while the Kindle restarts its screens
eips -c
eips 10 20 "Going back to the Kindle... (about 30 seconds)" >/dev/null 2>&1

# Bring back the Kindle's own screens if the start script paused them, then wait for them to be ready
if [ -f "$DIR/gui" ]; then
  start "$(cat "$DIR/gui")" >/dev/null 2>&1; rm -f "$DIR/gui"
  i=0
  while [ $i -lt 40 ]; do
    lipc-get-prop com.lab126.appmgrd activeApp >/dev/null 2>&1 && break
    sleep 1; i=$((i + 1))
  done
  sleep 3
fi
lipc-set-prop com.lab126.pillow disableEnablePillow enable 2>/dev/null
# Open the library, which redraws the whole screen
lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home 2>/dev/null
echo "$(date) stopped" >>"$LOG"
