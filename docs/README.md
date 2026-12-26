# Offline Classroom v2 — Master Plan & Honest Diagnosis

This is **Phase 0 (Planning)** for rebuilding **Offline Classroom** cleanly from scratch so that **Phone ↔ PC** and **Phone ↔ Phone** connect reliably over local Wi-Fi — **with zero internet, zero Termux, and user-friendly recovery when networks misbehave**.

> **Rule for v2:** Every phase ends with a **real-device test gate**. We do not move to the next phase until the current phase actually works on both **Phone ↔ PC** and **Phone ↔ Phone**.

---

## 1. Why v1 Failed on Real Devices (Proven by Live Traces)

When we probed your live phone host (`https://10.99.239.57:3000`) from your PC:

| Feature | v1 Result | Exact Root Cause |
| :--- | :--- | :--- |
| Server `/health`, HTML/CSS/JS, QR | Worked (`200 OK`) | TCP/HTTPS over hotspot works cleanly |
| WebSocket `/ws` signaling & chat | Worked (`gotChat: true`, `gotOffer: true`) | Same-port WSS works cleanly |
| **Video & Audio (WebRTC)** | **Failed** | Phone WebView only sent cellular 464XLAT ICE candidates (`192.0.0.4`, `network-cost 999`) instead of hotspot IP (`10.99.239.57`). With no offline TURN/relay, WebRTC UDP had zero reachable path |
| **P2P File Sharing** | **Failed** | Depended on WebRTC `RTCDataChannel` (same blocked UDP path) + base64 relay + Android WebView ignored `<a download>` on `blob:` URLs |
| **Join Screen in Android WebView** | **Clipped/blank** | Nested `height: 100dvh; overflow: hidden;` on Dashboard + chunked asset responses without `Content-Length` + stale WebView cache |
| **QR Scan** | **Missing in v1** | Only QR *generation* was built first; scanning was added as a patch later |
| **UX / Error Clarity** | **Confusing** | Too many hidden states; errors looked like "nothing happened" instead of showing exact fixes |

**Key lesson:** Because **HTTPS + WSS on port `3000` already works 100%** between Phone ↔ PC and Phone ↔ Phone, v2 builds **guaranteed fallbacks directly on top of HTTPS + WSS** instead of relying solely on fragile hotspot WebRTC UDP.

---

## 2. What Changes in v2 (Built Right From Day 1)

1. **Guaranteed Connectivity (Hybrid Media):**
   - **Primary:** Direct WebRTC LAN P2P (best quality, lowest latency).
   - **Automatic Fallback (after 4 s if ICE fails):** Switches that peer seamlessly to **WSS Media Relay** (16 kHz mono audio + adaptive `320×240` JPEG video at 5–8 fps) over the already-working `/ws` socket — works even when Mobile Data is ON or UDP/mDNS is blocked!
2. **Rock-Solid File & Notes Sharing (HTTP Streaming):**
   - Replaces fragile `RTCDataChannel` + `blob:` hacks with **`POST /api/files`** (multipart/raw upload) + **`GET /api/files/:id`** (`Content-Disposition: attachment`).
   - Works on **every** phone, laptop, iPhone, and Android WebView with native download progress and zero base64 bloat.
3. **One Shared Contract Across PC Server & Android APK:**
   - Exact same `public/` frontend + exact same HTTP & `/ws` v2 protocol on **both** Node.js (`server.js`) and Android Kotlin (`ClassroomServer.kt`).
4. **Connection Self-Test Before Joining:**
   - Users see clear green/amber/red checks (`Server`, `WebSocket`, `Wi-Fi IP`, `HTTPS`, `Camera`, `Mic`, `Mobile Data warning`) *before* entering the room — no more guessing why something didn't work.
5. **QR Code Generate + Scan Built In:**
   - Host shows **Wi-Fi QR** (when using Auto Hotspot) + **Room Join QR**.
   - Students scan with native **Android Scanner** (`zxing-android-embedded`) or **Web Scanner** (`BarcodeDetector` / phone Camera).
6. **Clean White & Blue UI — Zero Termux:**
   - Intro → Dashboard (sidebar) → Connection Check → Live Room.
   - Zero Termux references anywhere in web or Android app.

---

## 3. Planning Documents Index

| Doc | Contents |
| :--- | :--- |
| [01_architecture.md](./01_architecture.md) | System diagram, hybrid WebRTC + WSS relay design, HTTP file sharing, hotspot/TLS strategy, realistic limits |
| [02_protocol_and_api.md](./02_protocol_and_api.md) | Complete HTTP API, WebSocket v2 events, binary media relay frame format, security & validation rules |
| [03_ui_ux_flow.md](./03_ui_ux_flow.md) | User-friendly screen flow, white-blue design tokens, permissions UX, Android Host/Join screens, error messages |
| [04_phase_plan_and_tests.md](./04_phase_plan_and_tests.md) | Fresh folder structure, Phases 0–7 step-by-step tasks, mandatory Phone↔PC & Phone↔Phone test gates, troubleshooting |

---

## 4. Confirm These 4 Decisions Before Phase 1 Coding

1. **Where to build v2:** Create a fresh `v2/` subfolder inside `f:\S\project for git\classroom\` (and a fresh Android project folder `OfflineClassroomApp`), keeping the old code untouched as reference until v2 passes all tests? *(Recommended.)*
2. **File size cap for HTTP sharing:** **50 MB** per file (auto-deleted when the room empties or server stops)? *(Recommended.)*
3. **Relay fallback trigger:** Automatically switch a peer from WebRTC P2P to **WSS Media Relay** if WebRTC isn't connected within **4 seconds** (plus a manual **Switch to Relay / Retry P2P** toggle in Room Settings)? *(Recommended.)*
4. **TLS certificates for demos:** Keep zero-setup self-signed SAN cert as default (with clear 1-time prompt guide), and optionally support a downloadable local root CA later? *(Recommended.)*
