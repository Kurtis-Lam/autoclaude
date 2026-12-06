# AutoClaude

Control scheduled "hi" messages to all your Claude accounts from your phone.

```
Phone (Android APK)  <-- direct HTTP: Wi-Fi / Tailscale -->  Laptop agent  -->  Chrome profile  -->  claude.ai
   pair by QR/code        HTTP API + scheduler      launches Chrome    AutoClaude Helper
   schedules, status                                with --profile-    extension types and
   send now, usage                                  directory          sends the message
```

Three parts:

| Folder | What it is |
|---|---|
| `agent/` + `installers/` | The package you install on a Mac (Apple silicon or Intel) or Windows laptop. Gives the laptop a unique ID and QR code, finds your Chrome profiles, runs the scheduler. |
| `extension/` | "AutoClaude Helper", a tiny Chrome extension you load once in each Chrome profile. It does the clicking and typing on claude.ai (same steps as your original `morning_hi.sh`). |
| `app/` | The Android app (Capacitor, plain HTML/JS). You build the APK yourself. |

The schedule lives on the laptop, so scheduled sends still happen when your phone is off or away. The phone is only the remote control.

---

## 1. Install on the laptop

You need **Node.js 18 or newer** (https://nodejs.org, or `brew install node`) and Google Chrome.

### macOS (Apple silicon or Intel)

```bash
cd autoclaude
chmod +x installers/install-mac.sh
./installers/install-mac.sh
```

### Windows

Double-click `installers\install-windows.bat` (or run it from a terminal). If Windows Firewall asks about `node.exe`, tick **Private networks** and click **Allow**, otherwise your phone cannot reach the laptop.

### What the installer does

- Copies the agent to `~/.autoclaude/app` (Windows: `%LOCALAPPDATA%\AutoClaude\app`) and runs `npm install`.
- Starts the agent at every login (macOS LaunchAgent, Windows scheduled task) and starts it now.
- Adds the `autoclaude` command.
- Prints this laptop's **ID** (like `AC-7K2M-Q9XD`), a **QR code**, and the extension folder path.

Show the QR again any time with `autoclaude qr`, or open the big version with `autoclaude open`.

### Load the helper extension in every Chrome profile (one time each)

This is the one manual step. Chrome does not let programs silently install extensions.

For **each** Chrome profile you want to use:

1. Open Chrome in that profile (profile icon, top right, then pick the profile).
2. Go to `chrome://extensions`, switch on **Developer mode** (top right).
3. Click **Load unpacked** and choose the extension folder printed by the installer:
   - macOS: `~/.autoclaude/extension`
   - Windows: `%LOCALAPPDATA%\AutoClaude\extension`
4. Make sure you are logged in to https://claude.ai in that profile.

Chrome may show a "Disable developer mode extensions" prompt at startup. Dismiss it, do not disable the extension.

Check what the laptop sees: `autoclaude profiles`.

---

## 2. Build the APK

Requirements on the machine you build on (Mac, Windows or Linux):

- **Node.js 20+**
- **JDK 21** (Capacitor 7 needs it)
- **Android SDK** (easiest: install Android Studio once; set `ANDROID_HOME`, for example `~/Library/Android/sdk` on macOS or `%LOCALAPPDATA%\Android\Sdk` on Windows)

Then:

```bash
cd autoclaude/app
./build-apk.sh          # Windows: build-apk.bat
```

The script installs dependencies, generates the Android project, patches the manifest (plain HTTP to your LAN, camera, QR scanner module), and runs Gradle. The result is **`AutoClaude.apk`** in the project root. It is a debug-signed APK, which installs fine.

Install on your phone: copy the APK over and open it (allow "install unknown apps" for your file manager), or `adb install -r AutoClaude.apk`.

If the build fails on a version mismatch, the pinned versions are in `app/package.json` (Capacitor 7). Run `npx cap doctor` inside `app/` to see what it wants.

---

## 3. Use it

**Link a laptop.** App home, **Add device**, scan the QR code from `autoclaude qr`. If scanning fails, paste the pairing code printed under the QR. You can link as many laptops as you like. Each has its own ID and token.

**Accounts tab.** One card per Chrome profile, with the profile's name and Google email.
- **Send now** opens that profile on the laptop and sends your message (default `hi`).
- **Check usage** opens claude.ai's usage page in that profile and reads it. Session and weekly usage are shown as bars.
- Status pill: *Ready*, *Session active* (a message was sent less than 5 hours ago), or *Limit reached*.
- Shows when the last message was sent, when that session is estimated to end (send time plus 5 hours), and the usage numbers and reset text read from Claude.
- **Stop.** Every running or waiting task (send or usage check) has a red **Stop** button, in the *In progress* panel at the top and on the account card. **Stop all** appears when more than one task is active. A stopped task closes its Chrome tab on the laptop. If the message had already been sent when you pressed Stop, it still counts for the 5-hour rule. From the laptop: `autoclaude stop`.

**Schedule tab.** Add send times, each for **all accounts** or selected ones. A strip shows today's times and the 5-hour blocks after each. Toggle, edit or delete any time.

**Activity tab.** Recent tasks (with Stop for any that are still running) and the event log.

**Settings tab.** Device name, the laptop's time zone, model and effort to select (default Haiku and Low, as in your script), default message, power options (wake the Mac for scheduled sends, keep it awake) and an optional remote address.

### Scheduling rules

- Every send time repeats **every day, forever**, and a new day starts at **00:00 in the laptop's time zone** (set in Settings).
- **Five hours minimum between sends to the same account.** The app and the agent refuse a schedule that breaks this. The check also wraps around midnight (22:00 followed by 01:00 is rejected). That means up to four times per day per account, for example 01:00, 06:00, 11:00, 16:00.
- At run time the agent enforces it again: if an account was messaged less than 5 hours ago (including by **Send now**), the scheduled send waits until 5 hours have passed. If that moment falls after 00:00, it is skipped, because the day has reset.
- If the laptop was off or asleep at the send time, the send is skipped when more than 60 minutes late (Settings has no control for this yet; change `graceMinutes` in `~/.autoclaude/data.json` with the agent stopped).
- To allow gaps across midnight to be shorter than 5 hours, set `ENFORCE_ACROSS_MIDNIGHT = false` at the top of `agent/src/schedule.js` and reinstall.

### Human verification

If Claude shows a CAPTCHA or "verify you are human" page, the agent pauses, the Accounts tab says so, and you complete it yourself in Chrome. Nothing tries to solve or bypass it. If you do nothing for 15 minutes the job fails and the next scheduled time carries on.

---

## 4. How the phone and laptop talk (no Firebase, no cloud)

There is no server in the middle. The laptop agent is a small web server (Node.js, port 7788) and the phone calls it directly.

1. **Pairing.** The QR code is just text: the laptop's ID, a random 48-character token, its addresses (LAN IPs, plus the remote address if you set one) and its network card's MAC addresses (used for waking). The phone stores it. Nothing is uploaded anywhere.
2. **Every request** is a plain HTTP call to `http://<laptop address>:7788/api/...` with the header `Authorization: Bearer <token>`. Without the token the agent answers 401. The phone tries the last working address first, then the others.
3. **Status** is not pushed. The phone asks again every 8 seconds, or every 2 seconds while a task is running.
4. **Doing the work.** When you tap Send, the agent opens that Chrome profile at `claude.ai/new#autoclaude=<job id>`. The helper extension in that profile sees the job id, fetches the job from the agent over `127.0.0.1` (loopback only, never reachable from the network), does the clicking and typing, and reports progress back. While it works it also checks in every 2 seconds, which is how **Stop** reaches it.
5. **Schedules** live in `~/.autoclaude/data.json` on the laptop and run there, so they do not need the phone.

**Wi-Fi and mobile data.** The addresses in the QR are private LAN addresses (like `192.168.1.20`). Your phone can only reach them on the **same Wi-Fi**. On mobile data it cannot, because your home router blocks incoming connections. To control the laptop from anywhere, use a private network:

- Install **Tailscale** (free) on the laptop and the phone, signed in to the same account.
- In the app open the laptop, **Settings**, set **Remote address** to `http://<laptop tailscale ip>:7788` and save. No re-pairing is needed; the phone tries it along with the LAN address.
- Tailscale encrypts the traffic end to end. (Tailscale's servers only help the two devices find each other.)

Plain HTTP on a home Wi-Fi is not encrypted; the token protects access, not secrecy. Do not forward port 7788 on your router.

---

## 5. Sleeping and waking the Mac

Scheduled sends need the Mac **on and logged in** with Chrome installed. A sleeping Mac runs nothing and answers nothing, so there are three layers:

1. **Wake for scheduled sends (macOS, reliable).** The agent asks macOS to wake the Mac 2 minutes before each send time (`pmset schedule wake`, for today and the next two days; it re-plans whenever you change the schedule). It also briefly turns the display on and holds the Mac awake while a send runs. This needs a one-time permission: the installer offers it, or run `autoclaude wake-setup` (asks for your password once; it only allows `pmset schedule wake` and `pmset schedule cancel wake`). Turn it on or off in the app under Settings, Power. `autoclaude wake` lists the planned wake-ups, and the app shows the next one.
2. **Keep awake while running.** The agent stops idle sleep for as long as it runs (Settings, Power).
3. **Wake from the phone (best effort, same Wi-Fi only).** When the laptop shows as offline, tap **Wake laptop**. The phone sends a Wake-on-LAN packet and keeps knocking on the agent's port for up to 75 seconds. A MacBook only wakes this way if it is plugged in, **System Settings, Battery (or Energy), Wake for network access** is on, and a Bonjour sleep proxy (Apple TV, HomePod or an Apple router) is on the network, or it is on Ethernet. The agent advertises itself over Bonjour so the sleep proxy knows to wake it. It cannot work over mobile data. For a guaranteed wake, rely on layer 1.

**Closed lid.** A scheduled wake with the lid closed and no external display may wake the Mac only in the background, and Chrome needs a window. Leave the lid open (the screen can be locked) or use a clamshell setup with power and a display connected. Test once: close the lid, schedule a send 5 minutes ahead and check.

**Windows:** Settings, System, Power, set "When plugged in, put my device to sleep after" to **Never**. Wake scheduling is macOS only.

---

## 6. Commands

```
autoclaude id                  show ID and addresses
autoclaude qr                  show pairing QR in the terminal
autoclaude open                open the QR page in your browser
autoclaude profiles            list detected Chrome profiles
autoclaude status              agent state, accounts, schedules
autoclaude send all "hi"       send now to all accounts
autoclaude send "Profile 1"    send now to one profile
autoclaude usage all           read usage for all accounts
autoclaude run                 run the agent in the foreground
autoclaude stop                stop every queued or running task
autoclaude wake                show planned wake-ups (macOS)
autoclaude wake-setup          one-time permission for wake-ups (macOS)
autoclaude wake-clear          cancel all wake-ups AutoClaude scheduled
```

Data and settings: `~/.autoclaude/data.json` (macOS agent log: `~/.autoclaude/logs/agent.log`).

### Uninstall

- macOS: `~/.autoclaude/uninstall.sh`
- Windows: run `%LOCALAPPDATA%\AutoClaude\uninstall.ps1`, or `installers\uninstall-windows.bat`

Then remove the extension from each profile in `chrome://extensions`. Your ID and schedules stay in `~/.autoclaude/data.json` until you delete that folder.

---

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| Job fails with "Timed out. Is the AutoClaude Helper extension installed..." | Load the extension in that exact Chrome profile (step 1), and make sure you are logged in to claude.ai there. |
| "Model not confirmed as Haiku; nothing sent" or "Effort Low not confirmed" | Claude changed its model menu. Open Settings in the app and set the exact wording shown in claude.ai's model picker, or untick the effort requirement. The selection logic is in `extension/content.js`. |
| Phone shows the laptop offline | Same Wi-Fi? Firewall allowed on Private networks? Laptop awake? Try `autoclaude status` on the laptop. |
| Usage shows "numbers not recognised" | The usage page layout differs from what the parser expects. Tap the refresh icon after it loads once; if it persists, adjust the regexes in `agent/src/usage.js`. The session end estimate (send time + 5h) works regardless. |
| QR scan says it only works in the installed app | The APK was built before the Capacitor runtime was bundled. Use the latest files and run `app/build-apk.sh` again (it copies `capacitor-runtime.js` into the app), then reinstall. |
| QR scan does nothing the first time | The first scan downloads Google's scanner module through Play services. The app waits for it; if it times out, retry in a minute or paste the pairing code. |
| Wake-ups say "Permission missing" | Run `autoclaude wake-setup` on the Mac. |
| App cannot reach the laptop on mobile data | Expected. Use Tailscale (section 4). |
| Port 7788 in use | Change `settings.port` in `~/.autoclaude/data.json` (agent stopped), restart, and re-pair. |

## 8. What is and is not verified

The agent's scheduling, the 5-hour rules, time zone and midnight handling, the pairing, the HTTP API, task stopping and wake planning are covered by `cd agent && node test/selftest.js` (it simulates Chrome and `pmset`). The app screens, QR scan path, Stop buttons and Wake button were exercised in a simulated browser with a fake Capacitor bridge, and the Java plugin was compile-checked against stubs. Real Android, real Macs and real Chrome still need a first run on your devices. The extension reuses the selectors and sequence from your `morning_hi.sh`, and the Android app and installers could not be run in the environment this was written in. claude.ai's page layout (model menu, effort control, usage page wording) changes from time to time, so expect to adjust `extension/content.js` or `agent/src/usage.js` once if something no longer matches.

## 9. Push to git

`git_commands.txt` has one `git add` per file, then one detailed `git commit` per file, then `git push`. Create the repo and remote first (`git init`, `git remote add origin <url>`), then run its lines.