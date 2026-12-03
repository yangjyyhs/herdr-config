#!/bin/sh
# Builds ~/Applications/Herdr Notify.app from notify.applescript (with Herdr's icon, no Dock icon).
# The mod runs it by itself the first time it needs it.
cd "$(dirname "$0")" || exit 1
APP="$HOME/Applications/Herdr Notify.app"
mkdir -p "$HOME/Applications" && rm -rf "$APP" && osacompile -o "$APP" notify.applescript || exit 1
icon=$(ls /Applications/Herdr.app/Contents/Resources/*.icns 2>/dev/null | head -1)
[ -n "$icon" ] && cp "$icon" "$APP/Contents/Resources/applet.icns" && rm -f "$APP/Contents/Resources/Assets.car" && \
  /usr/libexec/PlistBuddy -c "Delete :CFBundleIconName" "$APP/Contents/Info.plist" 2>/dev/null
/usr/libexec/PlistBuddy -c "Add :LSUIElement bool true" "$APP/Contents/Info.plist" 2>/dev/null
/usr/libexec/PlistBuddy -c "Set :CFBundleIdentifier dev.herdr.notify" "$APP/Contents/Info.plist" 2>/dev/null || \
  /usr/libexec/PlistBuddy -c "Add :CFBundleIdentifier string dev.herdr.notify" "$APP/Contents/Info.plist"
codesign --force --deep -s - "$APP" 2>/dev/null
touch "$APP"; echo "$APP"
