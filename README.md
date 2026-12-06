# AutoClaude

Control scheduled "hi" messages to all your Claude accounts from your phone.

```
Phone (Android APK)  <-- Wi-Fi / Tailscale -->  Laptop agent  -->  Chrome profile  -->  claude.ai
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

**Accounts tab.** One row per Chrome profile, with the profile's name and Google email.
- **Send now** opens that profile on the laptop and sends your message (default `hi`).
- **Check usage** opens claude.ai's usage page in that profile and reads it.
- Status chip: *Ready*, *Session active* (a message was sent less than 5 hours ago), or *Limit used*.
- Shows when the last message was sent, when that session is estimated to end (send time plus 5 hours), and the usage numbers and reset text read from Claude.

**Schedule tab.** Add send times, each for **all accounts** or selected ones. A strip shows today's times and the 5-hour blocks after each. Toggle, edit or delete any time.

**Settings tab.** Device name, the laptop's time zone, model and effort to select (default Haiku and Low, as in your script), default message, and an optional remote address.

### Scheduling rules

- Every send time repeats **every day, forever**, and a new day starts at **00:00 in the laptop's time zone** (set in Settings).
- **Five hours minimum between sends to the same account.** The app and the agent refuse a schedule that breaks this. The check also wraps around midnight (22:00 followed by 01:00 is rejected). That means up to four times per day per account, for example 01:00, 06:00, 11:00, 16:00.
- At run time the agent enforces it again: if an account was messaged less than 5 hours ago (including by **Send now**), the scheduled send waits until 5 hours have passed. If that moment falls after 00:00, it is skipped, because the day has reset.
- If the laptop was off or asleep at the send time, the send is skipped when more than 60 minutes late (Settings has no control for this yet; change `graceMinutes` in `~/.autoclaude/data.json` with the agent stopped).
- To allow gaps across midnight to be shorter than 5 hours, set `ENFORCE_ACROSS_MIDNIGHT = false` at the top of `agent/src/schedule.js` and reinstall.

### Human verification

If Claude shows a CAPTCHA or "verify you are human" page, the agent pauses, the Accounts tab says so, and you complete it yourself in Chrome. Nothing tries to solve or bypass it. If you do nothing for 15 minutes the job fails and the next scheduled time carries on.

---

## 4. Reaching the laptop from outside your home

The phone talks to the laptop over plain HTTP, protected by a long random token.

- **Same Wi-Fi:** works out of the box. The QR contains the laptop's LAN addresses.
- **Anywhere:** install **Tailscale** (free) on the laptop and the phone, then in the app open the device, Settings, and set **Remote address** to `http://<laptop tailscale ip>:7788`. Re-scan or re-pair is not needed. Tailscale also encrypts the traffic.

Do not forward port 7788 on your router.

---

## 5. Keep the laptop awake

Scheduled sends need the laptop **on, logged in, and awake** with Chrome installed.

- **macOS:** the agent holds a keep-awake assertion (stops idle sleep). It cannot stop sleep when you close the lid; leave the lid open or use a clamshell setup with power connected.
- **Windows:** Settings, System, Power, set "When plugged in, put my device to sleep after" to **Never**.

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
| QR scan does nothing | The first scan needs Google Play services to download its scanner module. Wait a minute and retry, or paste the pairing code. |
| Port 7788 in use | Change `settings.port` in `~/.autoclaude/data.json` (agent stopped), restart, and re-pair. |

## 8. What is and is not verified

The agent's scheduling, the 5-hour rules, time zone and midnight handling, the pairing and the HTTP API are covered by `cd agent && node test/selftest.js` (it simulates Chrome). The extension reuses the selectors and sequence from your `morning_hi.sh`, and the Android app and installers could not be run in the environment this was written in. claude.ai's page layout (model menu, effort control, usage page wording) changes from time to time, so expect to adjust `extension/content.js` or `agent/src/usage.js` once if something no longer matches.

## 9. Push to git

`git_commands.txt` has one `git add` per file, then one detailed `git commit` per file, then `git push`. Create the repo and remote first (`git init`, `git remote add origin <url>`), then run its lines.
