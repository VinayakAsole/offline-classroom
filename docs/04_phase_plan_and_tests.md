# 04 — Phase-by-Phase Build Plan & Real-Device Test Gates

Every phase produces a **working, testable increment**. Do **not** start the next phase until the current phase's **Test Gate** passes on real devices (`Phone ↔ PC` and `Phone ↔ Phone`).

---

## 1. Clean v2 Project Structure (Zero Bloat)

Keep the old v1 files untouched as reference while building v2 cleanly:

```text
classroom-v2/                         # Fresh Node.js + shared web frontend
├── certs/                            # Git-ignored SAN TLS cert & key
├── public/                           # Shared identically by Node.js AND Android APK
│   ├── index.html                    # Intro, Dashboard, Room, QR/Scan modals (zero Termux)
│   ├── styles.css                    # White & blue CSS (normal scroll on Dash, locked in Room)
│   ├── app.js                        # UI router, self-test, WebSocket v2, HTTP files
│   ├── media.js                      # WebRTC P2P + automatic WSS Relay (audio µ-law / JPEG)
│   ├── icon.svg
│   ├── manifest.webmanifest
│   └── sw.js
├── test/
│   └── integration.test.js           # Automated HTTP, WS v2, file upload/download, security tests
├── .gitignore
├── package.json                      # express, ws, qrcode (3 tiny deps only!)
└── server.js                         # HTTPS (:3000) + localhost HTTP (:3001) + WS v2 + /api/files

OfflineClassroomAndroid/              # Fresh Kotlin Jetpack Compose project (AGP 9.x)
└── app/src/main/
    ├── assets/public/                # Exact copy of classroom-v2/public/
    ├── AndroidManifest.xml
    └── java/com/offlineclassroom/app/
        ├── MainActivity.kt           # Home, Host Wizard, WebView, QR Scanner, DownloadManager
        ├── ClassroomHostService.kt   # Foreground Service + LocalOnlyHotspot + cert regen
        ├── ClassroomServer.kt        # NanoWSD: static, /health, /api/qr, /api/files, WS v2 + binary relay
        └── ClassroomSupport.kt       # LAN IP filter (rejects 192.0.0.*), ZXing QR, BouncyCastle TLS
```

*(Splitting `media.js` out of `app.js` keeps each file short, readable, and easy to explain in a B.Tech viva!)*

---

## 2. Phases & Mandatory Exit Criteria

### Phase 0 — Planning & Approval *(Current Phase)*
- [x] Root-cause diagnosis from live phone traces (`192.0.0.4` cellular ICE, `blob:` WebView download, WebView clipping).
- [x] Complete v2 docs created under `docs/`.
- **Gate:** User reviews & confirms the 4 decisions in [docs/README.md](./README.md#4-confirm-these-4-decisions-before-phase-1-coding).

---

### Phase 1 — Core Node Server, WS v2 & Self-Test Diagnostics
- Build `classroom-v2/server.js` implementing [02_protocol_and_api.md](./02_protocol_and_api.md):
  - `GET /health` (LAN IPs excluding `192.0.0.*` / virtual adapters, warnings, room counts).
  - `GET /api/qr?room=<id>` (offline SVG, rejects external URLs).
  - `POST /api/files` & `GET /api/files/:id` (streaming temp file upload/download, 50 MB cap, auto-cleanup).
  - `WSS /ws` (control JSON + `ping`/`pong` + binary media relay framing with server-stamped `senderId`).
  - Both HTTPS (`0.0.0.0:3000`) and localhost-only HTTP (`127.0.0.1:3001`).
- Generate fresh SAN cert matching current Wi-Fi IP.
- Write `test/integration.test.js` verifying every endpoint, 2-client WS signaling, file upload/download, cross-room isolation, and binary frame relay.
- **Test Gate 1:** `npm test` passes 100%, and **both** PC Chrome and Phone Chrome return valid JSON from `/health` over Wi-Fi.

---

### Phase 2 — White & Blue UI Shell + QR Generate & Scan
- Build `public/index.html`, `public/styles.css`, and routing part of `public/app.js` per [03_ui_ux_flow.md](./03_ui_ux_flow.md):
  - Intro → Dashboard (`Overview`, `Join / Create Room`, `QR Code Join`) → Live Room.
  - Zero Termux text anywhere.
  - Normal scrolling on Intro & Dashboard (`min-height: 100dvh`), locked viewport only in `body.in-room`.
  - Pre-join **Device & Connection Check Card** (`/health`, `/ws` ping RTT, HTTPS, Camera, Mic, Mobile Data warning).
  - Web QR Scanner modal (`BarcodeDetector` on Chrome Android).
  - Offline PWA (`manifest.webmanifest`, `icon.svg`, `sw.js`).
- **Test Gate 2:** Verified at desktop (`1280×800`), tablet (`910×663`), and mobile (`390×844`) with zero overlap, zero clipping, and zero JS console errors.

---

### Phase 3 — Rooms, Presence, Permissions & Safe Chat
- Wire full `join-room`, `room-joined`, `user-joined`, `user-left`, `media-state`, `leave-room`, reconnect rejoin, and XSS-safe chat with 100-message capped history.
- Inline error banners for blank Name/Room, denied permissions, or server disconnect.
- **Test Gate 3:** **PC ↔ Phone** and **Phone ↔ Phone** join `class-101`, send/receive chat + `<img src=x onerror=alert(1)>` XSS test, toggle Wi-Fi briefly to confirm reconnect, leave cleanly (old tile disappears).

---

### Phase 4 — Reliable HTTP File & Notes Sharing
- Wire file picker → `POST /api/files` with live XHR `0–100%` progress bar → room-wide `file-shared` card → real `GET /api/files/:id` attachment download.
- Enforce 50 MB file cap, sanitized filename, `X-Content-Type-Options: nosniff`, and auto-delete temp files when the room empties.
- **Test Gate 4:** Send a **PDF**, an **image**, and a **15 MB file** across **Phone → PC**, **PC → Phone**, and **Phone → Phone**; verify each downloads and opens cleanly, and temp files delete after everyone leaves.

---

### Phase 5 — Hybrid Audio, Video & Screen Share (`media.js`)
- **Step 5a — Direct WebRTC P2P:** Explicit `.toJSON()`, `recvonly` transceivers for audio-only/chat-only peers, `iceConnectionState` + `connectionState` tracking, 1-shot `iceRestart`, `192.0.0.x` cellular detection, bandwidth cap (`480×360` @ `15–24 fps`).
- **Step 5b — Automatic WSS Media Relay Fallback:**
  - Trigger automatically if ICE isn't `connected`/`completed` after **4 seconds** (or user clicks **Force Relay** in Room Details).
  - Audio: `16 kHz` mono **8-bit µ-law** capture (`AudioWorklet` with clean fallback) + Web Audio playback queue.
  - Video: `320×240` JPEG capture (`4–6 fps`, quality `0.55`) rendered directly into peer's tile `<img>`.
  - Clear tile badge (`P2P` vs `Relay`).
- **Step 5c — Controls:** Mute/Unmute Mic, Hide/Show Cam, Audio-Only / Chat-Only modes, Desktop Screen Share (`getDisplayMedia`, works on both P2P and Relay!).
- **Test Gate 5 (The Big One!):**
  - Test **Phone ↔ PC** with **Mobile Data OFF** → confirms **`P2P`** video + clear 2-way audio.
  - Test **Phone ↔ PC** with **Mobile Data ON** → confirms automatic switch to **`Relay`** with live 2-way audio + moving video!
  - Test **Phone ↔ Phone** → confirms live audio, video, chat, and files both ways!

---

### Phase 6 — Fresh Android APK (`OfflineClassroomAndroid`)
- Create a clean Kotlin Jetpack Compose project (reusing the verified AGP/Kotlin versions from your working Android Studio setup).
- Implement:
  - `ClassroomSupport.kt` (LAN IP filter rejecting `192.0.0.*`, ZXing QR Bitmap/SVG, BouncyCastle SAN TLS cert generated **after** hotspot IP is known!).
  - `ClassroomServer.kt` (exact HTTP + `/api/files` streaming + `/api/qr` + `/ws` JSON & binary relay contract from [02_protocol_and_api.md](./02_protocol_and_api.md), `Content-Length` + `Cache-Control: no-store`).
  - `ClassroomHostService.kt` (Foreground Service `specialUse`, `LocalOnlyHotspot` + Wi-Fi QR, **cert auto-regenerate** when hotspot IP changes).
  - `MainActivity.kt` (Permissions strip, Host 3-step wizard, **QR Scanner** for Room + Wi-Fi QRs, full-screen WebView with `MATCH_PARENT`, `onPermissionRequest`, `onShowFileChooser`, `DownloadListener` → `DownloadManager`, private-LAN-only SSL confirm dialog, live Diagnostics log).
- Copy `classroom-v2/public/` → `app/src/main/assets/public/` and build `app-debug.apk`.
- **Test Gate 6:** Install APK on **2 real Android phones** (no USB cable needed after install):
  - **Phone 1 (Host) ↔ Phone 2 (APK Join via QR scan)** — test video, audio, chat, and file download in **Airplane Mode + Wi-Fi Hotspot** (or offline router)!
  - **Phone 1 (Host) ↔ PC (Chrome)** — test video, audio, chat, file upload/download, and PC screen share!

---

### Phase 7 — Stress Test, Polish & Final Demo Prep
- 4–6 device simultaneous test (verify phone heat, battery, audio echo cancellation, and smooth Relay/P2P switching).
- Verify all automated checks (`npm test` + `./gradlew assembleDebug`).
- Write concise root `README.md` with 1-page setup & troubleshooting guide for B.Tech submission/viva.
- Archive or remove old v1 files only after user confirms v2 works cleanly.

---

## 3. Troubleshooting Quick Reference

| Symptom | Fast Check | Fix |
| :--- | :--- | :--- |
| Phone cannot open `https://<ip>:3000/health` | Same Wi-Fi? Windows Firewall? AP Isolation? | Turn on Private profile, allow TCP `3000`, disable router AP Isolation |
| Video shows `Relay` instead of `P2P` | Mobile Data ON or hotspot blocking UDP | Expected! Audio/video still work; turn Mobile Data OFF on host for faster `P2P` |
| Auto Hotspot fails with error code | Android OEM restriction or missing Nearby Wi-Fi permission | Allow Nearby Wi-Fi / Location, or tap **Hotspot Settings** and toggle regular Hotspot ON |
| Phone drops Wi-Fi ("No Internet") | Android Adaptive Wi-Fi / iOS Wi-Fi Assist | Tap *"Stay connected"* and disable auto-switch to mobile data |
| iPhone Safari won't connect `wss://` | Self-signed cert strictness on iOS | Use Chrome/Android, or install a trusted `mkcert` root CA on the iPhone |
