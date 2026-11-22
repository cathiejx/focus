#!/bin/bash
# Double-click to install focus!. Runs install.sh, checks the result,
# sends one test notification, and saves a log next to this file.
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$HERE/install-log.txt"
DOMAIN="gui/$(id -u)"
APPDIR="$HOME/Library/Application Support/focus!"
{
  date
  bash "$HERE/install.sh"
  echo "install exit code: $?"
  sleep 3
  echo "--- agent status ---"
  launchctl print "$DOMAIN/local.focus.agent" 2>&1 | grep -E "state =|pid =|last exit code|Could not find"
  echo "--- running copies (should be exactly one, running focus.js) ---"
  pgrep -fl "osascript -l JavaScript"
  echo "--- leftovers from the old Shorts Closer name (should be none) ---"
  launchctl print "$DOMAIN/com.shortscloser.agent" 2>&1 | grep -E "state =|pid ="
  ls -d "$HOME/Library/Application Support/ShortsCloser" "$HOME/Library/LaunchAgents/com.shortscloser.agent.plist" 2>/dev/null
  echo "--- app processes focus would quit (blank if none are open) ---"
  pgrep -lx Signal
  pgrep -lx Messages
  echo "--- script check (no notification) ---"
  /usr/bin/osascript -l JavaScript "$APPDIR/focus.js" test
  echo "check exit code: $?"
  echo "--- time used today, as saved by focus (should not be blank) ---"
  cat "$APPDIR/usage.json" 2>/dev/null || echo "(not saved yet)"
  echo
  echo "--- error log ---"
  cat "$APPDIR/error.log" 2>/dev/null
  echo "--- done ---"
} 2>&1 | tee "$LOG"
