AUTOCLAUDE (macOS)

1. Extract this ZIP.
2. In Terminal, cd into the extracted folder.
3. Run: ./autoclaude install
   This installs the autoclaude command and an idle scheduler. It does NOT start automation.
4. Edit ~/.autoclaude/config.env if needed.
5. Run: autoclaude start       (one run, default)
   Or:  autoclaude start 10    (one run per day for 10 days)
6. Run: autoclaude view        (configuration and upcoming dates)
7. Run: autoclaude stop        (terminates active run and clears schedule)
8. Run: autoclaude uninstall  (removes the program)

Schedule time uses RUN_TIME_HKT in config.env and Asia/Hong_Kong time. The Mac must be awake and logged in for browser automation; this package does not install a recurring power-on schedule. Each scheduled date is consumed when its run is launched, even if the run later fails, so a failed run does not cause an endless retry loop. CAPTCHA/human verification remains a manual user checkpoint.
