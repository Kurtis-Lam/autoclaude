# Instructions for AI assistants working on AutoClaude

Do these in every change, without being asked:

1. Compare your result with the files you were given and work out what actually changed.
2. Raise the number in `VERSION.txt` (format `x.y.z`): patch for fixes, minor for new features, major for breaking changes.
3. Add a matching `## x.y.z` section at the top of `CHANGELOG.md` with short, user-facing bullet points. It becomes the GitHub release notes and is shown in the app.
4. If the app now needs a newer laptop agent, raise `VERSION` in `agent/src/index.js`, update the version check in `app/www/app.js`, and say in the changelog that the installer must be run again on the laptop.
5. If anything in `extension/` changed, raise `version` in `extension/manifest.json`.
6. Never change `appId` in `app/capacitor.config.json` or the APK signing setup, or installed apps can no longer update.
7. Include `VERSION.txt` and `CHANGELOG.md` in the files you return and in the git commands.