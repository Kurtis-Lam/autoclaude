#!/bin/bash
set -u
BASE="$HOME/.autoclaude"
STATE="$BASE/state"
RUN="$BASE/morning_hi.sh"
RUN_TIME_HKT="06:00"
LEAD_SEC=180
WINDOW_SEC=10800
MAX_ATTEMPTS=3
RETRY_GAP=600
[ -f "$BASE/config.env" ] && . "$BASE/config.env"
[[ "$RUN_TIME_HKT" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] || exit 0
[ -f "$STATE/schedule" ] || exit 0
[ -e "$STATE/stopped" ] && exit 0
read -r START_DATE REMAINING < "$STATE/schedule"
[[ "$REMAINING" =~ ^[0-9]+$ ]] || exit 0
[ "$REMAINING" -gt 0 ] || exit 0
TODAY=$(TZ=Asia/Hong_Kong date +%Y-%m-%d)
[[ "$TODAY" < "$START_DATE" ]] && exit 0
[ -e "$STATE/done-$TODAY" ] && exit 0
TARGET_SEC=$((10#${RUN_TIME_HKT%%:*} * 3600 + 10#${RUN_TIME_HKT#*:} * 60))
now=$(TZ=Asia/Hong_Kong date +%H:%M:%S); h=${now%%:*}; rest=${now#*:}; m=${rest%%:*}; sec=${rest#*:}
CURRENT=$((10#$h*3600 + 10#$m*60 + 10#$sec)); diff=$((TARGET_SEC-CURRENT))
[ "$diff" -gt "$LEAD_SEC" ] && exit 0
[ "$diff" -lt $((0-WINDOW_SEC)) ] && exit 0
mkdir "$STATE/scheduler.lock" 2>/dev/null || exit 0
trap 'rmdir "$STATE/scheduler.lock" 2>/dev/null' EXIT
if [ "$diff" -gt 0 ]; then sleep "$diff"; fi
[ -e "$STATE/stopped" ] && exit 0
[ -e "$STATE/done-$TODAY" ] && exit 0
# Consume this scheduled day when the run is launched, preventing endless retries.
touch "$STATE/done-$TODAY" "$STATE/scheduled"
remaining=$((REMAINING-1))
if [ "$remaining" -gt 0 ]; then
  echo "$START_DATE $remaining" > "$STATE/schedule.tmp" && mv "$STATE/schedule.tmp" "$STATE/schedule"
else
  rm -f "$STATE/schedule"
fi
"$RUN" >> "$HOME/Library/Logs/AutoClaude/run.log" 2>&1 &
