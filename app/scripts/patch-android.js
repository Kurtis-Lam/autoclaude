const fs = require('fs');
const path = require('path');
const f = path.join(__dirname, '..', 'android', 'app', 'src', 'main', 'AndroidManifest.xml');
if (!fs.existsSync(f)) { console.error('Run "npx cap add android" first'); process.exit(1); }
let x = fs.readFileSync(f, 'utf8');
if (!x.includes('usesCleartextTraffic')) x = x.replace('<application', '<application android:usesCleartextTraffic="true"');
if (!x.includes('com.google.mlkit.vision.DEPENDENCIES')) {
  x = x.replace('</application>', '    <meta-data android:name="com.google.mlkit.vision.DEPENDENCIES" android:value="barcode_ui"/>\n    </application>');
}
for (const p of ['android.permission.CAMERA', 'android.permission.ACCESS_NETWORK_STATE']) {
  if (!x.includes(p)) x = x.replace('</manifest>', `    <uses-permission android:name="${p}" />\n</manifest>`);
}
fs.writeFileSync(f, x);
console.log('AndroidManifest patched');
