const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const icons = require('./make-icons');
const { execFileSync } = require('child_process');

const runtimeSrc = path.join(root, 'node_modules', '@capacitor', 'core', 'dist', 'capacitor.js');
if (!fs.existsSync(runtimeSrc)) { console.error('Run "npm install" first (@capacitor/core is missing)'); process.exit(1); }
fs.copyFileSync(runtimeSrc, path.join(root, 'www', 'capacitor-runtime.js'));
console.log('Capacitor runtime copied to www/capacitor-runtime.js');

const manifest = path.join(root, 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (!fs.existsSync(manifest)) { console.error('Run "npx cap add android" first'); process.exit(1); }
let x = fs.readFileSync(manifest, 'utf8');
if (!x.includes('usesCleartextTraffic')) x = x.replace('<application', '<application android:usesCleartextTraffic="true"');
if (!x.includes('com.google.mlkit.vision.DEPENDENCIES')) {
  x = x.replace('</application>', '    <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="barcode_ui"/>\n    </application>');
}
for (const p of ['android.permission.CAMERA', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.INTERNET', 'android.permission.REQUEST_INSTALL_PACKAGES', 'android.permission.POST_NOTIFICATIONS']) {
  if (!x.includes(p)) x = x.replace('</manifest>', `    <uses-permission android:name="${p}" />\n</manifest>`);
}
fs.writeFileSync(manifest, x);
console.log('AndroidManifest patched');

const version = (process.env.AC_VERSION || fs.readFileSync(path.join(root, '..', 'VERSION.txt'), 'utf8')).trim();
const parts = version.match(/^(\d+)\.(\d+)\.(\d+)$/);
if (!parts) { console.error('VERSION.txt must look like 1.2.3'); process.exit(1); }
const code = Number(parts[1]) * 1000000 + Number(parts[2]) * 1000 + Number(parts[3]);

let repo = process.env.GITHUB_REPOSITORY || '';
if (!repo) {
  try {
    const remote = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    const found = remote.match(/github\.com[:/]([^/]+\/[^/]+?)(?:\.git)?\/?$/);
    if (found) repo = found[1];
  } catch (e) {}
}
fs.writeFileSync(path.join(root, 'www', 'build-info.js'), `window.AC_BUILD = ${JSON.stringify({ version, repo })};\n`);

const gradleFile = path.join(root, 'android', 'app', 'build.gradle');
let gradle = fs.readFileSync(gradleFile, 'utf8')
  .replace(/versionCode\s+\d+/, `versionCode ${code}`)
  .replace(/versionName\s+"[^"]*"/, `versionName "${version}"`);
if (!gradle.includes('AC_KEYSTORE')) {
  gradle += `
android {
    signingConfigs {
        debug {
            if (System.getenv("AC_KEYSTORE")) {
                storeFile file(System.getenv("AC_KEYSTORE"))
                storePassword "android"
                keyAlias "androiddebugkey"
                keyPassword "android"
            }
        }
    }
}
`;
}
fs.writeFileSync(gradleFile, gradle);

const javaDir = path.join(root, 'android', 'app', 'src', 'main', 'java', 'app', 'autoclaude', 'remote');
fs.mkdirSync(javaDir, { recursive: true });
for (const f of ['MainActivity.java', 'UpdaterPlugin.java', 'NotifierPlugin.java']) fs.copyFileSync(path.join(root, 'native', f), path.join(javaDir, f));
console.log(`Version ${version} (${code}), updates from ${repo || 'nowhere (no GitHub remote)'}`);

const res = path.join(root, 'android', 'app', 'src', 'main', 'res');
const BRAND = '#D97757';
const rm = (f) => { try { fs.rmSync(f, { force: true }); } catch (e) {} };
const write = (f, t) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, t); };

icons.writeAndroid(res);
rm(path.join(res, 'drawable', 'ic_launcher_background.xml'));
rm(path.join(res, 'drawable-v24', 'ic_launcher_foreground.xml'));
write(path.join(res, 'values', 'ic_launcher_background.xml'), `<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">${BRAND}</color>
</resources>
`);
const adaptive = `<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
    <monochrome android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
`;
write(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'), adaptive);
write(path.join(res, 'mipmap-anydpi-v26', 'ic_launcher_round.xml'), adaptive);

for (const d of fs.readdirSync(res)) if (/^drawable/.test(d)) { rm(path.join(res, d, 'splash.png')); rm(path.join(res, d, 'splash.xml')); }
write(path.join(res, 'drawable', 'splash.xml'), `<?xml version="1.0" encoding="utf-8"?>
<layer-list xmlns:android="http://schemas.android.com/apk/res/android">
    <item>
        <shape android:shape="rectangle">
            <solid android:color="${BRAND}"/>
        </shape>
    </item>
    <item android:gravity="center" android:width="170dp" android:height="170dp">
        <bitmap android:src="@mipmap/ic_launcher_foreground" android:gravity="fill"/>
    </item>
</layer-list>
`);
const stylesFile = path.join(res, 'values', 'styles.xml');
if (fs.existsSync(stylesFile)) {
  let st = fs.readFileSync(stylesFile, 'utf8');
  if (st.includes('parent="Theme.SplashScreen"') && !st.includes('windowSplashScreenBackground')) {
    st = st.replace(/(<style name="AppTheme\.NoActionBarLaunch"[^>]*>)/, '$1\n        <item name="windowSplashScreenBackground">@color/ic_launcher_background</item>\n        <item name="windowSplashScreenAnimatedIcon">@mipmap/ic_launcher_foreground</item>');
    fs.writeFileSync(stylesFile, st);
  }
}
console.log('Icons and splash written');