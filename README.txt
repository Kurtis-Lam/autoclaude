AUTOCLAUDE (macOS)

INSTALLATION
1. Extract this ZIP.
2. In Terminal, cd into the extracted AutoClaude folder.
3. Run: ./autoclaude install
   This installs the autoclaude command and an idle scheduler. It does NOT start automation.
4. Edit ~/.autoclaude/config.env if needed.

COMMANDS
- autoclaude start       Run once at the next configured time (default: one run).
- autoclaude start 10    Schedule one run per day for 10 days.
- autoclaude view        Show configuration and upcoming run dates.
- autoclaude stop        Stop an active run and clear all scheduled runs.
- autoclaude uninstall  Remove AutoClaude and its LaunchAgent.

RUN BEHAVIOUR
At the configured time, AutoClaude opens each detected Chrome profile directly, one by one.
For each profile it waits for Claude to load, selects the Haiku model and Low effort, then sends
the configured message (default: hi). The default configuration requires the Low effort choice
to be selected before sending. If the UI does not allow it to confirm Haiku and Low, the message
is not sent for that profile.

If Claude presents human verification, AutoClaude pauses and shows a macOS dialog. Complete
the verification yourself in Chrome, then choose Continue. AutoClaude does not simulate human
activity or solve/bypass CAPTCHA challenges. Choose Stop in the dialog or run `autoclaude stop`
to cancel.

CONFIGURATION
- RUN_TIME_HKT: daily run time in Asia/Hong_Kong time.
- PROFILES: auto to use Default and every Profile * directory, or profile directory names
  separated by |.
- MODEL_NAME: model name to select (default: Haiku).
- EFFORT_NAME: effort setting to select (default: Low).
- MESSAGE: message to send (default: hi).
- REQUIRE_EFFORT: keep 1 to prevent sending unless Low can be selected.
- CLOSE_WINDOW: set 1 to close each processed Chrome window.
- CLAUDE_URL: Claude page to open.
- PAGE_TIMEOUT: seconds to wait for the chat composer.

SCHEDULE NOTES
Schedule time uses RUN_TIME_HKT and Asia/Hong_Kong time. If start is issued after that day's
configured time, the first run is scheduled for the next day. The Mac must be awake and logged
in for browser automation. Each scheduled date is consumed when its run launches, even if a
profile run later fails, so failures do not create endless retries.

LOG
~/Library/Logs/AutoClaude/run.log
