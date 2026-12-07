const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const icons = require('./make-icons');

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
for (const p of ['android.permission.CAMERA', 'android.permission.ACCESS_NETWORK_STATE', 'android.permission.INTERNET']) {
  if (!x.includes(p)) x = x.replace('</manifest>', `    <uses-permission android:name="${p}" />\n</manifest>`);
}
fs.writeFileSync(manifest, x);
console.log('AndroidManifest patched');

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

const appId = JSON.parse(fs.readFileSync(path.join(root, 'capacitor.config.json'), 'utf8')).appId;
const javaDir = path.join(root, 'android', 'app', 'src', 'main', 'java', ...appId.split('.'));
fs.mkdirSync(javaDir, { recursive: true });

fs.writeFileSync(path.join(javaDir, 'MainActivity.java'), `package ${appId};

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(WakeOnLanPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
`);

fs.writeFileSync(path.join(javaDir, 'WakeOnLanPlugin.java'), `package ${appId};

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(name = "WakeOnLan")
public class WakeOnLanPlugin extends Plugin {

    private static List<String> toList(JSArray arr) {
        List<String> out = new ArrayList<String>();
        if (arr == null) return out;
        for (int i = 0; i < arr.length(); i++) {
            try { out.add(arr.getString(i)); } catch (Exception ignored) {}
        }
        return out;
    }

    private static byte[] magicPacket(String mac) {
        String[] parts = mac.trim().split("[:-]");
        if (parts.length != 6) return null;
        byte[] addr = new byte[6];
        try {
            for (int i = 0; i < 6; i++) addr[i] = (byte) Integer.parseInt(parts[i], 16);
        } catch (NumberFormatException e) {
            return null;
        }
        byte[] packet = new byte[6 + 16 * 6];
        for (int i = 0; i < 6; i++) packet[i] = (byte) 0xFF;
        for (int i = 6; i < packet.length; i += 6) System.arraycopy(addr, 0, packet, i, 6);
        return packet;
    }

    @PluginMethod
    public void send(final PluginCall call) {
        final List<String> macs = toList(call.getArray("macs"));
        final List<String> targets = toList(call.getArray("broadcasts"));
        if (macs.isEmpty()) {
            call.reject("No MAC address known for this laptop");
            return;
        }
        if (targets.isEmpty()) targets.add("255.255.255.255");
        new Thread(new Runnable() {
            @Override
            public void run() {
                int sent = 0;
                DatagramSocket socket = null;
                try {
                    socket = new DatagramSocket();
                    socket.setBroadcast(true);
                    int[] ports = new int[] { 9, 7 };
                    for (String mac : macs) {
                        byte[] packet = magicPacket(mac);
                        if (packet == null) continue;
                        for (String host : targets) {
                            for (int port : ports) {
                                try {
                                    socket.send(new DatagramPacket(packet, packet.length, InetAddress.getByName(host), port));
                                    sent++;
                                } catch (Exception ignored) {}
                            }
                        }
                    }
                } catch (Exception e) {
                    call.reject("Could not send wake packet: " + e.getMessage());
                    return;
                } finally {
                    if (socket != null) socket.close();
                }
                JSObject res = new JSObject();
                res.put("sent", sent);
                call.resolve(res);
            }
        }).start();
    }
}
`);
console.log('WakeOnLan plugin written to ' + path.relative(root, javaDir));