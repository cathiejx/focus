#!/bin/bash
# Stops focus! and its control panel and removes them, settings included.
DOMAIN="gui/$(id -u)"
AGENTS="$HOME/Library/LaunchAgents"

for LABEL in local.focus.panel local.focus.agent com.shortscloser.agent; do
  launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
  rm -f "$AGENTS/$LABEL.plist"
done
rm -rf "$HOME/Library/Application Support/focus!"
rm -rf "$HOME/Library/Application Support/ShortsCloser"
echo "focus! has been removed."
