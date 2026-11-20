#!/bin/bash
# Stops focus! and removes it.
LABEL="local.focus.agent"
DOMAIN="gui/$(id -u)"

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$HOME/Library/Application Support/focus!"

# Also remove the earlier version, which was called Shorts Closer.
launchctl bootout "$DOMAIN/com.shortscloser.agent" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.shortscloser.agent.plist"
rm -rf "$HOME/Library/Application Support/ShortsCloser"

echo "focus! has been removed."
