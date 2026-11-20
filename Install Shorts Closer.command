#!/bin/bash
# Double-click to install Shorts Closer. Runs install.sh and saves a log next to it.
HERE="$(cd "$(dirname "$0")" && pwd)"
LOG="$HERE/install-log.txt"
{
  bash "$HERE/install.sh"
  echo "install exit code: $?"
  sleep 3
  echo "--- agent status ---"
  launchctl print "gui/$(id -u)/com.shortscloser.agent" 2>&1 | grep -E "state =|pid =|last exit code|Could not find"
  echo "--- error log ---"
  cat "$HOME/Library/Application Support/ShortsCloser/error.log" 2>/dev/null
  echo "--- done ---"
} 2>&1 | tee "$LOG"
