#!/bin/sh
# Name: Bubbles display – start
# Author: Ian
# DontUseFBInk
#
# Shows the Bubbles pages full screen. Page-turn buttons flip between them
# (1 overview, 2 bubbles, 3 weight and gym, 4 weather, 5 world clock); after a few minutes it goes back to the overview.
# Hold a page button for 2 seconds to exit.
# Tap a bubble (overview or bubbles page) to open that task: Complete, Delete, importance, due date, work/personal.
# Tap Refresh (or anywhere along the top strip) to download fresh pages now.
# Tap a habit on the overview to tick it (tap again to untick). Tap the left side or press a button to go back.
# All pages are downloaded every 15 minutes, so flipping is instant.
# The world clock (page 5) is downloaded fresh each time it is shown, and every minute while it stays up.
# Tap "Bubbles display – stop" in the library (or restart the Kindle) to go back to normal.
# Log: /mnt/us/bubbles.log  (open the Kindle drive on the laptop to read it)

URL="https://fcfeulmuvzkrxtkekcsx.supabase.co/functions/v1/kindle?token=PASTE_TOKEN_HERE"
PAGES=5
ROTATE=1        # 1 = picture turned for the Kindle's screen; set 0 if it shows sideways
MINUTES=15      # how often to download fresh pages
BACK_AFTER=5    # minutes on page 2, 3 or a task before going back to the overview
TOUCH_MAP=rot   # how a tap's position turns into picture position (rot confirmed on Ian's Oasis 11 Dec); see tap()

DIR=/mnt/us/bubbles
LOG=/mnt/us/bubbles.log
mkdir -p "$DIR"
# Write any error messages to the log, and note that the script was launched at all
exec 2>>"$LOG"
echo "$(date) launched (version 6.4)" >>"$LOG"

# ---- stop an earlier copy (all its background parts) ----
if [ -f "$DIR/pids" ]; then for p in $(cat "$DIR/pids"); do kill "$p" 2>/dev/null; done; rm -f "$DIR/pids"; fi
if [ -f "$DIR/loop.pid" ]; then kill "$(cat "$DIR/loop.pid")" 2>/dev/null; rm -f "$DIR/loop.pid"; fi   # first version
pkill -f "dd if=/dev/input/event" 2>/dev/null   # (first versions)

echo 1 >"$DIR/cur"
date +%s >"$DIR/touched"

# Draw the page in $DIR/cur from the downloaded copy ("d" = the task detail page)
show() {
  n=$(cat "$DIR/cur" 2>/dev/null || echo 1)
  # the clock page goes out of date quickly, so get a fresh copy first (keeps the old one if that fails)
  if [ "$n" = 5 ]; then get "$URL&page=5&rotate=$ROTATE" "$DIR/c.png" && mv "$DIR/c.png" "$DIR/p5.png"; fi
  [ -f "$DIR/p$n.png" ] || return
  eips -f -g "$DIR/p$n.png" >/dev/null 2>&1
}

get() {   # get ADDRESS FILE: download, trying a few ways
  curl -s -f -m 60 -o "$2" "$1" 2>>"$LOG" || curl -s -f -k -m 60 -o "$2" "$1" 2>>"$LOG" || wget -q -T 60 -O "$2" "$1" 2>>"$LOG"
}

# Download all pages (keeps the old copy if a download fails)
fetch() {
  ok=0
  for n in $(seq 1 $PAGES); do
    if get "$URL&page=$n&rotate=$ROTATE" "$DIR/t.png"; then mv "$DIR/t.png" "$DIR/p$n.png"; ok=$((ok + 1)); fi
  done
  # where the bubbles are on pages 1 and 2 (for taps)
  for n in 1 2; do get "$URL&page=$n&format=map" "$DIR/t.txt" && mv "$DIR/t.txt" "$DIR/m$n.txt"; done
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
    [ "$(cat "$DIR/cur")" = 5 ] && redraw=1                  # clock on screen: redraw it every minute
    if [ "$redraw" = 1 ]; then show; redraw=0; fi
    sleep 60
  done
}

# Turn 16 raw bytes into 8 numbers (hexdump if the Kindle has it, otherwise od)
if command -v hexdump >/dev/null 2>&1; then decode() { hexdump -v -e '8/2 "%u " "\n"'; }
else decode() { od -An -tu2 -v; }; fi

# A finished tap at raw touch position ($1, $2)
tap() {
  # The picture is drawn turned for the screen, so turn the tap the same way into picture pixels (1680 x 1264).
  # rot: picture x = raw y, picture y = 1263 - raw x (the touch panel matches the screen, which shows the picture turned)
  case "$TOUCH_MAP" in
    swap) lx=$2;          ly=$1 ;;
    flip) lx=$((1679 - $2)); ly=$1 ;;
    *)    lx=$2;          ly=$((1263 - $1)) ;;
  esac
  cur=$(cat "$DIR/cur")
  echo "$(date) tap raw $1,$2 -> picture $lx,$ly on page $cur" >>"$LOG"
  date +%s >"$DIR/touched"
  if [ "$cur" = d ]; then task_tap; return; fi
  if [ "$ly" -le 90 ]; then                    # top strip (with the Refresh button): download everything now
    echo "$(date) refresh tapped" >>"$LOG"
    say "Refreshing..."
    fetch; show; return
  fi
  [ -f "$DIR/m$cur.txt" ] || return
  id=$(hit "$DIR/m$cur.txt")
  [ -n "$id" ] || return
  case "$id" in
    habit:*)                                   # tick (or untick) a habit, then redraw the overview
      echo "$(date) tick ${id#habit:}" >>"$LOG"
      say "Saving..."
      act "action=tick&habit=${id#habit:}" && refresh_main
      show ;;
    *) open_task "$id" "$cur" ;;
  esac
}

# What is under the finger in map file $1. Lines: "c id x y r" (circle) or "r id x1 y1 x2 y2" (box).
# Boxes win; for overlapping bubbles the one whose centre is nearest wins.
hit() {
  awk -v x="$lx" -v y="$ly" '
    $1 == "r" && x >= $3 && x <= $5 && y >= $4 && y <= $6 { box = $2 }
    $1 == "c" { dx = x - $3; dy = y - $4; d = dx * dx + dy * dy; if (d <= $5 * $5 && (best == "" || d < bd)) { best = $2; bd = d } }
    END { print (box != "" ? box : best) }' "$1"
}

say() { eips 1 1 " $1 " >/dev/null 2>&1; }

# Send a change to the server (answer must be "ok", "ticked" or "unticked")
act() {
  r=$(curl -s -m 30 "$URL&$1" 2>/dev/null || curl -s -k -m 30 "$URL&$1" 2>/dev/null || wget -q -T 30 -O - "$URL&$1" 2>/dev/null)
  echo "$(date) $1 -> $r" >>"$LOG"
  case "$r" in ok|ticked|unticked) return 0 ;; *) say "Could not save: $r"; sleep 2; return 1 ;; esac
}

# Re-download the overview and bubbles pages and their tap maps (after a change)
refresh_main() {
  for n in 1 2; do
    get "$URL&page=$n&rotate=$ROTATE" "$DIR/t.png" && mv "$DIR/t.png" "$DIR/p$n.png"
    get "$URL&page=$n&format=map" "$DIR/t.txt" && mv "$DIR/t.txt" "$DIR/m$n.txt"
  done
}

# Show task $1's page (and download its button map); $2 = page to return to; $3 = extra (e.g. ask=delete)
open_task() {
  say "Opening..."
  extra=${3:+&$3}
  if get "$URL&task=$1$extra&rotate=$ROTATE" "$DIR/t2.png" && get "$URL&task=$1$extra&format=map" "$DIR/t2.txt"; then
    mv "$DIR/t2.png" "$DIR/pd.png"; mv "$DIR/t2.txt" "$DIR/md.txt"
    echo "$1" >"$DIR/task"; [ -n "$2" ] && echo "$2" >"$DIR/prev"; echo d >"$DIR/cur"; show
  else
    say "No connection"
  fi
}

# A tap on a task page: a button, or the left side to go back
task_tap() {
  b=$(hit "$DIR/md.txt"); tid=$(cat "$DIR/task")
  case "$b" in
    act:complete|act:delyes)
      say "Saving..."
      if act "action=$([ "$b" = act:complete ] && echo complete || echo del)&task=$tid"; then refresh_main; fi
      cat "$DIR/prev" >"$DIR/cur"; show ;;
    act:del)  open_task "$tid" "" "ask=delete" ;;                 # first tap on Delete: ask to confirm
    act:*)    say "Saving..."; act "action=${b#act:}&task=$tid" && refresh_main; open_task "$tid" "" ;;
    *)        if [ "$lx" -lt 1090 ]; then cat "$DIR/prev" >"$DIR/cur"; show; fi ;;   # left side: back
  esac
}

# Watch one input device. Each event is 16 bytes: time (8), type (2), code (2), value (4).
# A key is type 1: value 1 = pressed, 0 = released. Touch (330) and power (116) are ignored.
# A quick press turns the page; holding a page button for 2 seconds or more exits the display.
watch_dev() {
  dev=$1; down=0; tx=-1; ty=-1; touching=0
  # Keep the device open the whole time (opening it fresh for every event loses the events in between)
  exec 3<"$dev"
  while true; do
    set -- $(dd bs=16 count=1 <&3 2>/dev/null | decode)
    [ $# -ge 8 ] || { sleep 1; continue; }
    sec=$(( $1 + $2 * 65536 )); typ=$5; code=$6; val=$7; hi=$8
    # touch screen: remember the finger position, act when the finger lifts
    if [ "$typ" = 3 ]; then
      case "$code" in
        0|53) tx=$val; touching=1 ;;
        1|54) ty=$val; touching=1 ;;
        57) if [ "$val" = 65535 ] && [ "$hi" = 65535 ] && [ "$touching" = 1 ] && [ "$tx" -ge 0 ] && [ "$ty" -ge 0 ]; then
              touching=0; tap "$tx" "$ty"; fi ;;
      esac
      continue
    fi
    [ "$typ" = 1 ] || continue
    if [ "$code" = 330 ]; then
      if [ "$val" = 0 ] && [ "$touching" = 1 ] && [ "$tx" -ge 0 ] && [ "$ty" -ge 0 ]; then touching=0; tap "$tx" "$ty"; fi
      continue
    fi
    case "$code" in 116|325) continue ;; esac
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
    if [ "$cur" = d ]; then cat "$DIR/prev" >"$DIR/cur"; date +%s >"$DIR/touched"; show; continue; fi   # on a task: back
    case "$code" in
      104|193|412) cur=$(( (cur + PAGES - 2) % PAGES + 1 )) ;;   # "back" style keys: previous page
      *)           cur=$(( cur % PAGES + 1 )) ;;               # any other page key: next page
    esac
    echo "$cur" >"$DIR/cur"; date +%s >"$DIR/touched"
    show
  done
}

# ---- pause the Kindle's own screens (so taps and buttons don't reach the library underneath),
#      keep the screen awake and Wi-Fi on. The stop script (or a restart) brings them back. ----
rm -f "$DIR/gui"
if stop lab126_gui >>"$LOG" 2>&1; then echo lab126_gui >"$DIR/gui"
elif stop framework >>"$LOG" 2>&1; then echo framework >"$DIR/gui"
else lipc-set-prop com.lab126.pillow disableEnablePillow disable 2>/dev/null; echo "$(date) could not pause the Kindle screens" >>"$LOG"; fi
sleep 2
lipc-set-prop com.lab126.wifid enable 1 2>/dev/null
lipc-set-prop com.lab126.powerd preventScreenSaver 1 2>/dev/null
lipc-set-prop com.lab126.cmd wirelessEnable 1 2>/dev/null
echo "$(date) starting (Kindle screens paused: $(cat "$DIR/gui" 2>/dev/null || echo no))" >>"$LOG"

eips -c
timer </dev/null >/dev/null 2>&1 &
echo $! >>"$DIR/pids"
for dev in /dev/input/event*; do
  watch_dev "$dev" </dev/null >/dev/null 2>&1 &
  echo $! >>"$DIR/pids"
done
