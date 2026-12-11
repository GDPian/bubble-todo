#!/bin/sh
# Name: Bubbles display – stop
# Author: Ian
# DontUseFBInk
#
# Stops the Bubbles display and gives the screen back to the normal Kindle.

PIDFILE=/mnt/us/bubbles/loop.pid
if [ -f "$PIDFILE" ]; then kill "$(cat "$PIDFILE")" 2>/dev/null; rm -f "$PIDFILE"; fi
lipc-set-prop com.lab126.powerd preventScreenSaver 0 2>/dev/null
echo "$(date) stopped" >>/mnt/us/bubbles.log
eips -c
# Ask the Kindle to redraw its own screen (the library)
lipc-set-prop com.lab126.appmgrd start app://com.lab126.booklet.home 2>/dev/null
