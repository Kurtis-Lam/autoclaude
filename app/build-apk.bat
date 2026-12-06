@echo off
cd /d "%~dp0"
call npm install --no-audit --no-fund || goto :err
if not exist android call npx cap add android || goto :err
call node scripts\patch-android.js || goto :err
call npx cap sync android || goto :err
pushd android
call gradlew.bat assembleDebug || (popd & goto :err)
popd
copy /Y android\app\build\outputs\apk\debug\app-debug.apk ..\AutoClaude.apk
echo Done: AutoClaude.apk is in the project root.
goto :eof
:err
echo Build failed.
exit /b 1
