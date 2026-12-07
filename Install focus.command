#!/bin/bash
# Double-click to install focus!. Runs install.sh, checks the result,
# and saves a log next to this file.
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$HERE/install-log.txt"
DOMAIN="gui/$(id -u)"
APPDIR="$HOME/Library/Application Support/focus!"
{
  date
  bash "$HERE/install.sh"
  echo "install exit code: $?"
  sleep 5
  echo "--- background items (each should say running) ---"
  for L in local.focus.agent local.focus.panel; do
    echo "$L: $(launchctl print "$DOMAIN/$L" 2>&1 | grep -E "^[[:space:]]*state =|Could not find" | head -1 | sed 's/^[[:space:]]*//')"
  done
  echo "--- running copies (one focus.js, one panel.py) ---"
  pgrep -fl "osascript -l JavaScript"
  pgrep -fl "panel.py"
  echo "--- focus reads the settings ---"
  /usr/bin/osascript -l JavaScript "$APPDIR/focus.js" check
  echo "--- app-finding self-test (each should print one line naming the app) ---"
  pgrep -fl '/Finder\.app/Contents/MacOS/' | head -1
  pgrep -afl '/Terminal\.app/Contents/MacOS/' | head -1
  echo "wrong name finds nothing: [$(pgrep -fl '/Finde\.app/Contents/MacOS/' | head -1)]"
  echo "--- control panel answers (page, then state; 200 = ok) ---"
  curl -s -m 5 -o /dev/null -w "page: %{http_code}\n" http://127.0.0.1:47600/
  curl -s -m 5 -o /dev/null -w "state: %{http_code}\n" http://127.0.0.1:47600/api/state
  curl -s -m 5 -o /dev/null -w "outsider (should be 403): %{http_code}\n" -H "Host: example.com" http://127.0.0.1:47600/api/state
  curl -s -m 5 -o /dev/null -w "change without the page's code (should be 403): %{http_code}\n" -X POST -H "Content-Type: application/json" -d '{"rules":[]}' http://127.0.0.1:47600/api/config
  curl -s -m 5 http://127.0.0.1:47600/api/apps | head -c 220; echo
  echo "--- what focus reports now ---"
  head -c 1500 "$APPDIR/status.json" 2>/dev/null || echo "(no status yet)"
  echo
  echo "--- time used today, as saved by focus ---"
  head -c 800 "$APPDIR/usage.json" 2>/dev/null || echo "(not saved yet)"
  echo
  echo "--- error logs (should be empty) ---"
  cat "$APPDIR/error.log" 2>/dev/null | tail -5
  cat "$APPDIR/panel-error.log" 2>/dev/null | tail -5
  echo "--- done ---"
} 2>&1 | tee "$LOG"
