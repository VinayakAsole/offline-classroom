# Offline Classroom v2.1.1

100% offline local Wi-Fi classroom app for **Phone ↔ Phone** and **Phone ↔ PC** live video, audio, screen sharing, room chat, QR join/scan, 50 MB file sharing, and offline APK sharing — **zero internet required after setup**.

---

## Download Android App (APK)

- **Latest Build:** [`releases/offline-classroom-v2.1.1.apk`](releases/offline-classroom-v2.1.1.apk)
- **Version:** `v2.1.1` (`versionCode = 4`)
- **Package ID:** `com.offlineclassroom.v2`
- **Size:** `15,300,353` bytes (~14.6 MB)
- **SHA-256:** `fb55d5b21e5c40f263f77dc9bd8e00209e4b53ce10c25e9d0d498a2297919121`
- **Requirements:** Android 7.0+ (API 24+)

> **Note:** Allow *"Install unknown apps"* once when sideloading. Future updates signed with the same key automatically keep your saved profile and granted permissions.

---

## Screenshots

| Mobile Dashboard & How It Works | QR & Offline APK Sharing | Desktop Live Classroom |
| :---: | :---: | :---: |
| ![Mobile Dashboard](screenshots/dashboard-mobile.png) | ![QR Share Modal](screenshots/qr-share-mobile.png) | ![Desktop Live Room](screenshots/live-room-desktop.png) |

---

## Features

- **Clean First-Run Setup (Saved Across Updates):**
  1. Branded splash screen checking saved setup.
  2. **Step 1 — Permissions** *(Camera, Microphone, Notifications, Wi-Fi/Hotspot — first run only, skipped if already granted)*.
  3. **Step 2 — One-Time Profile** *(Name, Role, Roll No, Branch, Institution, Avatar Color)* saved in Android `SharedPreferences` / `localStorage` and synced to the WebView via `AndroidProfileBridge` so you never re-type your name.
  4. Returning/updated users skip setup straight to the **Dashboard** with **Institution** header and **How It Works** 3-step guide.
- **Native Android Host App (`android/`):**
  - 5-tab bottom navigation bar (`Home`, `Host`, `Rooms`, `Updates`, `Profile`) with crisp vector icons and graduation-cap brand logo.
  - Embedded HTTPS/WSS server in a Foreground Service with `LocalOnlyHotspot` + Wi-Fi QR and automatic TLS cert refresh when hotspot IP changes.
  - Built-in **Share App (.apk) Offline** QR code in the **Updates** tab serving the installed APK directly from the phone over Wi-Fi.
  - Full-screen chrome-less WebView with Back-button confirmation inside live classrooms and **SHA-256 TLS cert fingerprint pinning** (`oc_v21_cert_pins`).
- **Hybrid Video & Audio:**
  - Tries direct **WebRTC P2P** first; automatically falls back to **WSS Binary Media Relay** (16 kHz mono G.711 µ-law audio + `320×240` JPEG video @ 5 fps) after 4s if a mobile hotspot blocks UDP.
  - **Front & Back Camera Switch** (`Flip camera`) via `replaceTrack()` in P2P and relay capture switch (mirrors only front camera self-preview).
- **Reliable HTTP File Sharing:**
  - Streaming binary upload/download (`POST /api/files`, `GET /api/files/:id`) up to **50 MB per file / 200 MB per room** with progress bar, attachment headers, and automatic cleanup when rooms empty.
- **Classroom Security & Host Controls:**
  - Optional 4–6 digit **Room PIN** with brute-force lockout (5 wrong tries → 30s cooldown).
  - Server-issued `hostToken` for **Lock Room**, **Set PIN**, **Mute**, **Kick**, and automatic host promotion on disconnect.
  - **Attendance CSV** export (`/api/rooms/:roomId/attendance.csv`) with spreadsheet formula-injection neutralization.
  - Per-socket chat rate limiting (250 ms), zero external CDNs, and **zero Termux dependency**.

---

## Project Structure

```text
offline-classroom/
├── android/          # Android Studio project (Kotlin + Jetpack Compose, v2.1.1)
├── web/              # Node.js HTTPS/WSS server + shared HTML/CSS/JS frontend
├── releases/         # Ready-to-install Android APK (v2.1.1)
├── screenshots/      # Verified mobile & desktop app screenshots
├── docs/             # Architecture, protocol, UI/UX, and phase test plan
└── README.md
```

---

## Quick Start

### Option 1 — Android App (No PC Needed)
1. Install [`releases/offline-classroom-v2.1.1.apk`](releases/offline-classroom-v2.1.1.apk) on phones (or open `android/` in Android Studio and build).
2. Complete the one-time **Permissions → Create Profile** setup.
3. **Host Phone:** Go to **Host** → **Start Hosting Server** → **Auto Hotspot** (or turn on Phone Hotspot with Mobile Data **OFF** for fastest P2P) → tap **Refresh IP**.
4. **Students / PC:** Connect to the host Wi-Fi → scan the **Classroom QR** (or open the shown `https://<IP>:3000/?room=class-101` link) → pin/trust the local host certificate once → enter the classroom.
5. **Share App Offline:** Go to **Updates** to show the **App APK QR** so classmates can install the APK without internet.

### Option 2 — PC Host (Node.js)
```bash
cd web
npm install        # one-time online setup
```

Generate a self-signed TLS cert for your PC's Wi-Fi IP (`certs/` is git-ignored):
```bash
mkdir -p certs
openssl req -x509 -newkey rsa:2048 -nodes -days 365 \
  -keyout certs/key.pem -out certs/cert.pem \
  -subj "/CN=<YOUR-LAN-IP>" \
  -addext "subjectAltName=DNS:localhost,IP:127.0.0.1,IP:<YOUR-LAN-IP>"
```

Run tests and start the server:
```bash
npm test
npm start
```

Open:
- **Host PC:** `http://localhost:3001` *(no cert prompt)*
- **Phones on same Wi-Fi / hotspot:** `https://<YOUR-LAN-IP>:3000` *(or scan QR)*

> To serve an APK from the PC host at `/api/app/download`, copy `releases/offline-classroom-v2.1.1.apk` to `web/releases/offline-classroom.apk`.

---

## Troubleshooting

| Issue | Fix |
| :--- | :--- |
| Phone can't reach PC host | Set Windows Wi-Fi profile to **Private** and allow **Node.js / TCP port 3000** in Windows Firewall. |
| PC can't reach phone host | Confirm both are on the same hotspot, VPN is OFF, and test `https://<host-ip>:3000/health`. |
| `"Host Certificate Changed!"` warning | Expected if the Android host restarted (generates a fresh self-signed cert). Otherwise verify host IP before tapping **Trust New Cert**. |
| Video shows `Relay` instead of `P2P` | Expected when Mobile Data is ON or hotspot blocks UDP — video/audio/files still work. Turn host Mobile Data OFF for faster P2P. |
| Large classrooms (15–30+ students) | Phone hotspots typically cap at ~5–10 devices; use an offline Wi-Fi router with AP Isolation OFF. |

---

## Documentation
- [Architecture](docs/01_architecture.md)
- [WebSocket v2 & Binary Relay Protocol](docs/02_protocol_and_api.md)
- [UI/UX Flow](docs/03_ui_ux_flow.md)
- [Phase Plan & Tests](docs/04_phase_plan_and_tests.md)

---

## License
Released under the [MIT License](LICENSE).
