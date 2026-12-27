#!/bin/bash
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
BASE="$HOME/.autoclaude"
APP="$BASE/app"
LABEL="com.autoclaude.agent"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
UIDN="$(id -u)"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 18 or newer is required. Install it with: brew install node   (or from https://nodejs.org)"
  exit 1
fi
NODE_BIN="$(command -v node)"
MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
if [ "$MAJOR" -lt 18 ]; then echo "Node.js $MAJOR is too old; need 18+."; exit 1; fi

mkdir -p "$BASE/bin" "$BASE/logs" "$HOME/Library/LaunchAgents"
rm -rf "$APP" "$BASE/extension"
mkdir -p "$APP"
cp -R "$SRC/agent/." "$APP/"
cp -R "$SRC/extension" "$BASE/extension"
cp "$SRC/installers/uninstall-mac.sh" "$BASE/uninstall.sh"
chmod 755 "$BASE/uninstall.sh"
cp "$SRC/installers/wake-setup-mac.sh" "$BASE/wake-setup.sh"
chmod 755 "$BASE/wake-setup.sh"
rm -rf "$APP/node_modules" "$APP/test"
(cd "$APP" && npm install --omit=dev --no-audit --no-fund)

cat > "$BASE/bin/autoclaude" <<LAUNCH
#!/bin/bash
exec "$NODE_BIN" "$APP/bin/autoclaude.js" "\$@"
LAUNCH
chmod 755 "$BASE/bin/autoclaude"

if [ -w /usr/local/bin ]; then
  ln -sf "$BASE/bin/autoclaude" /usr/local/bin/autoclaude
  LINKED="/usr/local/bin/autoclaude"
else
  mkdir -p "$HOME/.local/bin"
  ln -sf "$BASE/bin/autoclaude" "$HOME/.local/bin/autoclaude"
  LINKED="$HOME/.local/bin/autoclaude"
fi

cat > "$PLIST" <<PL
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>$LABEL</string>
<key>ProgramArguments</key><array><string>$NODE_BIN</string><string>$APP/bin/autoclaude.js</string><string>run</string></array>
<key>RunAtLoad</key><true/>
<key>KeepAlive</key><true/>
<key>StandardOutPath</key><string>$BASE/logs/agent.log</string>
<key>StandardErrorPath</key><string>$BASE/logs/agent.log</string>
</dict></plist>
PL

launchctl bootout "gui/$UIDN" "$PLIST" 2>/dev/null || true
launchctl bootstrap "gui/$UIDN" "$PLIST"
sleep 2

echo
echo "AutoClaude wakes the Mac a couple of minutes before each scheduled send, runs it, then puts the Mac back to sleep."
read -r -p "Allow that now? Your password is asked once. [Y/n] " ANS || ANS=n
case "${ANS:-Y}" in
  [nN]*) echo "Skipped. Run later: autoclaude wake-setup" ;;
  *) bash "$BASE/wake-setup.sh" || echo "Wake setup did not finish. Run later: autoclaude wake-setup" ;;
esac

echo
echo "AutoClaude installed. Command: $LINKED"
LINKED_DIR="$(dirname "$LINKED")"
case ":$PATH:" in
  *":$LINKED_DIR:"*) ;;
  *)
    if [ "$LINKED_DIR" = "$HOME/.local/bin" ]; then
      case "${SHELL:-}" in
        */bash) RC_FILE="$HOME/.bash_profile" ;;
        *)      RC_FILE="$HOME/.zshrc" ;;
      esac
      touch "$RC_FILE"
      if ! grep -qsF '.local/bin' "$RC_FILE"; then
        printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$RC_FILE"
        echo "Added ~/.local/bin to PATH in $RC_FILE. Run 'source $RC_FILE' or open a new terminal to use 'autoclaude'."
      else
        echo "Found .local/bin in $RC_FILE. Run 'source $RC_FILE' or open a new terminal to use 'autoclaude'."
      fi
    else
      echo "Add $LINKED_DIR to your PATH, or run $BASE/bin/autoclaude"
    fi
    ;;
esac
echo
echo "Chrome helper extension folder (load it in EVERY Chrome profile, see README):"
echo "  $BASE/extension"
echo
"$BASE/bin/autoclaude" qr
"$BASE/bin/autoclaude" profiles || true