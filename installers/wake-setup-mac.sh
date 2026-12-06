#!/bin/bash
set -euo pipefail
if [ "$(uname)" != "Darwin" ]; then echo "Wake scheduling is only available on macOS."; exit 1; fi
ME="$(id -un)"
TMP="$(mktemp)"
cat > "$TMP" <<SUDOERS
# AutoClaude: lets the agent schedule and cancel Mac wake-ups without a password prompt
$ME ALL=(root) NOPASSWD: /usr/bin/pmset schedule wake *, /usr/bin/pmset schedule cancel wake *
SUDOERS
echo "AutoClaude needs your password once to be allowed to schedule wake-ups (pmset schedule wake only)."
if ! sudo /usr/sbin/visudo -cf "$TMP" >/dev/null; then echo "Generated rule failed validation; nothing changed."; rm -f "$TMP"; exit 1; fi
sudo install -m 440 -o root -g wheel "$TMP" /etc/sudoers.d/autoclaude
rm -f "$TMP"
if sudo -n -l /usr/bin/pmset schedule wake "01/01/30 00:00:00" autoclaude >/dev/null 2>&1; then
  echo "Done. The Mac will now wake itself a couple of minutes before each scheduled send."
else
  echo "The rule was installed but could not be verified. Check: sudo -n -l"
  exit 1
fi