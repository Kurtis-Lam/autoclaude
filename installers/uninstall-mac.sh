#!/bin/bash
LABEL="com.autoclaude.agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
"$HOME/.autoclaude/bin/autoclaude" wake-clear 2>/dev/null || true
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
rm -f "$PLIST" /usr/local/bin/autoclaude "$HOME/.local/bin/autoclaude"
sudo -n /usr/bin/pmset -a disablesleep 0 2>/dev/null || true
[ -f /etc/sudoers.d/autoclaude ] && { echo "Removing the wake-up permission (asks for your password)."; sudo rm -f /etc/sudoers.d/autoclaude || true; }
rm -f "$HOME/.autoclaude/wake-setup.sh"
rm -rf "$HOME/.autoclaude/app" "$HOME/.autoclaude/bin" "$HOME/.autoclaude/extension"
echo "AutoClaude agent removed. Your device ID and settings remain in ~/.autoclaude/data.json"
echo "Delete the folder ~/.autoclaude to remove them too, and remove the extension in chrome://extensions."