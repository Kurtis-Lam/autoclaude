#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"

if [ "$(uname)" = "Darwin" ] && ! java -version 2>&1 | grep -q 'version "21'; then
  J21="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  if [ -z "$J21" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
    J21="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
  fi
  if [ -n "$J21" ]; then export JAVA_HOME="$J21"; export PATH="$JAVA_HOME/bin:$PATH"; fi
fi

PROPS="$(java -XshowSettings:properties -version 2>&1)"
JV="$(printf '%s\n' "$PROPS" | awk -F'= ' '/java.specification.version/{print $2}' | cut -d. -f1)"
JH="$(printf '%s\n' "$PROPS" | awk -F'= ' '/^ *java.home/{print $2}')"
if [ -z "$JV" ] || [ "$JV" -lt 21 ]; then
  echo "JDK 21 or newer is required (found: ${JV:-none})."
  exit 1
fi
export JAVA_HOME="$JH"
echo "Using Java $JV at $JH"

npm install --no-audit --no-fund
[ -d android ] || npx cap add android
node scripts/patch-android.js
npx cap sync android
(cd android && ./gradlew --stop >/dev/null 2>&1 || true)
(cd android && ./gradlew -Dorg.gradle.java.home="$JH" -I ../gradle-mirror.gradle assembleDebug)
cp android/app/build/outputs/apk/debug/app-debug.apk ../AutoClaude.apk
echo "Done: $(cd .. && pwd)/AutoClaude.apk"