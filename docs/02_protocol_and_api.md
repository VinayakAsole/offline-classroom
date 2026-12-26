# 02 — HTTP API, WebSocket v2 Protocol & Security Contract

Both the **Node.js server (`server.js`)** and the **Android Kotlin server (`ClassroomServer.kt`)** MUST implement this exact contract identically so **any client works with any host**.

---

## 1. HTTP / HTTPS Endpoints

| Method | Path | Response | Notes |
| :--- | :--- | :--- | :--- |
| `GET` | `/` and static files | `text/html`, `text/css`, `application/javascript`, etc. | Always send exact **`Content-Length`** + `Cache-Control: no-store` on HTML/CSS/JS (prevents Android WebView clipping & stale cache) |
| `GET` | `/health` | `200 application/json` | Server status, LAN URLs, active rooms, warnings |
| `GET` | `/api/qr?room=<id>` | `200 image/svg+xml` | Offline SVG QR pointing to `https://<best-lan-ip>:3000/?room=<id>`. Rejects external `?url=` values with `400` |
| `POST` | `/api/files?room=<id>&senderId=<id>&name=<filename>` | `201 application/json` | Streams raw request body (max **50 MB**) to temp file; validates `senderId` is inside `room`; broadcasts `file-shared` over `/ws` |
| `GET` | `/api/files/:fileId` | `200` file stream | Sends `Content-Disposition: attachment; filename="<safe>"`, `Content-Length`, and `X-Content-Type-Options: nosniff` |
| `DELETE` | `/api/files/:fileId?senderId=<id>` | `200 application/json` | Optional cleanup by uploader |

### `/health` Response Schema
```json
{
  "ok": true,
  "protocolVersion": 2,
  "hostType": "android",
  "uptime": 42,
  "totalUsers": 3,
  "rooms": [{ "roomId": "class-101", "count": 3 }],
  "lanUrls": ["https://192.168.43.1:3000"],
  "warnings": [],
  "maxFileBytes": 52428800,
  "relaySupported": true
}
```
> If the host detects a cellular CLAT interface (`192.0.0.*`) or no Wi-Fi/hotspot IP at all, it includes a human-readable string in `warnings[]` (e.g., `"Cellular Mobile Data detected — turn Mobile Data OFF for best direct video speed."`).

---

## 2. WebSocket v2 (`/ws`) — Control & Chat (JSON Text Frames)

Envelope format:
```json
{ "event": "<event-name>", "data": { ... } }
```

### Client → Server
| Event | Payload | Validation |
| :--- | :--- | :--- |
| `ping` | `{ "t": 1734920000000 }` | Echoed back immediately as `pong` for real RTT check |
| `join-room` | `{ "roomId", "username", "micOn", "camOn", "transport": "p2p" }` | `roomId`: lowercase `[a-z0-9-_]`, max 32; `username`: trimmed, max 24 |
| `leave-room` | `{}` | Removes user, deletes empty room history & temp files |
| `media-state` | `{ "micOn", "camOn", "sharing", "transport": "p2p" \| "relay" }` | Booleans + enum check only |
| `offer` | `{ "target", "offer" }` | Same-room check on `sender` and `target` |
| `answer` | `{ "target", "answer" }` | Same-room check on `sender` and `target` |
| `ice-candidate` | `{ "target", "candidate" }` | Same-room check on `sender` and `target` |
| `chat-message` | `{ "message" }` | Server uses stored `username` & `roomId` (never trusts client!); max 500 chars |
| `relay-toggle` | `{ "target", "mode": "relay" \| "p2p" }` | Same-room check; coordinates clean switch between WebRTC and Relay |

### Server → Client
| Event | Payload |
| :--- | :--- |
| `welcome` | `{ "id": "<12-char-id>", "protocolVersion": 2, "relaySupported": true }` |
| `pong` | `{ "t": 1734920000000 }` |
| `room-joined` | `{ "roomId", "username", "participants": [...], "chatHistory": [...], "files": [...] }` |
| `user-joined` | `{ "socketId", "username", "micOn", "camOn", "sharing", "transport" }` |
| `user-left` | `{ "socketId", "username" }` |
| `media-state` | `{ "socketId", "micOn", "camOn", "sharing", "transport" }` |
| `offer` / `answer` / `ice-candidate` | `{ "from", ... }` (same-room relayed) |
| `chat-message` | `{ "id", "username", "senderId", "message", "time" }` |
| `file-shared` | `{ "id", "name", "size", "mime", "senderId", "senderName", "downloadUrl", "time" }` |
| `relay-toggle` | `{ "from", "mode" }` |
| `error` | `{ "code", "message" }` (shown cleanly in UI status bar — never silent!) |

---

## 3. WebSocket v2 (`/ws`) — Media Relay (Binary Frames)

When a peer switches to **Wi-Fi Relay** mode, audio and video travel as tiny **binary WebSocket frames** (zero base64 overhead!):

```text
Byte 0       : frameType  (0x01 = audio µ-law 16kHz mono, 0x02 = video JPEG)
Byte 1..12   : senderId   (12 ASCII bytes, space-padded — overwritten by server!)
Byte 13..    : raw payload (PCM µ-law chunk OR JPEG image bytes)
```

### Rules
- **Server overwrites bytes 1..12** with the authenticated sender's real `socketId` before broadcasting to the sender's room (prevents spoofing).
- **Audio chunk:** ~20 ms–40 ms (`320`–`640` bytes per frame at `16 kHz` 8-bit µ-law) — tiny, low-latency, instant playback via Web Audio API.
- **Video frame:** `320×240` JPEG (quality `0.55`, max **64 KB** per frame, `4–6 fps`). Server drops frames > 64 KB or when a receiver's send buffer backs up (prevents lag buildup!).
- **Self-skip:** Server never echoes a sender's own media frames back to them.
- **Target room filtering:** Only peers in the sender's room whose `transport === "relay"` (or who are listening in `relay` mode) receive relay frames, saving Wi-Fi bandwidth!

---

## 4. Security & Robustness Checklist

- [ ] **XSS-free rendering:** Every username, room name, chat message, and filename rendered via `textContent` (never `innerHTML`).
- [ ] **No path traversal:** File serving resolves strictly by server-generated UUID `fileId` (`Map<fileId, FileMeta>`), never by client-supplied filesystem paths.
- [ ] **Safe download headers:** `Content-Disposition: attachment` + `X-Content-Type-Options: nosniff` + sanitized filename (strip `/ \ : * ? " < > |` and control chars).
- [ ] **Same-room authorization:** `offer`, `answer`, `ice-candidate`, `relay-toggle`, `POST /api/files`, and relay media frames all verify the sender actually joined that room.
- [ ] **Origin / QR restriction:** `/api/qr` only encodes this server's own localhost/LAN URLs (never arbitrary external URLs).
- [ ] **Upload cap & cleanup:** Max **50 MB** per file, max **200 MB** total per room; auto-deleted when the room empties or server shuts down.
- [ ] **Zero external CDNs:** Zero Google Fonts, Tailwind CDNs, or external icon packs — 100% offline.
- [ ] **No Termux anywhere:** Zero Termux instructions or references in web UI, Android app, or docs.
