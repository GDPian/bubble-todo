#!/bin/sh
# Name: Bubbles display – stop
# Author: Ian
# DontUseFBInk
#
# Stops the Bubbles display and gives the screen back to the normal Kindle.

DIR=/mnt/us/bubbles
if [ -f "$DIR/pids" ]; then for p in $(cat "$DIR/pids"); do kill "$p" 2>/dev/null; done; rm -f "$DIR/pids"; fi
# older version kept a single pid here
if [ -f "$DIR/loop.pid" ]; then kill "$(cat "$DIR/loop.pid")" 2>/dev/null; rm -f "$DIR/loop.pid"; fi
pkill -f "dd if=/dev/input/event" 2>/dev/null
# bring back the Kindle's own screens if the start script paused them
if [ -f "$DIR/gui" ]; then start "$(cat "$DIR/gui")" >/dev/null 2>&1; rm -f "$DIR/gui"; fi
lipc-set-prop com.lab126.pillow disableEnablePillow enable 2>/dev/null
lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null
echo "$(date) stopped" >>/mnt/us/bubbles.log
eips -c
# Ask the Kindle to redraw its own screen (the library)
lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home 2>/dev/null
