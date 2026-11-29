#!/bin/bash
BASE="$HOME/.autoclaude"
STATE="$BASE/state"
LOGDIR="$HOME/Library/Logs/AutoClaude"
LOG="$LOGDIR/run.log"
CHROME_DIR="$HOME/Library/Application Support/Google/Chrome"
mkdir -p "$STATE" "$LOGDIR"

if [ -e "$STATE/stopped" ]; then
  printf "Automation is stopped. Run: autoclaude start\\n"
  exit 0
fi

PROFILES="auto"
MODEL_NAME="Haiku 5.5"
EFFORT_NAME="Low"
MESSAGE="hi"
VPN_APP="ProtonVPN"
VPN_REQUIRED=1
REQUIRE_EFFORT=0
CLOSE_WINDOW=0
CLAUDE_URL="https://claude.ai/new"
PAGE_TIMEOUT=60
[ -f "$BASE/config.env" ] && . "$BASE/config.env"

NAME_JS=$(printf '%s' "$MODEL_NAME" | tr -d '"\\')
EFFORT_JS=$(printf '%s' "$EFFORT_NAME" | tr -d '"\\')
MSG_JS=$(printf '%s' "$MESSAGE" | tr -d '"\\')

log() {
  local line
  line="$(date '+%Y-%m-%d %H:%M:%S') $*"
  printf '%s\n' "$line" >> "$LOG"
  if [ -t 1 ]; then printf '%s\n' "$line"; fi
}
notify() {
  printf '%s\n' "$1" > "$STATE/last_message"
  log "result: $1"
}

log "launched"

LOCK="$STATE/run.lock"
if ! mkdir "$LOCK" 2>/dev/null; then
  age=$(( $(date +%s) - $(stat -f %m "$LOCK" 2>/dev/null || echo 0) ))
  if [ "$age" -lt 2400 ]; then
    log "another run is in progress, exiting"
    exit 0
  fi
  rm -rf "$LOCK"
  mkdir "$LOCK" 2>/dev/null || exit 0
fi
cleanup() {
  rm -f "$STATE/run.pid"
  rmdir "$LOCK" 2>/dev/null
}
trap cleanup EXIT
trap 'log "stop requested"; exit 130' INT TERM
echo $$ > "$STATE/run.pid"

SCHEDULED=0
if [ -e "$STATE/scheduled" ]; then
  SCHEDULED=1
  rm -f "$STATE/scheduled"
fi
TODAY=$(TZ=Asia/Hong_Kong date +%Y-%m-%d)
if [ "$SCHEDULED" = 1 ]; then
  n=$(cat "$STATE/attempts-$TODAY" 2>/dev/null || echo 0)
  echo $((n + 1)) > "$STATE/attempts-$TODAY"
  date +%s > "$STATE/last-attempt"
fi
find "$STATE" -type f \( -name 'attempts-*' -o -name 'done-*' -o -name 'ok-*' \) -mtime +7 -delete 2>/dev/null

caffeinate -disu -w $$ >/dev/null 2>&1 &

wait_net() {
  local i=0
  while [ "$i" -lt 60 ]; do
    curl -s -m 5 -o /dev/null https://captive.apple.com && return 0
    sleep 2
    i=$((i + 1))
  done
  return 1
}

vpn_up() {
  if scutil --nc list 2>/dev/null | grep -i proton | grep -q '(Connected)'; then
    return 0
  fi
  local ifc
  ifc=$(route -n get 1.1.1.1 2>/dev/null | awk '/interface:/{print $2}')
  case "$ifc" in
    utun*|ipsec*|ppp*) return 0 ;;
  esac
  return 1
}

resolve_vpn_app() {
  local n
  for n in "$VPN_APP" "ProtonVPN" "Proton VPN"; do
    if [ -d "/Applications/$n.app" ] || [ -d "$HOME/Applications/$n.app" ]; then
      printf '%s' "$n"
      return 0
    fi
  done
  return 1
}

vpn_click() {
  osascript - "$VPN_NAME" <<'EOF' 2>>"$LOG"
on run argv
	set appName to item 1 of argv
	tell application "System Events"
		if not (exists process appName) then return "noprocess"
		tell process appName
			set frontmost to true
			repeat 15 times
				if (count of windows) > 0 then exit repeat
				delay 1
			end repeat
			if (count of windows) is 0 then return "nowindow"
			set quickBtn to missing value
			set exactBtn to missing value
			set seen to ""
			repeat with e in (entire contents of window 1)
				try
					if class of e is button then
						set n to ""
						try
							set n to (name of e) as text
						end try
						if n is "" then
							try
								set n to (description of e) as text
							end try
						end if
						set seen to seen & n & " | "
						if n contains "Disconnect" then return "already"
						if n contains "Quick Connect" and quickBtn is missing value then set quickBtn to e
						if n is "Connect" and exactBtn is missing value then set exactBtn to e
					end if
				end try
			end repeat
			if quickBtn is not missing value then
				click quickBtn
				return "clicked-quick"
			end if
			if exactBtn is not missing value then
				click exactBtn
				return "clicked-exact"
			end if
			if (length of seen) > 600 then set seen to text 1 thru 600 of seen
			return "nobutton, buttons seen: " & seen
		end tell
	end tell
	return "nobutton"
end run
EOF
}

ensure_vpn() {
  if vpn_up; then
    log "vpn already connected"
    return 0
  fi
  VPN_NAME=$(resolve_vpn_app) || { log "Proton VPN app not found in /Applications (tried: $VPN_APP, ProtonVPN, Proton VPN)"; return 1; }
  log "vpn app: $VPN_NAME"
  open -a "$VPN_NAME" 2>>"$LOG" || { log "cannot open $VPN_NAME"; return 1; }
  local try=0 r w
  while [ "$try" -lt 3 ]; do
    try=$((try + 1))
    sleep 8
    if vpn_up; then return 0; fi
    open -a "$VPN_NAME" 2>>"$LOG"
    sleep 3
    r=$(vpn_click)
    log "vpn connect attempt $try: $r"
    w=0
    while [ "$w" -lt 20 ]; do
      sleep 3
      if vpn_up; then return 0; fi
      w=$((w + 1))
    done
  done
  return 1
}

chrome_js() {
  osascript - "$1" <<'EOF' 2>>"$LOG"
on run argv
	tell application "Google Chrome"
		if (count of windows) is 0 then return "nowindow"
		set r to execute (active tab of front window) javascript (item 1 of argv)
		if r is missing value then return ""
		return r as text
	end tell
end run
EOF
}

read -r -d '' JS_LIB <<'EOF'
var fire=function(e){["pointerdown","mousedown","pointerup","mouseup","click"].forEach(function(t){var C=t.indexOf("pointer")===0?PointerEvent:MouseEvent;e.dispatchEvent(new C(t,{bubbles:true,cancelable:true,view:window,button:0,pointerId:1,isPrimary:true}))})};
var vis=function(e){var r=e.getBoundingClientRect();return r.width>0&&r.height>0};
var txt=function(e){return(e.innerText||e.textContent||"").replace(/\s+/g," ").trim()};
var norm=function(s){return s.toLowerCase().replace(/\s+/g,"")};
var find=function(sel,fn){var l=document.querySelectorAll(sel);for(var i=0;i<l.length;i++){if(vis(l[i])&&fn(txt(l[i]),l[i]))return l[i]}return null};
var starts=function(t,w){t=t.toLowerCase();w=w.toLowerCase();return t.indexOf(w)===0&&!/[a-z]/.test(t.charAt(w.length))};
var composer=function(){return document.querySelector('div[contenteditable="true"]')};
var selector=function(){return document.querySelector('[data-testid="model-selector-dropdown"]')||find("button",function(t){return/(haiku|sonnet|opus|fable|mythos)/i.test(t)})};
EOF

js() { chrome_js "(function(){ $JS_LIB $1 })()"; }

step_ready() { js 'var c=composer();return c&&vis(c)?"1":"0"'; }
step_open_menu() { js 'var b=selector();if(!b)return "nobutton";fire(b);return "ok"'; }
step_pick_model() {
  js 'var N="'"$NAME_JS"'";var x=find("[role=menuitem],[role=option],[role=menuitemradio],[data-radix-collection-item]",function(t){return norm(t).indexOf(norm(N))>=0});if(x){fire(x);return "ok"}var more=find("[role=menuitem],[role=option],[data-radix-collection-item],button",function(t){return/more models/i.test(t)});if(more){fire(more);return "more"}return "none"'
}
step_effort() {
  js 'var E="'"$EFFORT_JS"'";var l=find("[role=menuitem],[role=menuitemradio],[role=radio],[role=option],[role=tab],button",function(t){return starts(t,E)});if(l){fire(l);return "ok"}var o=find("button,[role=button]",function(t){return/effort|thinking/i.test(t)});if(o){fire(o);return "opened"}return "none"'
}
step_escape() { js 'document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",code:"Escape",keyCode:27,bubbles:true}));return "ok"'; }
step_model_ok() { js 'var N="'"$NAME_JS"'";var b=selector();return b&&norm(txt(b)).indexOf(norm(N))>=0?"1":"0"'; }
step_type() {
  js 'var c=composer();if(!c)return "nocomposer";c.focus();document.execCommand("selectAll",false,null);document.execCommand("insertText",false,"'"$MSG_JS"'");return txt(c).indexOf("'"$MSG_JS"'")>=0?"ok":"bad"'
}
step_send() {
  js 'var s=document.querySelector("button[aria-label^=Send],[data-testid=send-button]");if(s&&!s.disabled){s.click();return "clicked"}var c=composer();c.focus();["keydown","keypress","keyup"].forEach(function(t){c.dispatchEvent(new KeyboardEvent(t,{key:"Enter",code:"Enter",keyCode:13,which:13,bubbles:true,cancelable:true}))});return "enter"'
}
step_sent() { js 'return location.pathname.indexOf("/chat/")===0?"1":"0"'; }

captcha_present() {
  local result
  result=$(js 'var t=(document.body?document.body.innerText:"").toLowerCase();var f=[].slice.call(document.querySelectorAll("iframe")).some(function(x){return /captcha|challenge|turnstile|recaptcha|hcaptcha/i.test(x.src||"")});return f||/verify you are human|confirm you are human|checking your browser|security verification|captcha/i.test(t)?"1":"0"' 2>/dev/null)
  [ "$result" = "1" ]
}

human_checkpoint() {
  captcha_present || return 0
  log "human verification detected; waiting for user"
  while captcha_present; do
    check_stop
    choice=$(osascript <<'EOF' 2>>"$LOG"
display dialog "A human-verification check is open in Chrome. Complete it yourself in the browser, then click Continue here. Choose Stop to stop the automation." buttons {"Stop", "Continue"} default button "Continue" with title "AutoClaude"
EOF
)
    result=$?
    if [ "$result" -ne 0 ] || [[ "$choice" == *"Stop"* ]]; then
      touch "$STATE/stopped"
      exit 130
    fi
    sleep 2
  done
  log "human verification cleared"
  return 0
}

check_stop() {
  if [ -e "$STATE/stopped" ]; then
    log "stop flag detected"
    exit 130
  fi
}

wait_for() {
  local fn="$1" limit="$2" i=0
  while [ "$i" -lt "$limit" ]; do
    check_stop
    human_checkpoint
    [ "$($fn 2>/dev/null)" = "1" ] && return 0
    sleep 1
    i=$((i + 1))
  done
  return 1
}

run_profile() {
  local p="$1" key r eff
  key=$(printf '%s' "$p" | tr -c 'A-Za-z0-9' '_')
  if [ "$SCHEDULED" = 1 ] && [ -e "$STATE/ok-$TODAY-$key" ]; then
    log "[$p] already done today"
    return 0
  fi
  log "[$p] opening $CLAUDE_URL"
  open -na "Google Chrome" --args --profile-directory="$p" --new-window "$CLAUDE_URL" 2>>"$LOG"
  sleep 4
  osascript -e 'tell application "Google Chrome" to activate' >/dev/null 2>&1
  if ! wait_for step_ready "$PAGE_TIMEOUT"; then
    human_checkpoint
    if ! wait_for step_ready "$PAGE_TIMEOUT"; then
      log "[$p] chat box not found, url=$(js 'return location.href')"
      return 1
    fi
  fi
  human_checkpoint
  check_stop

  step_open_menu >/dev/null
  sleep 1
  r=$(step_pick_model)
  if [ "$r" = "more" ]; then
    sleep 1
    r=$(step_pick_model)
  fi
  log "[$p] model pick: $r"
  sleep 1

  eff=$(step_effort)
  case "$eff" in
    opened)
      sleep 1
      eff=$(step_effort)
      ;;
    none)
      step_open_menu >/dev/null
      sleep 1
      eff=$(step_effort)
      if [ "$eff" = "none" ]; then step_escape >/dev/null; fi
      ;;
  esac
  log "[$p] effort $EFFORT_NAME: $eff"
  sleep 1

  if [ "$(step_model_ok)" != "1" ]; then
    log "[$p] model not confirmed as $MODEL_NAME, nothing sent"
    return 1
  fi
  if [ "$eff" != "ok" ] && [ "$REQUIRE_EFFORT" = 1 ]; then
    log "[$p] effort not confirmed, nothing sent"
    return 1
  fi

  human_checkpoint
  check_stop
  r=$(step_type)
  log "[$p] type: $r"
  [ "$r" = "ok" ] || return 1
  sleep 1
  human_checkpoint
  check_stop
  r=$(step_send)
  log "[$p] send: $r"
  if ! wait_for step_sent 30; then
    log "[$p] message not confirmed sent"
    return 1
  fi
  log "[$p] sent"
  if [ "$CLOSE_WINDOW" = 1 ]; then
    sleep 15
    osascript -e 'tell application "Google Chrome" to close front window' >/dev/null 2>&1
  fi
  if [ "$SCHEDULED" = 1 ]; then touch "$STATE/ok-$TODAY-$key"; fi
  return 0
}

log "run start scheduled=$SCHEDULED"

if ! wait_net; then
  log "no network"
  notify "No network, nothing sent"
  exit 1
fi

if ensure_vpn; then
  log "vpn connected"
  sleep 5
  wait_net
else
  log "vpn not connected"
  if [ "$VPN_REQUIRED" = 1 ]; then
    notify "Proton VPN did not connect, nothing sent"
    exit 1
  fi
fi

profiles=()
if [ "$PROFILES" = "auto" ]; then
  [ -d "$CHROME_DIR/Default" ] && profiles+=("Default")
  for d in "$CHROME_DIR"/Profile\ *; do
    [ -d "$d" ] && profiles+=("$(basename "$d")")
  done
else
  IFS='|' read -ra profiles <<< "$PROFILES"
fi

if [ "${#profiles[@]}" -eq 0 ]; then
  log "no chrome profiles found"
  notify "No Chrome profiles found"
  exit 1
fi

fail=0
total=0
for p in "${profiles[@]}"; do
  check_stop
  total=$((total + 1))
  if ! run_profile "$p"; then fail=$((fail + 1)); fi
done

if [ "$fail" -eq 0 ] && [ "$SCHEDULED" = 1 ]; then touch "$STATE/done-$TODAY"; fi
log "run end ok=$((total - fail)) failed=$fail"
notify "Sent to $((total - fail)) of $total Chrome profiles"
[ "$fail" -eq 0 ]