const assert = require('assert');
const fs = require('fs');
const https = require('https');
const path = require('path');
const os = require('os');
const WebSocket = require('ws');
const { cleanText, cleanRoomId, sanitizeFileName, csvCell, isAllowedQrUrl, createClassroomServer, APP_VERSION_CODE, APP_VERSION_NAME } = require('../server');

const KEY_PATH = path.join(__dirname, '..', 'certs', 'key.pem');
const CERT_PATH = path.join(__dirname, '..', 'certs', 'cert.pem');

// 1. Unit checks
assert.strictEqual(cleanText('  Rahul   Verma  ', 24), 'Rahul Verma');
assert.strictEqual(cleanText(42, 24, 'Student'), 'Student');
assert.strictEqual(cleanRoomId('  CS 101 / Lab! '), 'cs-101-lab-');
assert.strictEqual(sanitizeFileName('../../evil/notes:1?.pdf'), 'notes_1_.pdf');
assert.strictEqual(csvCell('=CMD|calc'), '"\'=CMD|calc"');
assert.strictEqual(csvCell('Rahul "R"'), '"Rahul ""R"""');
const allowed = new Set(['localhost', '127.0.0.1', '192.168.43.1']);
assert.strictEqual(isAllowedQrUrl('https://192.168.43.1:3000/?room=class-101', allowed), true);
assert.strictEqual(isAllowedQrUrl('https://evil.example/phish', allowed), false);

const tmpFilesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-v21-test-'));
const { server, closeAll } = createClassroomServer(
  { key: fs.readFileSync(KEY_PATH), cert: fs.readFileSync(CERT_PATH) },
  { filesDir: tmpFilesDir, institution: 'Test Engg College' }
);

function request(opts, bodyBuf = null) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname: '127.0.0.1', rejectUnauthorized: false, ...opts }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    if (bodyBuf) req.write(bodyBuf);
    req.end();
  });
}

function connectWs(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { rejectUnauthorized: false });
    const queue = [];
    const waiters = [];
    let id = null;
    ws.on('message', (raw, isBinary) => {
      const msg = isBinary ? { binary: true, buf: Buffer.from(raw) } : JSON.parse(String(raw));
      if (!isBinary && msg.event === 'welcome') id = msg.data.id;
      const w = waiters.shift();
      if (w) w(msg); else queue.push(msg);
    });
    ws.on('error', reject);
    function next(timeoutMs = 3000) {
      if (queue.length > 0) return Promise.resolve(queue.shift());
      return new Promise((res, rej) => {
        const t = setTimeout(() => rej(new Error('WS timeout')), timeoutMs);
        waiters.push((m) => { clearTimeout(t); res(m); });
      });
    }
    ws.once('open', () => resolve({ ws, next, getId: () => id, send: (event, data = {}) => ws.send(JSON.stringify({ event, data })) }));
  });
}

server.listen(0, '127.0.0.1', async () => {
  const { port } = server.address();
  try {
    // 2. Health v2.1 & APK version endpoint & QR APK
    const h = JSON.parse((await request({ port, path: '/health', method: 'GET' })).body.toString('utf8'));
    assert.strictEqual(h.ok, true);
    assert.strictEqual(h.appVersionCode, APP_VERSION_CODE);
    assert.strictEqual(h.appVersionName, APP_VERSION_NAME);
    assert.strictEqual(h.institution, 'Test Engg College');

    const ver = JSON.parse((await request({ port, path: '/api/app/version', method: 'GET' })).body.toString('utf8'));
    assert.strictEqual(ver.versionCode, APP_VERSION_CODE);
    assert.strictEqual(typeof ver.available, 'boolean');

    const apkQr = await request({ port, path: '/api/qr?type=apk', method: 'GET' });
    assert.strictEqual(apkQr.status, 200);
    assert.ok(String(apkQr.headers['content-type']).includes('image/svg+xml'));

    const badQr = await request({ port, path: '/api/qr?url=https://evil.example', method: 'GET' });
    assert.strictEqual(badQr.status, 400);

    // 3. Room PIN + Host token + Lock + Mute + Kick + Attendance CSV + Rate Limit
    const a = await connectWs(port);
    await a.next(); // welcome
    const b = await connectWs(port);
    await b.next(); // welcome
    const c = await connectWs(port);
    await c.next(); // welcome

    a.send('join-room', { roomId: 'sec-101', username: 'Prof', role: 'faculty', rollNo: 'FAC-1', pin: '1234' });
    const joinedA = await a.next();
    assert.strictEqual(joinedA.event, 'room-joined');
    assert.strictEqual(joinedA.data.isHost, true);
    assert.ok(joinedA.data.hostToken);
    assert.strictEqual(joinedA.data.pinRequired, true);
    const hostToken = joinedA.data.hostToken;

    // 5 wrong PIN attempts -> lockout
    for (let i = 0; i < 4; i++) {
      c.send('join-room', { roomId: 'sec-101', username: 'Guess', pin: '0000' });
      assert.strictEqual((await c.next()).data.code, 'WRONG_PIN');
    }
    c.send('join-room', { roomId: 'sec-101', username: 'Guess', pin: '0000' });
    assert.strictEqual((await c.next()).data.code, 'PIN_LOCKOUT');

    // Correct PIN joins B cleanly (not host)
    b.send('join-room', { roomId: 'sec-101', username: '=EvilName', role: 'student', rollNo: 'CS-42', pin: '1234' });
    const joinedB = await b.next();
    assert.strictEqual(joinedB.event, 'room-joined');
    assert.strictEqual(joinedB.data.isHost, false);
    assert.strictEqual(joinedB.data.hostToken, null);
    assert.strictEqual((await a.next()).event, 'user-joined');

    // Non-host cannot mute/kick
    b.send('host-action', { hostToken: 'fake-token', action: 'lock', locked: true });
    assert.strictEqual((await b.next()).data.code, 'FORBIDDEN');

    // Host locks room -> new user rejected
    a.send('host-action', { hostToken, action: 'lock', locked: true });
    assert.strictEqual((await a.next()).event, 'room-settings');
    assert.strictEqual((await b.next()).event, 'room-settings');
    const d = await connectWs(port);
    await d.next();
    d.send('join-room', { roomId: 'sec-101', username: 'Late', pin: '1234' });
    assert.strictEqual((await d.next()).data.code, 'ROOM_LOCKED');

    // Host mutes B
    a.send('host-action', { hostToken, action: 'mute', target: b.getId() });
    assert.strictEqual((await b.next()).event, 'force-mute');

    // Chat rate limit
    a.send('chat-message', { message: 'msg1' });
    a.send('chat-message', { message: 'msg2-too-fast' });
    const m1 = await a.next();
    const m2 = await a.next();
    assert.strictEqual(m1.event, 'chat-message');
    assert.strictEqual(m2.event, 'error');
    assert.strictEqual(m2.data.code, 'RATE_LIMIT');
    assert.strictEqual((await b.next()).event, 'chat-message');

    // Binary media relay anti-spoofing + >64 KB video drop
    const videoFrame = Buffer.concat([Buffer.from([0x02]), Buffer.from('FAKEID______'), Buffer.from('JPG')]);
    a.ws.send(videoFrame, { binary: true });
    const gotVid = await b.next();
    assert.strictEqual(gotVid.binary, true);
    assert.strictEqual(gotVid.buf.subarray(1, 13).toString('ascii'), a.getId());

    const huge = Buffer.concat([Buffer.from([0x02]), Buffer.from('000000000000'), Buffer.alloc(70 * 1024, 1)]);
    a.ws.send(huge, { binary: true });
    a.send('ping', { t: 7 });
    assert.strictEqual((await a.next()).event, 'pong');

    // Attendance CSV auth + formula injection neutralized
    const badCsv = await request({ port, path: '/api/rooms/sec-101/attendance.csv?hostToken=bad', method: 'GET' });
    assert.strictEqual(badCsv.status, 403);
    const csvRes = await request({ port, path: `/api/rooms/sec-101/attendance.csv?hostToken=${hostToken}`, method: 'GET' });
    assert.strictEqual(csvRes.status, 200);
    const csvText = csvRes.body.toString('utf8');
    assert.ok(csvText.includes('"\'=EvilName"'), 'Formula injection must be neutralized in CSV');
    assert.ok(csvText.includes('CS-42'));

    // Host kicks B
    a.send('host-action', { hostToken, action: 'kick', target: b.getId() });
    assert.strictEqual((await b.next()).event, 'kicked');
    assert.strictEqual((await a.next()).event, 'user-left');

    // Static asset check: zero Termux & zero external CDNs
    const pubDir = path.join(__dirname, '..', 'public');
    for (const file of fs.readdirSync(pubDir)) {
      const content = fs.readFileSync(path.join(pubDir, file), 'utf8');
      assert.ok(!/termux/i.test(content), `${file} must not mention Termux`);
      if (file === 'index.html') assert.ok(!/https?:\/\//i.test(content), 'index.html must not contain external CDN URLs');
    }

    a.ws.close(); b.ws.close(); c.ws.close(); d.ws.close();
    console.log('PASS: All v2.1 security, PIN lockout, hostToken, attendance CSV, rate-limit, relay, QR, and offline checks passed.');
  } finally {
    closeAll();
    server.close();
    fs.rmSync(tmpFilesDir, { recursive: true, force: true });
  }
});
