#!/bin/bash
if [ "$(uname)" != "Darwin" ]; then echo "macOS only."; exit 1; fi

SRC="$(cd "$(dirname "$0")/.." && pwd)/extension"
EXT="$HOME/.autoclaude/extension"
CHROME_DIR="${AUTOCLAUDE_CHROME_DIR:-$HOME/Library/Application Support/Google/Chrome}"
NAME="AutoClaude Helper"

if ! command -v node >/dev/null 2>&1; then echo "Node.js is required."; exit 1; fi
if [ ! -f "$SRC/manifest.json" ]; then echo "Extension source not found at $SRC"; exit 1; fi
if [ ! -d "$CHROME_DIR" ]; then echo "Chrome data folder not found: $CHROME_DIR"; exit 1; fi

HAVE_AX=1
if ! osascript -e 'tell application "System Events" to tell process "Finder" to get name of menu bar item 1 of menu bar 1' >/dev/null 2>&1; then
  HAVE_AX=0
  echo "Terminal lacks Accessibility permission, so Load unpacked will be a manual step."
  echo "To automate it: System Settings > Privacy & Security > Accessibility > enable your terminal app, quit and reopen the terminal, then run this again."
  open "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
fi

mkdir -p "$EXT"
rsync -a --delete "$SRC/" "$EXT/"
echo "Synced extension to $EXT"

JS_INFO='(function(){window.__ac=null;chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},function(){chrome.developerPrivate.getExtensionsInfo({includeDisabled:true,includeTerminated:false},function(l){window.__ac=JSON.stringify(l.filter(function(e){return e.name==="AutoClaude Helper"}).map(function(e){return {id:e.id,state:e.state}}))})});return "started"})()'
JS_FOCUS='(function(){try{var t=document.querySelector("extensions-manager").shadowRoot.querySelector("extensions-toolbar");var b=t.shadowRoot.querySelector("#loadUnpacked");b.focus();return t.shadowRoot.activeElement===b?"focused":"notfocused"}catch(e){return "err "+e}})()'

JS_LOAD='(function(){chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},function(){chrome.developerPrivate.loadUnpacked({failQuietly:true,populateError:true},function(){})});return "started"})()'

WID=""

cjs() {
osascript - "$1" "$WID" 2>&1 <<'AS'
on run argv
  tell application "Google Chrome" to return (execute (active tab of window id (item 2 of argv as integer)) javascript (item 1 of argv))
end run
AS
}

active_url() {
  [ -n "$WID" ] || return 0
  osascript -e "tell application \"Google Chrome\" to return URL of active tab of window id $WID" 2>/dev/null
}

set_url() {
  [ -n "$WID" ] || return 0
  osascript -e "tell application \"Google Chrome\" to set URL of active tab of window id $WID to \"chrome://extensions\"" >/dev/null 2>&1
}

chrome_ids() {
osascript 2>/dev/null <<'AS' | tr '\n' ' '
if application "Google Chrome" is running then
  tell application "Google Chrome"
    set o to ""
    repeat with w in windows
      set o to o & (id of w) & " "
    end repeat
    return o
  end tell
end if
return ""
AS
}

open_profile_window() {
  local dir="$1" before id i
  WID=""
  before=" $(chrome_ids) "
  open -na "Google Chrome" --args --profile-directory="$dir" --new-window chrome://extensions
  for i in $(seq 1 40); do
    sleep 0.5
    for id in $(chrome_ids); do
      case "$before" in
        *" $id "*) ;;
        *) WID="$id"; return 0 ;;
      esac
    done
  done
  return 1
}

automation_hint() {
  local err
  err=$(osascript -e 'tell application "Google Chrome" to count windows' 2>&1 >/dev/null)
  case "$err" in
    *-1743*|*"not allowed"*|*"Not authorized"*)
      echo "  Your terminal is not allowed to control Google Chrome."
      echo "  System Settings > Privacy & Security > Automation > enable Google Chrome under your terminal app, then run this again."
      open "x-apple.systempreferences:com.apple.preference.security?Privacy_Automation" ;;
    "") ;;
    *) echo "  AppleScript error: $err" ;;
  esac
}

wait_tab() {
  local i u
  for i in $(seq 1 30); do
    sleep 0.5
    u=$(active_url)
    case "$u" in chrome://extensions*) return 0 ;; esac
    if [ $((i % 8)) -eq 4 ]; then set_url; fi
  done
  return 1
}

close_win() {
  case "$(active_url)" in
    chrome://extensions*) osascript -e "tell application \"Google Chrome\" to close window id $WID" >/dev/null 2>&1 ;;
  esac
}

ensure_js() {
  local out
  out=$(cjs '1+1')
  [ "$out" = "2" ] && return 0
  osascript >/dev/null 2>&1 <<'AS'
tell application "Google Chrome" to activate
delay 0.6
tell application "System Events" to tell process "Google Chrome"
  set mi to menu item "Allow JavaScript from Apple Events" of menu 1 of menu item "Developer" of menu 1 of menu bar item "View" of menu bar 1
  if (value of attribute "AXMenuItemMarkChar" of mi) is missing value then click mi
end tell
AS
  sleep 1
  out=$(cjs '1+1')
  [ "$out" = "2" ]
}

get_state() {
  local out i
  out=$(cjs "$JS_INFO")
  case "$out" in started) ;; *) echo "ERR:$out"; return ;; esac
  for i in $(seq 1 24); do
    sleep 0.5
    out=$(cjs 'String(window.__ac)')
    if [ "$out" != "null" ]; then echo "$out"; return; fi
  done
  echo "ERR:timeout"
}

focus_load_button() {
  local i out
  for i in 1 2 3 4 5 6; do
    out=$(cjs "$JS_FOCUS")
    [ "$out" = "focused" ] && return 0
    sleep 1
  done
  return 1
}

press_load_unpacked() {
osascript - "$EXT" "$WID" >/dev/null 2>&1 <<'AS'
on run argv
  set p to item 1 of argv
  tell application "Google Chrome"
    activate
    set index of window id (item 2 of argv as integer) to 1
  end tell
  delay 0.8
  tell application "System Events"
    key code 36
    delay 1.8
    keystroke "g" using {command down, shift down}
    delay 1
    keystroke p
    delay 0.7
    key code 36
    delay 1.2
    key code 36
  end tell
end run
AS
}

manual_step() {
  local out i st
  printf '%s' "$EXT" | pbcopy
  out=$(cjs "$JS_LOAD")
  if [ "$out" = "started" ]; then
    echo "  Developer mode is on and the Load unpacked dialog is open."
    echo "  Press Cmd+Shift+G, paste (path is in your clipboard), Enter, Enter. Waiting for the install..."
    for i in $(seq 1 90); do
      sleep 2
      st=$(get_state)
      case "$st" in *'"id"'*) return 0 ;; esac
    done
    echo "  Timed out waiting for the install."
    return 0
  fi
  echo "  Automation unavailable here. In the open window: turn on Developer mode, click Load unpacked,"
  echo "  press Cmd+Shift+G, paste (path is in your clipboard), Enter, Enter."
  read -r -p "  Press Enter when done: " _
}

PROFILES=()
while IFS= read -r line; do PROFILES+=("$line"); done < <(node -e '
const fs=require("fs"),p=require("path");const d=process.argv[1];const want=process.argv.slice(2);
let c={};try{c=JSON.parse(fs.readFileSync(p.join(d,"Local State"),"utf8")).profile.info_cache||{}}catch(e){}
const s=new Set(Object.keys(c));
for(const n of fs.readdirSync(d))if(n==="Default"||/^Profile \d+$/.test(n))s.add(n);
for(const n of [...s].sort())if(fs.existsSync(p.join(d,n))&&(!want.length||want.includes(n)))console.log(n+"\t"+((c[n]||{}).name||n));
' "$CHROME_DIR" "$@")

if [ "${#PROFILES[@]}" -eq 0 ]; then echo "No Chrome profiles found."; exit 1; fi

RESULTS=()
for entry in "${PROFILES[@]}"; do
  dir="${entry%%$'\t'*}"
  label="${entry#*$'\t'}"
  echo "== $label ($dir)"
  if ! open_profile_window "$dir"; then
    automation_hint
    RESULTS+=("$label: could not find the new Chrome window")
    continue
  fi
  if ! wait_tab; then
    automation_hint
    RESULTS+=("$label: could not open chrome://extensions")
    close_win
    continue
  fi

  if ! ensure_js; then
    manual_step
    RESULTS+=("$label: manual")
    close_win
    continue
  fi

  st=$(get_state)
  case "$st" in
    ERR:*)
      manual_step
      RESULTS+=("$label: manual")
      close_win
      continue
      ;;
  esac

  if [ "$st" = "[]" ]; then
    echo "  not installed, adding"
    if [ "$HAVE_AX" = "1" ] && focus_load_button && press_load_unpacked; then
      sleep 2
      st=$(get_state)
    else
      manual_step
      st=$(get_state)
    fi
    case "$st" in
      *'"id"'*) RESULTS+=("$label: installed") ;;
      *) RESULTS+=("$label: NOT installed") ;;
    esac
  else
    id=$(printf '%s' "$st" | sed -n 's/.*"id":"\([a-p]*\)".*/\1/p')
    cjs "chrome.developerPrivate.reload(\"$id\",{failQuietly:true},function(){});\"ok\"" >/dev/null
    sleep 1
    case "$st" in
      *DISABLED*) RESULTS+=("$label: reloaded but DISABLED, enable it in chrome://extensions") ;;
      *) RESULTS+=("$label: reloaded") ;;
    esac
  fi
  close_win
done

echo
echo "Summary"
for r in "${RESULTS[@]}"; do echo "  $r"; done