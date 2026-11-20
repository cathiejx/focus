#!/bin/bash
# Stops Shorts Closer and removes it.
LABEL="com.shortscloser.agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST"
rm -rf "$HOME/Library/Application Support/ShortsCloser"
echo "Shorts Closer has been removed."
