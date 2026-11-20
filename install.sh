#!/bin/bash
# Installs Shorts Closer so it runs in the background and starts at every login.
set -e

LABEL="com.shortscloser.agent"
DEST="$HOME/Library/Application Support/ShortsCloser"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
HERE="$(cd "$(dirname "$0")" && pwd)"

mkdir -p "$DEST" "$HOME/Library/LaunchAgents"
cp "$HERE/shorts-closer.js" "$DEST/shorts-closer.js"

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
    <string>$DEST/shorts-closer.js</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$DEST/error.log</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
sleep 1
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo ""
echo "Shorts Closer is installed and running."
echo "The first time it sees Safari or Chrome open, your Mac will ask to let"
echo "\"osascript\" control that browser. Click OK / Allow."
