#!/bin/bash
LABEL="com.autoclaude.agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST" /usr/local/bin/autoclaude "$HOME/.local/bin/autoclaude"
rm -rf "$HOME/.autoclaude/app" "$HOME/.autoclaude/bin" "$HOME/.autoclaude/extension"
echo "AutoClaude agent removed. Your device ID and settings remain in ~/.autoclaude/data.json"
echo "Delete the folder ~/.autoclaude to remove them too, and remove the extension in chrome://extensions."
