#!/bin/bash
# Installs focus! so it runs in the background and starts at every login:
#   - focus.js   closes blocked sites and apps (reads config.json)
#   - panel.py   the control panel at http://localhost:47600
# Your settings (config.json) are kept if they already exist.
set -e

LABEL="local.focus.agent"
PANEL_LABEL="local.focus.panel"
DEST="$HOME/Library/Application Support/focus!"
AGENTS="$HOME/Library/LaunchAgents"
PLIST="$AGENTS/$LABEL.plist"
PANEL_PLIST="$AGENTS/$PANEL_LABEL.plist"
HERE="$(cd "$(dirname "$0")" && pwd)"
DOMAIN="gui/$(id -u)"

# Remove the earliest version, which was called Shorts Closer.
launchctl bootout "$DOMAIN/com.shortscloser.agent" 2>/dev/null || true
rm -f "$AGENTS/com.shortscloser.agent.plist"
rm -rf "$HOME/Library/Application Support/ShortsCloser"

mkdir -p "$DEST" "$AGENTS"
cp "$HERE/focus.js" "$DEST/focus.js"
cp "$HERE/panel.py" "$DEST/panel.py"
cp "$HERE/panel.html" "$DEST/panel.html"
if [ -f "$DEST/config.json" ]; then
  echo "Settings: kept your existing settings."
else
  cp "$HERE/default-config.json" "$DEST/config.json"
  echo "Settings: started from the rules you had."
fi

# The control panel needs Python 3. Look in the usual places.
PY="${FOCUS_PYTHON:-}"
if [ -z "$PY" ]; then
  for c in /Library/Frameworks/Python.framework/Versions/Current/bin/python3 \
           /Library/Frameworks/Python.framework/Versions/3.*/bin/python3 \
           /usr/local/bin/python3 /opt/homebrew/bin/python3; do
    if [ -x "$c" ]; then PY="$c"; break; fi
  done
fi
# Apple's own python3 only works once the developer tools are installed;
# running it without them would pop up an install window.
if [ -z "$PY" ] && [ -x /usr/bin/python3 ] && /usr/bin/xcode-select -p >/dev/null 2>&1; then
  PY=/usr/bin/python3
fi
if [ -n "$PY" ] && ! "$PY" -c 'import http.server, plistlib, secrets' 2>/dev/null; then
  echo "Python at $PY did not work."
  PY=""
fi

cat > "$PLIST" <<PLIST_END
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
PLIST_END

launchctl bootout "$DOMAIN/$PANEL_LABEL" 2>/dev/null || true
launchctl bootout "$DOMAIN/$LABEL" 2>/dev/null || true
sleep 1
launchctl bootstrap "$DOMAIN" "$PLIST"

if [ -n "$PY" ]; then
  cat > "$PANEL_PLIST" <<PLIST_END
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$PANEL_LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$PY</string>
    <string>-u</string>
    <string>$DEST/panel.py</string>
  </array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardErrorPath</key><string>$DEST/panel-error.log</string>
</dict>
</plist>
PLIST_END
  launchctl bootstrap "$DOMAIN" "$PANEL_PLIST"
  echo "Control panel: http://localhost:47600 (using $PY)"
else
  rm -f "$PANEL_PLIST"
  echo "CONTROL PANEL NOT INSTALLED: no working Python 3 was found."
fi

echo ""
echo "focus! is installed and running."
echo "If your Mac asks to let \"osascript\" control Safari or Chrome,"
echo "click OK / Allow."
