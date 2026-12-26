# Offline Classroom v2.1

100% offline local Wi-Fi classroom app for **Phone ↔ PC** and **Phone ↔ Phone** live video, audio, screen sharing, room chat, QR join/scan, HTTP file sharing, and offline APK updates — **zero internet required after setup**.

---

## Features (v2.1)
- **Native App Experience:** Branded **Startup Loading Screen** (live checks for Profile, Server, Live link, Media), one-time **Institution Onboarding**, **5-tab Bottom Navigation Bar** on Android (`Home`, `Host`, `Rooms`, `Updates`, `Profile`) & mobile bottom bar on Web, full-screen chrome-less WebView, haptic feedback, white-and-blue launcher icon & splash background.
- **One-Time Profile:** Save Name, Role (`Student` / `Faculty`), Roll No, Branch, Institution, and Avatar Color once — synced between Android `SharedPreferences` and WebView via `AndroidProfileBridge` (never re-type your name).
- **Front & Back Camera Switch:** Smooth `Flip camera` toggle (`replaceTrack` in Direct P2P + WSS relay capture switch); mirrors only front-camera self-preview.
- **Hybrid Video & Audio:** Tries direct **WebRTC P2P** first; auto-switches to **WSS Media Relay** (16 kHz mono G.711 µ-law audio + `320×240` JPEG video @ 5 fps) after 4s if a hotspot blocks UDP.
- **Reliable File Sharing:** Raw binary HTTP streaming (`POST /api/files` max **50 MB** per file / **200 MB** per room, `GET /api/files/:id` attachment download, auto-deleted when room empties).
- **Classroom Security & Host Controls:** Optional 4–6 digit **Room PIN** (5 wrong tries → 30s lockout), server-issued `hostToken` for **Lock Room**, **Set PIN**, **Mute**, **Kick**, auto host promotion on disconnect, **Attendance CSV** export (with formula-injection neutralization), 250ms chat rate limit, and **SHA-256 TLS cert fingerprint pinning** on Android.
- **Offline App Updates & Sharing:** Share this exact APK via **App APK QR** (`/api/app/download`) and update classmate phones directly over Wi-Fi from the **Updates** tab (`/api/app/version` + SHA-256 verification before installing via `FileProvider`).
- **QR Generate & Scan:** Offline SVG QR generation (`/api/qr`, `/api/qr?type=apk`) + built-in camera scanner (Android `zxing-android-embedded` for Room & Wi-Fi QRs; web `BarcodeDetector`).

---

## Quick Start — PC Host (Node.js)

```powershell
cd "f:\S\project for git\classroom\classroom-v2"
npm install        # one-time online setup
npm test           # runs full v2.1 integration & security tests
npm start
```

Open:
- **Host PC:** `http://localhost:3001` *(no cert warning)*
- **Phones on same Wi-Fi / hotspot:** `https://<HOST-LAN-IP>:3000` *(or scan QR)*

> **PC-hosted APK updates (optional):** Place a signed APK inside `classroom-v2/releases/` so `/api/app/version` and `/api/app/download` serve it to phones over Wi-Fi.
>
> **Regenerate TLS cert if your Wi-Fi IP changes:**
> ```powershell
> & "C:\Program Files\Git\usr\bin\openssl.exe" req -x509 -newkey rsa:2048 -nodes -days 365 -keyout certs/key.pem -out certs/cert.pem -subj "/CN=<NEW-IP>" -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:<NEW-IP>"
> ```

---

## Quick Start — Android APK (`OfflineClassroomV2`)
- Project folder: `C:\Users\user\AndroidStudioProjects\OfflineClassroomV2`
- Built APK: `app\build\outputs\apk\debug\app-debug.apk`
- Package ID: `com.offlineclassroom.v2` (`versionCode = 3`, `versionName = "2.1"`)

### Demo Flow (2+ Phones or Phone + PC)
1. **Profile (once):** Open the **Profile** tab → save your name, role, roll no, branch, institution, and avatar color.
2. **Host Phone:** Go to **Host** → **Start Hosting Server** → **Auto Hotspot** (or regular Mobile Hotspot; Mobile Data **OFF** recommended for `Direct P2P`) → tap **Refresh IP**.
3. **Share:** Show the **Wi-Fi QR** (Auto Hotspot), **Classroom QR**, or **App APK QR** (for friends without the app).
4. **Student Phone / PC:** Connect to host Wi-Fi → **Scan QR** (or open link) → pin/trust the local host certificate fingerprint once → enter room (no need to re-type name).
5. **Updates:** On future releases signed with the same key, classmates open the **Updates** tab → **Check Host for Update** → **Download & Install**.

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| PC browser can't reach phone host | Confirm both are on the same Wi-Fi hotspot, VPN is OFF, and test `https://<host-ip>:3000/health`. |
| Phone can't reach PC host | Set Windows Wi-Fi profile to **Private** and allow **Node.js / TCP port 3000** in Windows Firewall. |
| "Host Certificate Changed!" warning | Expected if the Android host restarted (generates a fresh self-signed cert). Otherwise verify the host IP before tapping **Trust New Cert**. |
| Video badge shows `Relay` instead of `P2P` | Expected when Mobile Data is ON or hotspot blocks UDP — voice/video/files still work! Turn host Mobile Data OFF for faster `P2P`. |
| Update install fails ("App not installed") | Both APKs must be signed with the exact same signing key, and "Install unknown apps" must be allowed once. |
| Big classroom (15–30 students) | Phone hotspots cap at ~5–10 devices; use an offline Wi-Fi router with AP Isolation OFF. |

---

## Architecture Docs
See [../docs/README.md](../docs/README.md) for the full architecture, WebSocket v2 + binary relay protocol, UI/UX design system, and Phase 0–7 test gates.
