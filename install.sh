#!/bin/bash
# Installs focus! so it runs in the background and starts at every login.
set -e

LABEL="local.focus.agent"
DEST="$HOME/Library/Application Support/focus!"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="gui/$(id -u)"

# Remove the earlier version, which was called Shorts Closer.
launchctl bootout "$DOMAIN/com.shortscloser.agent" 2>/dev/null || true
rm -f "$HOME/Library/LaunchAgents/com.shortscloser.agent.plist"
rm -rf "$HOME/Library/Application Support/ShortsCloser"

mkdir -p "$DEST" "$HOME/Library/LaunchAgents"
cp "$HERE/focus.js" "$DEST/focus.js"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>/usr/bin/osascript</string>
    <string>-l</string>
    <string>JavaScript</string>
    <string>$DEST/focus.js</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$DEST/error.log</string>
</dict>
</plist>
EOF

launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "$DOMAIN" "$PLIST"

echo ""
echo "focus! is installed and running."
echo "If your Mac asks to let \"osascript\" control Safari or Chrome,"
echo "click OK / Allow."
