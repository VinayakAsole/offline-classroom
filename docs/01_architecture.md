# 01 — System Architecture & Hybrid Connectivity

## 1. High-Level Diagram

```text
                ┌────────────────────────────────────────────────────┐
                │        Host Device (PC Node.js OR Android APK)     │
                │  ┌──────────────────────────────────────────────┐  │
                │  │  HTTPS Server (:3000) + Local HTTP (:3001)   │  │
                │  │  • Static web UI (public/)  [Content-Length] │  │
                │  │  • GET  /health (LAN IPs, rooms, diag flags) │  │
                │  │  • GET  /api/qr (offline SVG QR code)        │  │
                │  │  • POST /api/files + GET /api/files/:id      │  │
                │  │  • WSS  /ws (signaling, chat, media relay)   │  │
                │  └──────────────────────────────────────────────┘  │
                └─────────────────────────┬──────────────────────────┘
                                          │ Offline Wi-Fi Hotspot / Router
                  ┌───────────────────────┼───────────────────────┐
                  ▼                       ▼                       ▼
         [Phone A (APK/Chrome)]  [Phone B (APK/Chrome)]  [Laptop (Chrome/Edge)]
```

### Key Design Rule: "One Working Pipe Guarantees Everything"
If a student can open `/health` and connect `/ws` on the host, **every single feature works**:
- **Chat & Presence** → WSS `/ws` (always works).
- **Files & Notes** → HTTP streaming `POST /api/files` & `GET /api/files/:id` + WSS notification (always works, zero `blob:` issues, native Android DownloadManager).
- **Audio & Video** →
  1. **Fast Path:** Direct **WebRTC LAN P2P** (`RTCPeerConnection` with `iceServers: []`, proper `.toJSON()`, `recvonly` transceivers).
  2. **Guaranteed Fallback:** If WebRTC ICE does not reach `connected`/`completed` within **4 seconds** (or fails due to `192.0.0.x` cellular IP / mDNS / firewall), automatically switch that peer to **WSS Media Relay**.

---

## 2. How the Hybrid Media Layer Works (Smart & Simple)

| Mode | Transport | Audio Spec | Video Spec | When Used |
| :--- | :--- | :--- | :--- | :--- |
| **Direct P2P** *(default)* | WebRTC (`DTLS-SRTP`) | Opus (echo-canceled) | `480×360` @ `15–24 fps` | Normal Wi-Fi router or hotspot with clean LAN ICE |
| **Wi-Fi Relay** *(auto fallback)* | WSS `/ws` binary frames (routed via host) | `16 kHz` mono **µ-law (8-bit)** (~16 KB/s per speaker) | `<canvas>` JPEG `320×240` @ `4–6 fps` (quality `0.55`, ~12–20 KB/frame) | Android hotspot with Mobile Data ON (`192.0.0.x`), mDNS failure, or UDP firewall block |
| **Audio-Only** | Either P2P or Relay | Same as above | Off | Saves battery/heat with 6+ students |
| **Chat + Files Only** | WSS + HTTP | Off (still receives others' audio/video if desired) | Off | Listeners or devices without camera/mic |

### Why µ-law PCM + JPEG for Relay Fallback (Instead of `MediaRecorder` WebM)?
- `MediaRecorder` WebM chunks break when a new peer joins mid-stream unless you cache/replay initialization segments and manage `MediaSource` buffers carefully (frequently buggy on Android WebView and iOS Safari).
- **µ-law 16 kHz audio** (`16 KB/s`) plays immediately via Web Audio API on **every** browser and WebView with zero codec mismatch.
- **JPEG frames** (`image/jpeg`) render cleanly on a `<img>` / `<canvas>` for late joiners with zero keyframe wait and automatic frame dropping if a phone's Wi-Fi slows down.
- **Honest tradeoff:** Relay mode has slightly higher latency (~150–400 ms) and lower video frame rate (`4–6 fps`) than Direct P2P — **far better than a blank screen and silence!** A subtle pill badge on each video tile clearly displays `P2P` or `Relay`.

---

## 3. File & Notes Sharing Architecture (HTTP Streaming)

Why **NOT** `RTCDataChannel` as primary in v2:
- `RTCDataChannel` fails whenever WebRTC ICE fails.
- Base64-over-WebSocket wastes 33% bandwidth and explodes RAM for 10+ MB PDFs.
- `<a download href="blob:...">` silently fails inside Android WebView.

**v2 HTTP File Flow (Works 100% Everywhere):**
1. Sender picks any PDF, image, PPT, DOC, ZIP, or note (default cap: **50 MB**).
2. Browser sends `POST /api/files?room=<room>&name=<encoded>&sender=<id>` with raw binary body (no base64!) and XHR upload progress bar (`0–100%`).
3. Host server streams bytes straight to a temp directory (`tmp/classroom-files/<fileId>` on Node; `cacheDir/classroom-files/<fileId>` on Android).
4. Server emits `{ event: "file-shared", data: { id, name, size, mime, senderId, senderName, downloadUrl, time } }` over `/ws` to everyone in the room.
5. Receiver taps **Download** → opens `GET /api/files/:id` with header `Content-Disposition: attachment; filename="..."` and exact `Content-Length`.
   - Desktop browsers show native download progress.
   - Android WebView hands it to `DownloadListener` → `DownloadManager` (or saves straight to `Downloads/`).
6. When the **last user leaves a room** (or server stops), the host automatically deletes that room's temp files so storage never fills up.

---

## 4. Network, Hotspot & TLS Strategy

### Host Options
| Host | Server | Best Capacity | Setup |
| :--- | :--- | :--- | :--- |
| **PC / Laptop (`server.js`)** | Node.js `express` + `ws` + `qrcode` | 2–6 P2P video / 6–12 Relay / 20+ Chat+Files | `npm start` on Windows/macOS |
| **Android APK (Native Kotlin)** | Embedded HTTP/HTTPS + WebSocket (`NanoWSD`) + ZXing + BouncyCastle | 2–4 P2P video / 4–8 Relay / 10+ Chat+Files | Tap **Start Hosting** |
| **Dedicated Offline Wi-Fi Router** *(recommended for big rooms)* | PC laptop connected to router (no internet cable needed) | Best stability; no phone hotspot 5–10 client cap | Disable AP/Client Isolation |

### IP Filtering Rule (Prevents Dead Links & Broken QR Codes)
Both `server.js` and Kotlin `ClassroomSupport.kt` **reject** non-LAN interfaces:
- Loopback: `127.*`
- Link-local: `169.254.*`
- **Cellular CLAT / 464XLAT: `192.0.0.*`** *(proven cause of the v1 phone bug!)*
- Virtual PC adapters: `WSL`, `Docker`, `Hyper-V`, `VirtualBox`, `VMware`

Priority order prefers:
1. `192.168.43.*` / `192.168.49.*` (Android Hotspot / Wi-Fi Direct)
2. Other `192.168.*` / `10.*` / `172.16–31.*` private LAN subnets

### TLS / Certificate Handling
- **Phones on Wi-Fi** MUST use **`https://<host-ip>:3000`** so mobile browsers allow camera, mic, and Web Audio.
- **Host Device itself** uses **`http://127.0.0.1:3001`** (loopback-only, never exposed on LAN!) so there is zero cert warning on the host laptop or host phone's WebView.
- **Self-signed SAN cert:** Always generated **after** detecting the current Wi-Fi/hotspot IP (and regenerated if the IP changes when hotspot starts!).
- **Android WebView `onReceivedSslError`:** Prompts `"Trust local classroom host?"` **only** for private LAN IPs (`10.*`, `192.168.*`, `172.16–31.*`, `localhost`, `127.0.0.1`); cancels everything else.
- **iOS Safari note:** Self-signed certs can block `wss://` on iOS unless a local root CA (`mkcert`) is trusted on the iPhone — clearly documented in onboarding.

---

## 5. Honest Real-World Limits

- **Android Hotspot Client Limit:** Most phones cap connected Wi-Fi devices at **5–10**. For 15–30 students, use a cheap offline Wi-Fi router (with AP Isolation OFF).
- **Android 10+ Hotspot Rule:** Apps cannot silently enable the regular Mobile Hotspot with a custom password. Our app offers **both** `LocalOnlyHotspot` (auto offline Wi-Fi + Wi-Fi QR) **and** a 1-tap shortcut to regular Hotspot Settings.
- **Full-Mesh CPU/Battery Limit:** Video rooms stay cool and smooth at **2–6 cameras** (use **Audio-Only** for extra students). For 20–40 simultaneous cameras, a future Phase 8 can swap the host to a local SFU (`LiveKit` / `Mediasoup`).
- **Desktop-Only Screen Share:** `getDisplayMedia()` is supported only on desktop Chrome/Edge/Firefox/Safari, not mobile Chrome/Safari.
- **In-Memory Rooms:** Chat history and active rooms reset when the host restarts (intentional for zero-database classroom simplicity).
