## 2.10.0
- New "Keep continuing until done" option when a limit is reached (in both the Chrome popup and the Android app): sends "continue" after the reset, then reopens the chat every 5 hours to check if the session finished and continues again only if it has not.
- Android app notifications for successes and errors (sent messages, account checks, finished/continued sessions, limit hits, and wake-up/schedule errors), with a toggle in Laptop options.
- Update the laptop: run the installer again on the Mac, then reload the extensions.

## 2.9.6
- The Mac installer now automatically adds `~/.local/bin` to your shell `PATH` (`~/.zshrc`, or `~/.bash_profile` for bash) when `/usr/local/bin` is not writable, so the `autoclaude` command works in new terminals.

## 2.9.5
- Scheduled sends now wait for claude.ai to be reachable before opening Chrome, which helps right after the Mac wakes up.
- If an account times out, its page is now stopped, so it cannot keep running while the next account is sending.
- A Claude page that reloads before sending now carries on instead of timing out.
- The helper keeps trying if the laptop agent does not answer straight away.
- "Timed out" errors now say more about what went wrong.
- Update the laptop: run the installer again on the Mac, then reload the extensions.

## 2.9.4
- Laptop options now shows the saved remote address, so you can check, change or clear it.

## 2.9.3
- Fixes the Windows installer stopping with "Node.js 0 is too old" when a supported Node.js is installed.
- Windows: starting at login no longer needs administrator rights, also works on battery, and the installer now says if it could not be set up.
- Windows: the installer now stops with a message if `npm install` fails.
- Windows users: run the installer again.

## 2.9.2
- Accounts are now sent one at a time: the next Chrome profile only opens after the previous one has finished (or failed), then 1 second later. This stops many Chrome windows loading at once and breaking the model menu.
- The helper waits longer for the model menu to open before trying another way.
- Update the laptop: run the installer again on the Mac, then reload the extensions.

## 2.9.1
- Fixes "Could not open the model menu" failures: the helper now confirms the menu is open from several signals and tries click, Enter, Space and the arrow key before giving up, and the error now says what the page looked like.
- Reload the extensions after updating (Reload extensions button).

## 2.9.0
- The Mac now wakes itself for every scheduled send and continue, plugged in or on battery, lid open or closed, runs it, then goes back to sleep. If you were using the Mac during the run it is left awake.
- No more retries: a failed send stays failed. Removed the automatic resend, the re-send of a stuck message and the re-plan of a continue that was still limited.
- New "Wake and errors" card in the app: next wake-up, how the last run ended, and every problem (failed or missed sends, wake-up or sleep errors) with its time. Clear errors with one tap.
- Several accounts are opened in Chrome in order, exactly 1 second apart.
- Removed the keep-awake and wake settings; the agent no longer holds the Mac awake while idle.
- Update the laptop: run the installer again on the Mac, then run `autoclaude wake-setup` to allow keeping the Mac awake and putting it to sleep.

## 2.8.2
- The app shows its version number and says "Latest version" when it is up to date.
- When a newer version is out, a pop-up asks you to update before you can keep using the app.
- Fixes app releases failing to build when the download server is busy.

## 2.7.0
- In-app updates: the app checks GitHub releases and installs the newest APK from an Update button.
- GitHub Actions builds and publishes the APK automatically on push.
- Control panel with Check all and Reload extensions.
- Chrome profiles open 1 second apart.
- Long press an account to reorder, plus Connected, Available and Limit reached sorting.