# 03 — User-Friendly UI/UX Flow (White & Blue Design System)

Goal: A classmate opening the app for the **first time** should understand what to tap in **3 seconds** — zero technical jargon, zero silent failures, zero clipped screens.

---

## 1. Visual Design System (Consistent on Web & Android)

| Token | Color | Usage |
| :--- | :--- | :--- |
| Canvas | `#F1F5F9` | Soft cool gray-blue page background |
| Surface | `#FFFFFF` | Cards, header bar, sidebars, modals |
| Blue Tint | `#EFF6FF` / `#DBEAFE` | Active sidebar item, self chat bubble, IP badge, highlights |
| Primary Blue | `#2563EB` (`#1D4ED8` hover) | Primary buttons, logo box, active tab indicator |
| Border | `#E2E8F0` | Subtle 1 px borders (flat, zero heavy shadows/gradients) |
| Text | `#0F172A` / `#475569` | Primary headings & readable body copy |
| Status | Green `#15803D` / Amber `#B45309` / Red `#DC2626` | OK / Warning / Blocked states |

**Layout Rules (Fixes v1 WebView Clipping):**
- Intro & Dashboard use **normal document scrolling** (`min-height: 100dvh`, NOT locked `overflow: hidden`).
- Only the Live Room uses locked `height: 100dvh; overflow: hidden;` (`body.in-room`) so the control bar and chat input stay pinned cleanly.
- Mobile breakpoint `≤ 768 px`: sidebars become slide-over drawers; control bar wraps cleanly without ever overlapping Chat.

---

## 2. Web App Screens (4 Clear Steps, Zero Termux)

### Screen 1 — Intro (Welcome)
- Clean top bar: **Offline Classroom** logo, `LAN Ready` live status dot, **Open Dashboard** button.
- Hero: *"Your Classroom Without Internet"* — 1-sentence plain summary.
- 2 big buttons: **Open Dashboard** (primary) and **Join / Create Room** (secondary).
- 4 crisp feature cards: **QR Code Join**, **Reliable File Sharing**, **Video, Audio & Screen Share**, **Host from Web or Android App**.

### Screen 2 — Dashboard (Left Sidebar)
3 clean navigation items (no Termux!):
1. **Overview** — real stats (`Server`, `Online Students`, `Active Rooms`, `Connection Warnings`), active rooms list with 1-tap **Join**, and quick actions (**Create / Join Room**, **Show QR Code**, **Connection Test**).
2. **Join / Create Room** —
   - Inputs: **Your Name**, **Room Name** (entering a new name creates/hosts it automatically!), **Join Mode** (`Video + Audio`, `Audio Only`, `Chat & Files Only`).
   - **Device & Connection Check Card** (auto-runs before joining!):
     - `Server (/health)` → `OK` / `Offline`
     - `Live Link (/ws)` → `OK (4 ms)` / `Retrying...`
     - `Secure Link (HTTPS)` → `OK` / `Open https:// URL`
     - `Camera` & `Microphone` → `Allowed` / `Needed` / `Blocked` + **Allow Camera & Mic** button
     - Displays clear amber warning if host reports Mobile Data (`192.0.0.x`).
   - **Scan QR Code** button (uses `BarcodeDetector` on Chrome Android; clear tip on other browsers).
   - Primary button: **Enter Classroom** (inline red message if Name or Room is blank — never silent!).
3. **QR Code Join** — Room name input, live 220×220 offline SVG QR code, scan URL preview, **Copy Link**, and **Update QR**.

### Screen 3 — Live Room (3-Column Layout)
- **Top Bar:** Logo, room pill (`class-101`), live status pill (`LAN Ready`), **People** drawer button, **Chat & Files** drawer button.
- **Left Sidebar (`Room Details` & `Participants`):**
  - Room Name, Host IP (click to copy), **Connection Mode pill** (`Direct P2P` / `Wi-Fi Relay` / `Mixed`), **Show QR Code** button.
  - Small **Connection Help / Switch Mode** toggle (`Auto` / `Force Relay` — super handy if hotspot video glitches!).
  - Participants list with circular blue initials, live mic/cam/screen icons, and small `P2P` or `Relay` tag.
- **Center Stage:**
  - Clean responsive tile grid (video frame or initials avatar when cam is off) with name pill + state pill (`You`, `P2P`, `Relay`, `Presenting`, `Connecting...`).
  - Centered floating white pill control bar: **Mic**, **Camera**, **Screen Share** *(desktop only)*, **QR**, **Copy URL**, red **Leave** (all icon buttons carry `title` + `aria-label`).
- **Right Sidebar (2 Tabs):**
  - **Chat:** XSS-safe message bubbles (light blue right for self, soft gray left for others), empty hint, auto-scroll, capped 100-msg history.
  - **Files:** Clean upload button + live `0–100%` HTTP upload progress bar + list of shared files with sender, size, and **Download** button (real `GET /api/files/:id` attachment download).

---

## 3. Native Android App Screens (Simple 3-Screen Wizard)

### Screen A — Home
- **Offline Classroom** logo card.
- **Permissions Strip:** `Camera`, `Microphone`, `Notifications`, `Wi-Fi / Hotspot` with 1-tap **Allow All** button (and clear tip if permanently denied → opens App Info settings).
- **Host a Classroom** (primary blue button) → starts Foreground Service & opens Screen B.
- **Join a Classroom** card:
  - Host URL box (remembers last connected URLs automatically!)
  - **Scan QR Code** button (scans **both** Classroom URL QR and Wi-Fi Hotspot QR!)
  - **Join Room** button → opens Screen C.
- Subtle **Host Settings** shortcut (Hotspot Settings).

### Screen B — Host Dashboard
Guided **Step 1 → Step 2 → Step 3** flow (impossible to get lost!):
1. **Step 1 — Start Wi-Fi Hotspot**
   - Clear banner: *"Tip: Keep Mobile Data OFF on this phone for faster Direct P2P video (Relay mode works even if ON)."*
   - **Auto Hotspot** (`LocalOnlyHotspot` → displays SSID, password, **Wi-Fi QR Code**!) **or** **Hotspot Settings** shortcut.
   - Automatic IP refresh button (re-checks Wi-Fi IP and regenerates TLS cert if IP changed!).
2. **Step 2 — Share Room QR**
   - Room Name input + crisp **Join Room QR Code** + copyable `https://<lan-ip>:3000/?room=<id>`.
   - Live status badge: `Server Live • 3 students • 0 errors`.
3. **Step 3 — Enter Room**
   - **Enter Classroom** button (loads `http://127.0.0.1:3001/?room=<id>` — zero cert warning on the host phone!).
- Collapsible **Diagnostics & Logs** box (live join/leave, upload sizes, WebView JS errors — great for troubleshooting & B.Tech demo!).
- **Stop Hosting** button (cleanly shuts down server, hotspot, and deletes temp files).

### Screen C — Classroom WebView
- Slim white top bar: `← Back` + current host URL.
- Full-screen `WebView` with:
  - Camera & Mic auto-grant (only after Android runtime permissions are granted).
  - Native file picker (`onShowFileChooser`) for uploading PDFs/images/notes.
  - Native `DownloadListener` → Android `DownloadManager` (or `MediaStore.Downloads` save!) for `GET /api/files/:id`.
  - Safe `onReceivedSslError` prompt **only** for private LAN IPs.
  - Live JS console error forwarding to Host **Diagnostics & Logs**.

---

## 4. Friendly Error Messages (Never Silent, Always Actionable)

| Situation | Message Shown to User |
| :--- | :--- |
| Blank Name or Room | `"Please enter your name to join or create a room."` |
| Phone opened `http://` (not `https://`) | `"Camera & mic require a secure link. Scan the QR code or open https://<host-ip>:3000."` |
| Camera/Mic denied | `"Permission blocked. Tap the lock icon in the address bar → Allow Camera & Mic — or switch to Chat & Files Only."` |
| Host has Mobile Data ON (`192.0.0.x`) | `"Host Mobile Data detected — switched video/audio to Wi-Fi Relay so everyone still connects. Turn Mobile Data OFF for faster HD video."` |
| WebRTC failed after 4 s | `"Direct P2P blocked on this Wi-Fi — automatically switched to Wi-Fi Relay mode."` |
| Upload > 50 MB | `"File is too large (max 50 MB). Try compressing or splitting the PDF."` |
| Server disconnected | `"Connection to host lost. Trying to reconnect automatically..."` |
| Self-signed cert on phone browser | Onboarding card: *"On Chrome/Edge, tap Advanced → Proceed once."* |
