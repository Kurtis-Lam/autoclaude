#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
KS="$HOME/.android/debug.keystore"
if [ ! -f "$KS" ]; then
  echo "No $KS found. Run ./build-apk.sh once on this computer, then try again."
  exit 1
fi
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1; then
  base64 < "$KS" | gh secret set ANDROID_KEYSTORE_BASE64
  echo "Signing key saved to the GitHub secret ANDROID_KEYSTORE_BASE64."
else
  base64 < "$KS" | tr -d '\n' | pbcopy
  echo "Signing key copied to the clipboard."
  echo "On GitHub open the repo, then Settings > Secrets and variables > Actions > New repository secret."
  echo "Name: ANDROID_KEYSTORE_BASE64   Value: paste"
fi