const express = require('express');
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const QRCode = require('qrcode');
const { WebSocketServer, WebSocket } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const HTTP_LOCAL_PORT = Number(process.env.HTTP_LOCAL_PORT) || 3001;
const KEY_PATH = path.join(__dirname, 'certs', 'key.pem');
const CERT_PATH = path.join(__dirname, 'certs', 'cert.pem');
const FILES_DIR = path.join(__dirname, 'tmp', 'classroom-files');
const RELEASES_DIR = path.join(__dirname, 'releases');

const APP_VERSION_CODE = 4;
const APP_VERSION_NAME = '2.1.1';
const PROTOCOL_VERSION = 2;

const MAX_ROOM_LEN = 32;
const MAX_NAME_LEN = 24;
const MAX_META_LEN = 32;
const MAX_MSG_LEN = 500;
const MAX_HISTORY = 100;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const MAX_ROOM_BYTES = 200 * 1024 * 1024;
const MAX_AUDIO_FRAME_BYTES = 4 * 1024;
const MAX_VIDEO_FRAME_BYTES = 64 * 1024;
const HEADER_LEN = 13;
const FRAME_AUDIO = 0x01;
const FRAME_VIDEO = 0x02;

const PIN_MAX_FAILS = 5;
const PIN_LOCK_MS = 30 * 1000;
const CHAT_MIN_INTERVAL_MS = 250; // simple spam guard per socket
const AVATAR_COLORS = new Set(['#2563eb', '#1d4ed8', '#0284c7', '#0d9488', '#4f46e5', '#475569']);

function cleanText(value, maxLen, fallback = '') {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().replace(/\s+/g, ' ');
  return trimmed ? trimmed.slice(0, maxLen) : fallback;
}

function cleanRoomId(value) {
  if (typeof value !== 'string') return 'class-101';
  const cleaned = value.trim().toLowerCase().replace(/[^a-z0-9-_]/g, '-').replace(/-+/g, '-');
  return cleaned.slice(0, MAX_ROOM_LEN) || 'class-101';
}

function cleanPin(value) {
  if (typeof value !== 'string') return '';
  const digits = value.replace(/\D/g, '').slice(0, 6);
  return digits.length >= 4 ? digits : '';
}

function cleanRole(value) {
  return value === 'faculty' ? 'faculty' : 'student';
}

function cleanColor(value) {
  return typeof value === 'string' && AVATAR_COLORS.has(value.toLowerCase()) ? value.toLowerCase() : '#2563eb';
}

function sanitizeFileName(value) {
  const base = path.basename(String(value || 'file'));
  const cleaned = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').trim().slice(0, 120);
  return cleaned || 'classroom-file';
}

function csvCell(value) {
  let s = String(value ?? '').replace(/\r?\n/g, ' ');
  // Neutralize spreadsheet formula injection (=, +, -, @, tab)
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

function cleanTransport(value) {
  return value === 'relay' ? 'relay' : 'p2p';
}

function getLocalIPs() {
  const virtualPattern = /(vethernet|wsl|docker|virtualbox|vmware|hyper-v|vbox|loopback)/i;
  const interfaces = os.networkInterfaces();
  const primary = [];
  const other = [];
  let hasCellularClat = false;

  for (const [name, addrs] of Object.entries(interfaces)) {
    for (const iface of addrs || []) {
      if (iface.family !== 'IPv4' || iface.internal) continue;
      if (iface.address.startsWith('169.254.')) continue;
      if (iface.address.startsWith('192.0.0.')) {
        hasCellularClat = true;
        continue;
      }
      const entry = { name, address: iface.address };
      (virtualPattern.test(name) ? other : primary).push(entry);
    }
  }
  primary.sort((a, b) => rankIp(a.address) - rankIp(b.address));
  return { primary, other, hasCellularClat };
}

function rankIp(ip) {
  if (ip.startsWith('192.168.43.')) return 0;
  if (ip.startsWith('192.168.49.')) return 1;
  if (ip.startsWith('192.168.')) return 2;
  if (ip.startsWith('10.')) return 3;
  return 4;
}

function isAllowedQrUrl(raw, allowedHosts) {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return allowedHosts.has(parsed.hostname);
  } catch {
    return false;
  }
}

function sendJson(ws, event, data) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ event, data }));
  }
}

function safeUnlink(filePath) {
  try {
    if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {}
}

function computeFileSha256(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function findReleaseApk(releasesDir) {
  if (!fs.existsSync(releasesDir)) return null;
  const preferred = path.join(releasesDir, 'offline-classroom.apk');
  if (fs.existsSync(preferred)) return preferred;
  const apk = fs.readdirSync(releasesDir).find((f) => f.toLowerCase().endsWith('.apk'));
  return apk ? path.join(releasesDir, apk) : null;
}

function createClassroomServer(tlsOptions, options = {}) {
  const filesDir = options.filesDir || FILES_DIR;
  const releasesDir = options.releasesDir || RELEASES_DIR;
  fs.mkdirSync(filesDir, { recursive: true });

  const app = express();
  const server = https.createServer(tlsOptions, app);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 128 * 1024 });

  // shortcut: room/chat/file/attendance state is in-memory; resets when host restarts
  const clients = new Map();      // id -> ws
  const users = new Map();        // id -> { username, role, rollNo, branch, avatarColor, roomId, micOn, camOn, sharing, transport, lastChatAt }
  const rooms = new Map();        // roomId -> { pin, locked, hostId, hostToken, institution, history, attendance }
  const filesById = new Map();    // fileId -> meta
  const pinAttempts = new Map();  // `${id}:${roomId}` -> { count, lockedUntil }
  let hostInstitution = cleanText(options.institution, 60, 'Offline Classroom');

  function getOrCreateRoom(roomId, creatorId, payload = {}) {
    let r = rooms.get(roomId);
    if (!r) {
      r = {
        roomId,
        pin: cleanPin(payload.pin),
        locked: false,
        hostId: creatorId,
        hostToken: crypto.randomBytes(16).toString('hex'),
        institution: cleanText(payload.institution, 60, hostInstitution),
        history: [],
        attendance: [], // { socketId, username, role, rollNo, branch, joinTime, leaveTime }
      };
      rooms.set(roomId, r);
    }
    return r;
  }

  function isHostAuthorized(roomId, id, hostToken) {
    const r = rooms.get(roomId);
    return Boolean(r && r.hostId === id && typeof hostToken === 'string' && hostToken === r.hostToken);
  }

  function getActiveRooms() {
    const counts = new Map();
    for (const u of users.values()) counts.set(u.roomId, (counts.get(u.roomId) || 0) + 1);
    return [...counts.entries()].map(([roomId, count]) => {
      const r = rooms.get(roomId);
      return {
        roomId,
        count,
        locked: Boolean(r?.locked),
        pinRequired: Boolean(r?.pin),
      };
    });
  }

  function toPublicFile(f) {
    return {
      id: f.id,
      name: f.name,
      size: f.size,
      mime: f.mime,
      senderId: f.senderId,
      senderName: f.senderName,
      downloadUrl: `/api/files/${encodeURIComponent(f.id)}`,
      time: f.time,
    };
  }

  function getRoomFiles(roomId) {
    return [...filesById.values()].filter((f) => f.roomId === roomId).map(toPublicFile);
  }

  function getRoomFileBytes(roomId) {
    let total = 0;
    for (const f of filesById.values()) if (f.roomId === roomId) total += f.size;
    return total;
  }

  function deleteRoomFiles(roomId) {
    for (const [id, f] of filesById.entries()) {
      if (f.roomId === roomId) {
        safeUnlink(f.diskPath);
        filesById.delete(id);
      }
    }
  }

  function getBaseLanUrl() {
    const { primary } = getLocalIPs();
    const port = server.address()?.port || PORT;
    const host = primary[0]?.address || '127.0.0.1';
    return `https://${host}:${port}`;
  }

  function toPublicUser(id, u, r) {
    return {
      socketId: id,
      username: u.username,
      role: u.role,
      rollNo: u.rollNo,
      branch: u.branch,
      avatarColor: u.avatarColor,
      isHost: Boolean(r && r.hostId === id),
      micOn: u.micOn,
      camOn: u.camOn,
      sharing: u.sharing,
      transport: u.transport,
    };
  }

  function getRoomParticipants(roomId, excludeId = null) {
    const r = rooms.get(roomId);
    const list = [];
    for (const [id, u] of users.entries()) {
      if (u.roomId === roomId && id !== excludeId) list.push(toPublicUser(id, u, r));
    }
    return list;
  }

  function broadcastToRoom(roomId, event, data, excludeId = null) {
    for (const [id, u] of users.entries()) {
      if (u.roomId === roomId && id !== excludeId) sendJson(clients.get(id), event, data);
    }
  }

  function leaveCurrentRoom(id) {
    const existing = users.get(id);
    if (!existing) return;
    users.delete(id);

    const r = rooms.get(existing.roomId);
    if (r) {
      const rec = [...r.attendance].reverse().find((a) => a.socketId === id && !a.leaveTime);
      if (rec) rec.leaveTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }

    broadcastToRoom(existing.roomId, 'user-left', { socketId: id, username: existing.username }, id);

    const remaining = getRoomParticipants(existing.roomId);
    if (remaining.length === 0) {
      rooms.delete(existing.roomId);
      deleteRoomFiles(existing.roomId);
    } else if (r && r.hostId === id) {
      // Promote next participant cleanly so host controls are never orphaned
      const nextHostId = remaining[0].socketId;
      r.hostId = nextHostId;
      r.hostToken = crypto.randomBytes(16).toString('hex');
      sendJson(clients.get(nextHostId), 'host-promoted', { hostToken: r.hostToken });
      broadcastToRoom(existing.roomId, 'room-settings', { locked: r.locked, pinRequired: Boolean(r.pin), hostId: r.hostId });
    }
    console.log(`[-] ${existing.username} left ${existing.roomId}`);
  }

  function canRelay(senderId, targetId) {
    if (typeof targetId !== 'string') return false;
    const sender = users.get(senderId);
    const receiver = users.get(targetId);
    return Boolean(sender && receiver && sender.roomId === receiver.roomId && clients.has(targetId));
  }

  // Static files with no-store on code files so WebViews always pick up updates immediately
  app.use(express.static(path.join(__dirname, 'public'), {
    setHeaders(res, filePath) {
      if (/\.(html|css|js|webmanifest)$/i.test(filePath)) {
        res.setHeader('Cache-Control', 'no-store');
      }
    },
  }));

  app.get('/health', (_req, res) => {
    const { primary, hasCellularClat } = getLocalIPs();
    const port = server.address()?.port || PORT;
    const warnings = [];
    if (hasCellularClat) {
      warnings.push('Cellular Mobile Data detected — turn Mobile Data OFF for fastest Direct P2P video (Wi-Fi Relay still works).');
    }
    if (primary.length === 0) {
      warnings.push('No active Wi-Fi or hotspot IP detected. Connect to a Wi-Fi hotspot or router.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      protocolVersion: PROTOCOL_VERSION,
      appVersionCode: APP_VERSION_CODE,
      appVersionName: APP_VERSION_NAME,
      institution: hostInstitution,
      hostType: 'node',
      uptime: Math.round(process.uptime()),
      totalUsers: users.size,
      rooms: getActiveRooms(),
      lanUrls: primary.map(({ address }) => `https://${address}:${port}`),
      warnings,
      maxFileBytes: MAX_FILE_BYTES,
      relaySupported: true,
    });
  });

  // Offline APK update metadata (reads releases/*.apk if placed on PC)
  app.get('/api/app/version', (_req, res) => {
    const apkPath = findReleaseApk(releasesDir);
    res.setHeader('Cache-Control', 'no-store');
    if (!apkPath) {
      return res.json({
        available: false,
        versionCode: APP_VERSION_CODE,
        versionName: APP_VERSION_NAME,
        size: 0,
        sha256: null,
        downloadUrl: null,
      });
    }
    const stat = fs.statSync(apkPath);
    res.json({
      available: true,
      versionCode: APP_VERSION_CODE,
      versionName: APP_VERSION_NAME,
      size: stat.size,
      sha256: computeFileSha256(apkPath),
      downloadUrl: '/api/app/download',
    });
  });

  app.get('/api/app/download', (_req, res) => {
    const apkPath = findReleaseApk(releasesDir);
    if (!apkPath) return res.status(404).json({ error: 'No APK release placed in ./releases/ yet.' });
    const stat = fs.statSync(apkPath);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'attachment; filename="offline-classroom-v2.1.apk"');
    fs.createReadStream(apkPath).pipe(res);
  });

  app.get('/api/qr', async (req, res) => {
    const { primary, other } = getLocalIPs();
    const allowedHosts = new Set([
      'localhost',
      '127.0.0.1',
      ...primary.map((i) => i.address),
      ...other.map((i) => i.address),
    ]);

    let targetUrl = getBaseLanUrl();
    if (req.query.type === 'apk') {
      targetUrl = `${targetUrl}/api/app/download`;
    } else if (typeof req.query.room === 'string' && req.query.room.trim()) {
      targetUrl = `${targetUrl}/?room=${encodeURIComponent(cleanRoomId(req.query.room))}`;
    }
    if (typeof req.query.url === 'string' && req.query.url.length <= 200) {
      if (!isAllowedQrUrl(req.query.url, allowedHosts)) {
        return res.status(400).json({ error: 'QR URL must point to this local server.' });
      }
      targetUrl = req.query.url;
    }

    try {
      const svg = await QRCode.toString(targetUrl, {
        type: 'svg',
        margin: 1,
        width: 240,
        color: { dark: '#0f172a', light: '#ffffff' },
      });
      res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(svg);
    } catch (err) {
      console.error('QR generation failed:', err);
      res.status(500).json({ error: 'Failed to generate QR code.' });
    }
  });

  // Host-only attendance CSV export
  app.get('/api/rooms/:roomId/attendance.csv', (req, res) => {
    const roomId = cleanRoomId(req.params.roomId);
    const r = rooms.get(roomId);
    const token = typeof req.query.hostToken === 'string' ? req.query.hostToken : '';
    if (!r || token !== r.hostToken) {
      return res.status(403).json({ error: 'Host authorization required to export attendance.' });
    }
    const lines = ['Name,Role,Roll No,Branch,Join Time,Leave Time'];
    for (const a of r.attendance) {
      lines.push([a.username, a.role, a.rollNo, a.branch, a.joinTime, a.leaveTime || 'Still in room'].map(csvCell).join(','));
    }
    const csv = lines.join('\r\n') + '\r\n';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="attendance-${roomId}.csv"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(csv);
  });

  // Raw binary streaming upload (max 50 MB per file, 200 MB per room)
  app.post('/api/files', (req, res) => {
    const senderId = typeof req.query.senderId === 'string' ? req.query.senderId : '';
    const sender = users.get(senderId);
    const roomId = cleanRoomId(req.query.room);
    if (!sender || sender.roomId !== roomId) {
      return res.status(403).json({ error: 'Join the room before sharing files.' });
    }

    const declaredLength = Number(req.headers['content-length'] || 0);
    if (declaredLength > MAX_FILE_BYTES) {
      return res.status(413).json({ error: `File exceeds ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB limit.` });
    }
    if (getRoomFileBytes(roomId) + declaredLength > MAX_ROOM_BYTES) {
      return res.status(413).json({ error: 'Room storage limit reached (200 MB).' });
    }

    const fileId = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    const safeName = sanitizeFileName(req.query.name);
    const mime = typeof req.headers['content-type'] === 'string' && req.headers['content-type'].length <= 100
      ? req.headers['content-type'].split(';')[0].trim()
      : 'application/octet-stream';
    const diskPath = path.join(filesDir, fileId);
    const out = fs.createWriteStream(diskPath);

    let received = 0;
    let aborted = false;
    function abort(status, message) {
      if (aborted) return;
      aborted = true;
      out.destroy();
      safeUnlink(diskPath);
      if (!res.headersSent) res.status(status).json({ error: message });
      req.destroy();
    }

    req.on('data', (chunk) => {
      received += chunk.length;
      if (received > MAX_FILE_BYTES) return abort(413, 'File exceeds 50 MB limit.');
      if (getRoomFileBytes(roomId) + received > MAX_ROOM_BYTES) return abort(413, 'Room storage limit reached (200 MB).');
      if (!out.write(chunk)) {
        req.pause();
        out.once('drain', () => req.resume());
      }
    });
    req.on('error', () => abort(400, 'Upload interrupted.'));
    req.on('aborted', () => abort(400, 'Upload canceled.'));
    out.on('error', () => abort(500, 'Failed to store file.'));

    req.on('end', () => {
      if (aborted) return;
      if (received === 0) return abort(400, 'Cannot share an empty file.');
      out.end(() => {
        if (aborted) return;
        const meta = {
          id: fileId,
          roomId,
          name: safeName,
          size: received,
          mime: mime || 'application/octet-stream',
          senderId,
          senderName: sender.username,
          time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          diskPath,
        };
        filesById.set(fileId, meta);
        const pub = toPublicFile(meta);
        broadcastToRoom(roomId, 'file-shared', pub);
        res.status(201).json(pub);
      });
    });
  });

  app.get('/api/files/:fileId', (req, res) => {
    const meta = filesById.get(req.params.fileId);
    if (!meta || !fs.existsSync(meta.diskPath)) return res.status(404).json({ error: 'File not found or expired.' });
    const encodedName = encodeURIComponent(meta.name);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(meta.size));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${meta.name}"; filename*=UTF-8''${encodedName}`);
    fs.createReadStream(meta.diskPath).pipe(res);
  });

  app.delete('/api/files/:fileId', (req, res) => {
    const meta = filesById.get(req.params.fileId);
    if (!meta) return res.status(404).json({ error: 'File not found.' });
    const senderId = typeof req.query.senderId === 'string' ? req.query.senderId : '';
    const r = rooms.get(meta.roomId);
    const isHost = Boolean(r && typeof req.query.hostToken === 'string' && req.query.hostToken === r.hostToken);
    if (meta.senderId !== senderId && !isHost) return res.status(403).json({ error: 'Only the sender or host can delete this file.' });
    safeUnlink(meta.diskPath);
    filesById.delete(meta.id);
    broadcastToRoom(meta.roomId, 'file-deleted', { id: meta.id });
    res.json({ ok: true });
  });

  function attachWebSocketUpgrade(httpServer) {
    httpServer.on('upgrade', (req, socket, head) => {
      const pathname = (req.url || '').split('?')[0];
      if (pathname !== '/ws') {
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    });
  }

  attachWebSocketUpgrade(server);

  wss.on('connection', (ws) => {
    const id = crypto.randomBytes(6).toString('hex');
    clients.set(id, ws);
    sendJson(ws, 'welcome', {
      id,
      protocolVersion: PROTOCOL_VERSION,
      appVersionCode: APP_VERSION_CODE,
      appVersionName: APP_VERSION_NAME,
      institution: hostInstitution,
      relaySupported: true,
    });

    ws.on('message', (raw, isBinary) => {
      if (isBinary) {
        const sender = users.get(id);
        if (!sender) return;
        const buf = Buffer.isBuffer(raw) ? raw : Buffer.from(raw);
        if (buf.length <= HEADER_LEN) return;
        const frameType = buf[0];
        if (frameType !== FRAME_AUDIO && frameType !== FRAME_VIDEO) return;
        const payloadLen = buf.length - HEADER_LEN;
        if (frameType === FRAME_AUDIO && payloadLen > MAX_AUDIO_FRAME_BYTES) return;
        if (frameType === FRAME_VIDEO && payloadLen > MAX_VIDEO_FRAME_BYTES) return;

        const out = Buffer.from(buf);
        out.write(id.padEnd(12, ' '), 1, 12, 'ascii');
        for (const [peerId, peer] of users.entries()) {
          if (peer.roomId !== sender.roomId || peerId === id) continue;
          const peerWs = clients.get(peerId);
          if (!peerWs || peerWs.readyState !== WebSocket.OPEN) continue;
          if (frameType === FRAME_VIDEO && peerWs.bufferedAmount > 256 * 1024) continue;
          peerWs.send(out, { binary: true });
        }
        return;
      }

      let msg;
      try { msg = JSON.parse(String(raw)); } catch { return; }
      if (!msg || typeof msg.event !== 'string') return;
      const payload = msg.data && typeof msg.data === 'object' ? msg.data : {};

      switch (msg.event) {
        case 'ping':
          sendJson(ws, 'pong', { t: payload.t });
          break;

        case 'join-room': {
          const roomId = cleanRoomId(payload.roomId);
          const existingRoom = rooms.get(roomId);

          if (existingRoom) {
            if (existingRoom.locked) {
              sendJson(ws, 'join-denied', { code: 'ROOM_LOCKED', message: 'This classroom is locked by the host.' });
              return;
            }
            if (existingRoom.pin) {
              const attemptKey = `${id}:${roomId}`;
              const rec = pinAttempts.get(attemptKey) || { count: 0, lockedUntil: 0 };
              if (Date.now() < rec.lockedUntil) {
                const waitSec = Math.ceil((rec.lockedUntil - Date.now()) / 1000);
                sendJson(ws, 'join-denied', { code: 'PIN_LOCKOUT', message: `Too many wrong PIN attempts. Try again in ${waitSec}s.` });
                return;
              }
              const provided = String(payload.pin || '').replace(/\D/g, '');
              if (provided !== existingRoom.pin) {
                rec.count += 1;
                if (rec.count >= PIN_MAX_FAILS) {
                  rec.lockedUntil = Date.now() + PIN_LOCK_MS;
                  rec.count = 0;
                  pinAttempts.set(attemptKey, rec);
                  sendJson(ws, 'join-denied', { code: 'PIN_LOCKOUT', message: 'Too many wrong PIN attempts. Locked for 30s.' });
                } else {
                  pinAttempts.set(attemptKey, rec);
                  sendJson(ws, 'join-denied', { code: 'WRONG_PIN', message: 'Room PIN required or incorrect.' });
                }
                return;
              }
              pinAttempts.delete(attemptKey);
            }
          }

          leaveCurrentRoom(id);
          const room = getOrCreateRoom(roomId, id, payload);
          const username = cleanText(payload.username, MAX_NAME_LEN, 'Student');
          const role = cleanRole(payload.role);
          const rollNo = cleanText(payload.rollNo, MAX_META_LEN, '');
          const branch = cleanText(payload.branch, MAX_META_LEN, '');
          const avatarColor = cleanColor(payload.avatarColor);
          const micOn = Boolean(payload.micOn);
          const camOn = Boolean(payload.camOn);
          const transport = cleanTransport(payload.transport);

          if (payload.institution && room.hostId === id) {
            hostInstitution = cleanText(payload.institution, 60, hostInstitution);
            room.institution = hostInstitution;
          }

          const u = { username, role, rollNo, branch, avatarColor, roomId, micOn, camOn, sharing: false, transport, lastChatAt: 0 };
          users.set(id, u);
          room.attendance.push({
            socketId: id,
            username,
            role,
            rollNo,
            branch,
            joinTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
            leaveTime: '',
          });

          const isHost = room.hostId === id;
          sendJson(ws, 'room-joined', {
            roomId,
            username,
            institution: room.institution,
            isHost,
            hostId: room.hostId,
            hostToken: isHost ? room.hostToken : null,
            locked: room.locked,
            pinRequired: Boolean(room.pin),
            participants: getRoomParticipants(roomId, id),
            chatHistory: room.history,
            files: getRoomFiles(roomId),
          });
          broadcastToRoom(roomId, 'user-joined', toPublicUser(id, u, room), id);
          console.log(`[+] ${username} (${role}) joined ${roomId} (${getRoomParticipants(roomId).length} online)`);
          break;
        }

        case 'host-action': {
          const sender = users.get(id);
          if (!sender) return;
          const room = rooms.get(sender.roomId);
          if (!room || !isHostAuthorized(sender.roomId, id, payload.hostToken)) {
            sendJson(ws, 'error', { code: 'FORBIDDEN', message: 'Host permission required.' });
            return;
          }
          if (payload.action === 'lock') {
            room.locked = Boolean(payload.locked);
            broadcastToRoom(sender.roomId, 'room-settings', { locked: room.locked, pinRequired: Boolean(room.pin), hostId: room.hostId });
          } else if (payload.action === 'set-pin') {
            room.pin = cleanPin(payload.pin);
            broadcastToRoom(sender.roomId, 'room-settings', { locked: room.locked, pinRequired: Boolean(room.pin), hostId: room.hostId });
          } else if (payload.action === 'mute' && canRelay(id, payload.target)) {
            sendJson(clients.get(payload.target), 'force-mute', { by: sender.username });
          } else if (payload.action === 'kick' && canRelay(id, payload.target) && payload.target !== id) {
            const targetId = payload.target;
            sendJson(clients.get(targetId), 'kicked', { reason: `Removed from room by ${sender.username}.` });
            leaveCurrentRoom(targetId);
          }
          break;
        }

        case 'media-state': {
          const user = users.get(id);
          if (!user) return;
          user.micOn = Boolean(payload.micOn);
          user.camOn = Boolean(payload.camOn);
          user.sharing = Boolean(payload.sharing);
          if (payload.transport !== undefined) user.transport = cleanTransport(payload.transport);
          broadcastToRoom(user.roomId, 'media-state', {
            socketId: id,
            micOn: user.micOn,
            camOn: user.camOn,
            sharing: user.sharing,
            transport: user.transport,
          }, id);
          break;
        }

        case 'relay-toggle':
          if (!canRelay(id, payload.target)) return;
          sendJson(clients.get(payload.target), 'relay-toggle', { from: id, mode: cleanTransport(payload.mode) });
          break;

        case 'offer': {
          if (!canRelay(id, payload.target) || !payload.offer) return;
          const sender = users.get(id);
          sendJson(clients.get(payload.target), 'offer', {
            from: id,
            offer: payload.offer,
            username: sender.username,
            role: sender.role,
            rollNo: sender.rollNo,
            branch: sender.branch,
            avatarColor: sender.avatarColor,
            micOn: sender.micOn,
            camOn: sender.camOn,
            sharing: sender.sharing,
            transport: sender.transport,
          });
          break;
        }

        case 'answer':
          if (!canRelay(id, payload.target) || !payload.answer) return;
          sendJson(clients.get(payload.target), 'answer', { from: id, answer: payload.answer });
          break;

        case 'ice-candidate':
          if (!canRelay(id, payload.target) || !payload.candidate) return;
          sendJson(clients.get(payload.target), 'ice-candidate', { from: id, candidate: payload.candidate });
          break;

        case 'chat-message': {
          const sender = users.get(id);
          if (!sender) {
            sendJson(ws, 'error', { code: 'NOT_IN_ROOM', message: 'Join a room before sending messages.' });
            return;
          }
          const now = Date.now();
          if (now - sender.lastChatAt < CHAT_MIN_INTERVAL_MS) {
            sendJson(ws, 'error', { code: 'RATE_LIMIT', message: 'Sending too fast — wait a moment.' });
            return;
          }
          const message = typeof payload.message === 'string' ? payload.message.trim().slice(0, MAX_MSG_LEN) : '';
          if (!message) return;
          sender.lastChatAt = now;

          const room = rooms.get(sender.roomId);
          if (!room) return;
          const entry = {
            id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
            username: sender.username,
            role: sender.role,
            senderId: id,
            message,
            time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          };
          room.history.push(entry);
          if (room.history.length > MAX_HISTORY) room.history.shift();
          broadcastToRoom(sender.roomId, 'chat-message', entry);
          break;
        }

        case 'leave-room':
          leaveCurrentRoom(id);
          break;
      }
    });

    ws.on('close', () => {
      leaveCurrentRoom(id);
      clients.delete(id);
      for (const key of [...pinAttempts.keys()]) {
        if (key.startsWith(`${id}:`)) pinAttempts.delete(key);
      }
    });
  });

  function closeAll() {
    for (const f of filesById.values()) safeUnlink(f.diskPath);
    filesById.clear();
    rooms.clear();
    for (const ws of clients.values()) {
      try { ws.close(); } catch {}
    }
    wss.close();
  }

  return { app, server, wss, attachWebSocketUpgrade, closeAll };
}

if (require.main === module) {
  if (!fs.existsSync(KEY_PATH) || !fs.existsSync(CERT_PATH)) {
    console.error('\nMissing TLS certificates in ./certs/');
    process.exit(1);
  }
  const { app, server, attachWebSocketUpgrade, closeAll } = createClassroomServer({
    key: fs.readFileSync(KEY_PATH),
    cert: fs.readFileSync(CERT_PATH),
  });

  const localHttpServer = http.createServer(app);
  attachWebSocketUpgrade(localHttpServer);

  server.listen(PORT, '0.0.0.0', () => {
    const { primary, other, hasCellularClat } = getLocalIPs();
    console.log(`\nOffline Classroom v${APP_VERSION_NAME} Server Running`);
    console.log(`  Host PC preview: http://localhost:${HTTP_LOCAL_PORT}`);
    console.log(`  Local HTTPS: https://localhost:${PORT}`);
    primary.forEach(({ name, address }) => console.log(`  LAN HTTPS (${name}): https://${address}:${PORT}`));
    if (other.length > 0) {
      console.log('  Virtual adapters (ignore):');
      other.forEach(({ name, address }) => console.log(`    ${name}: https://${address}:${PORT}`));
    }
    if (hasCellularClat) console.log('  Warning: Cellular 192.0.0.x interface skipped.');
    console.log('  Endpoints: /health, /api/qr, /api/files, /api/app/version, /api/app/download, /ws\n');
  });

  localHttpServer.listen(HTTP_LOCAL_PORT, '127.0.0.1');

  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => {
      closeAll();
      localHttpServer.close();
      server.close(() => process.exit(0));
    });
  }
}

module.exports = { cleanText, cleanRoomId, sanitizeFileName, csvCell, getLocalIPs, isAllowedQrUrl, createClassroomServer, APP_VERSION_CODE, APP_VERSION_NAME };
