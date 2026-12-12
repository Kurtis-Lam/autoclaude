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

Show the QR again any time with `autoclaude qr`. It opens the QR as an image (use `autoclaude qr --terminal` to print it in the terminal instead), or open the page version with `autoclaude open`.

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

**Link a laptop.** Tap **Add laptop** and scan the QR code from `autoclaude qr`.

**Accounts** are sorted by name. **Send message** sends to that one account. **Check usage** shows **Available** or **Limit Reached, resets in ...**. The pill shows **Idle** (not tried yet), **Connected** or **Disconnected** (tap it to see why).

**Scheduled "hi".** Pick a time and one or more accounts. It repeats daily in the laptop's time zone. A send more than 60 minutes late is skipped.

All messages use Haiku 5.5 with Low effort. If either cannot be selected, nothing is sent.

For mobile data, install Tailscale on both devices and add the laptop's address with the options button in the app.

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

On a Mac, AutoClaude does the same thing every time, plugged in or on battery, lid open or closed:

1. **Wake.** The agent asks macOS to wake the Mac 2 minutes before every scheduled send and every scheduled continue (`pmset schedule wake`, for today and the next two days; it re-plans whenever you change something).
2. **Run.** From 3 minutes before the time until the last send is done, the agent keeps the Mac awake, including with the lid closed (it switches `pmset disablesleep` on for that window only). It runs inside your logged-in session, so a locked screen is fine and no password is typed.
3. **Sleep.** About 30 seconds after the last send finishes, it turns closed-lid sleep back on and puts the Mac to sleep. It only does that if you did not touch the keyboard or trackpad during the run; if you were using the Mac it is left awake.

There are **no retries**. If a send fails it stays failed. If the wake-up could not be scheduled, the Mac could not be kept awake or put to sleep, or a send was missed, the app shows it under **Wake and errors** (with the time), and `~/.autoclaude/logs/agent.log` has the details.

This needs a one-time permission: the installer offers it, or run `autoclaude wake-setup` (asks for your password once; it only allows `pmset schedule wake`, `pmset schedule cancel wake`, `pmset -a disablesleep 1`, `pmset -a disablesleep 0` and `pmset sleepnow`). Run it again after updating from an older version. `autoclaude wake` lists the planned wake-ups, and the app shows the next one.

The Mac must have been logged in (a locked screen is fine) and Chrome installed. A Mac that is shut down, or sitting at the login window after a restart, cannot run anything. Test once: close the lid, schedule a send 5 minutes ahead and check.

**Wake from the phone (best effort, same Wi-Fi only).** When the laptop shows as offline, tap **Wake laptop**. The phone sends a Wake-on-LAN packet and keeps knocking on the agent's port for up to 75 seconds. A MacBook only wakes this way if it is plugged in, **System Settings, Battery (or Energy), Wake for network access** is on, and a Bonjour sleep proxy (Apple TV, HomePod or an Apple router) is on the network, or it is on Ethernet. The agent advertises itself over Bonjour so the sleep proxy knows to wake it. It cannot work over mobile data.

**Launch spacing.** When one action starts several accounts, the Chrome profiles are opened in order, exactly 1 second apart.

**Windows:** Settings, System, Power, set "When plugged in, put my device to sleep after" to **Never**. Wake scheduling is macOS only.

---

## 6. Commands

```
autoclaude id                  show ID and addresses
autoclaude qr                  open the pairing QR as an image (--terminal to print it)
autoclaude open                open the QR page in your browser
autoclaude profiles            list detected Chrome profiles
autoclaude status              agent state, accounts, schedules
autoclaude send all "hi"       send now to all accounts
autoclaude send "Profile 1"    send now to one profile
autoclaude usage all           read usage for all accounts
autoclaude run                 run the agent in the foreground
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