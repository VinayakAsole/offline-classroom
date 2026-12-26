// Offline Classroom v2.1 — Native-Feel Client (Profile, Onboarding, Bottom Nav, Flip Camera, Host Controls, Relay)
const rtcConfig = { iceServers: [] };
const P2P_FALLBACK_MS = 4000;
const MAX_FILE_BYTES = 50 * 1024 * 1024;
const PROFILE_KEY = 'oc_v2_profile';
const ONBOARD_KEY = 'oc_v2_onboarded';

// --- NATIVE WEBSOCKET v2 CLIENT ---
function createClassroomSocket() {
  const listeners = new Map();
  let ws = null;
  let reconnectTimer = null;
  let welcomeWaiters = [];

  const client = {
    id: null,
    isOpen: () => Boolean(ws && ws.readyState === WebSocket.OPEN),
    bufferedAmount: () => (ws ? ws.bufferedAmount : Infinity),
    on(event, fn) {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
    emit(event, data = {}) {
      if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event, data }));
    },
    sendBinary(uint8) {
      if (ws && ws.readyState === WebSocket.OPEN && ws.bufferedAmount < 192 * 1024) ws.send(uint8);
    },
    waitForWelcome(timeoutMs = 2000) {
      if (client.id) return Promise.resolve(true);
      return new Promise((resolve) => {
        const t = setTimeout(() => resolve(false), timeoutMs);
        welcomeWaiters.push((ok) => { clearTimeout(t); resolve(ok); });
      });
    },
  };

  function dispatch(event, data) {
    const list = listeners.get(event);
    if (!list) return;
    for (const fn of list) fn(data);
  }

  function connect() {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.binaryType = 'arraybuffer';

    ws.addEventListener('message', (e) => {
      if (e.data instanceof ArrayBuffer) return dispatch('binary', e.data);
      let msg;
      try { msg = JSON.parse(e.data); } catch { return; }
      if (!msg || typeof msg.event !== 'string') return;
      if (msg.event === 'welcome' && msg.data?.id) {
        client.id = msg.data.id;
        while (welcomeWaiters.length) welcomeWaiters.shift()(true);
        dispatch('connect');
        return;
      }
      dispatch(msg.event, msg.data);
    });
    ws.addEventListener('close', () => {
      dispatch('disconnect');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(connect, 2000);
    });
    ws.addEventListener('error', () => {});
  }

  connect();
  return client;
}

const socket = createClassroomSocket();

// --- STATE ---
const peers = new Map();
const p2pTimers = new Map();
const remoteStreams = new Map();
const pendingCandidates = new Map();
const participants = new Map();
const peerModes = new Map();

let profile = loadProfile();
let localStream = null;
let screenStream = null;
let currentFacingMode = 'user'; // 'user' | 'environment'
let currentRoom = '';
let currentUser = '';
let currentPin = '';
let isRoomHost = false;
let hostToken = null;
let roomLocked = false;
let roomPinRequired = false;
let myTransportPref = 'auto';
let preferredHostUrl = window.location.origin;
let lastRttMs = null;
let statusTimer = null;
let sharedFilesCount = 0;
let scanStream = null;
let scanLoopTimer = null;
let cellularDetected = false;
let speakTimer = null;
let speakCtx = null;
let modalTab = 'room';

// --- DOM REFS ---
const bootLoader = document.getElementById('boot-loader');
const bootProgressBar = document.getElementById('boot-progress-bar');
const bootStatusText = document.getElementById('boot-status-text');
const bootInstSub = document.getElementById('boot-inst-sub');
const bootChkProfile = document.getElementById('boot-chk-profile');
const bootChkServer = document.getElementById('boot-chk-server');
const bootChkWs = document.getElementById('boot-chk-ws');
const bootChkMedia = document.getElementById('boot-chk-media');
const bootRetryBtn = document.getElementById('boot-retry-btn');

const viewPermissions = document.getElementById('view-permissions');
const viewIntro = document.getElementById('view-intro');
const viewDash = document.getElementById('view-dashboard');
const viewRoom = document.getElementById('view-room');
const setupCamBadge = document.getElementById('setup-cam-badge');
const setupMicBadge = document.getElementById('setup-mic-badge');
const setupPermHelp = document.getElementById('setup-perm-help');
const setupAllowBtn = document.getElementById('setup-allow-btn');
const profileStepPill = document.getElementById('profile-step-pill');
const profileHeading = document.getElementById('profile-heading');
const profileSaveBtn = document.getElementById('profile-save-btn');
const overviewInstBadge = document.getElementById('overview-inst-badge');
const introActions = document.getElementById('intro-actions');
const dashActions = document.getElementById('dash-actions');
const roomActions = document.getElementById('room-actions');
const topbarInst = document.getElementById('topbar-inst');
const roomBadge = document.getElementById('room-badge');
const lockBadge = document.getElementById('lock-badge');
const lanStatusDot = document.querySelector('#lan-status .dot');
const lanStatusText = document.getElementById('lan-status-text');
const statusBar = document.getElementById('status-bar');

const topAvatar = document.getElementById('top-avatar');
const topProfileName = document.getElementById('top-profile-name');
const onboardInstitution = document.getElementById('onboard-institution');
const introHostUrl = document.getElementById('intro-host-url');
const introRoomsCount = document.getElementById('intro-rooms-count');
const introRtt = document.getElementById('intro-rtt');

const overviewGreeting = document.getElementById('overview-greeting');
const overviewInstHint = document.getElementById('overview-inst-hint');
const dashCopyIp = document.getElementById('dash-copy-ip');
const hostWarningsBox = document.getElementById('host-warnings-box');
const statStatus = document.getElementById('stat-status');
const statUsers = document.getElementById('stat-users');
const statRooms = document.getElementById('stat-rooms');
const statRtt = document.getElementById('stat-rtt');
const activeRoomsList = document.getElementById('active-rooms-list');

const joinForm = document.getElementById('join-form');
const joinModeSelect = document.getElementById('join-mode');
const transportPrefSelect = document.getElementById('transport-pref');
const spAvatar = document.getElementById('sp-avatar');
const spName = document.getElementById('sp-name');
const spMeta = document.getElementById('sp-meta');
const qrRoomInput = document.getElementById('qr-room-input');
const dashQrImg = document.getElementById('dash-qr-img');
const qrTargetUrl = document.getElementById('qr-target-url');
const dashApkQrImg = document.getElementById('dash-apk-qr-img');
const apkVersionPill = document.getElementById('apk-version-pill');
const apkShareHint = document.getElementById('apk-share-hint');
const apkDownloadLink = document.getElementById('apk-download-link');

const profileForm = document.getElementById('profile-form');
const profPreviewAvatar = document.getElementById('prof-preview-avatar');
const profPreviewName = document.getElementById('prof-preview-name');
const profPreviewSub = document.getElementById('prof-preview-sub');
const profName = document.getElementById('prof-name');
const profRole = document.getElementById('prof-role');
const profRoll = document.getElementById('prof-roll');
const profBranch = document.getElementById('prof-branch');
const profInstitution = document.getElementById('prof-institution');

const chkServerBadge = document.getElementById('chk-server-badge');
const chkWsBadge = document.getElementById('chk-ws-badge');
const chkHttpsBadge = document.getElementById('chk-https-badge');
const chkCamBadge = document.getElementById('chk-cam-badge');
const chkMicBadge = document.getElementById('chk-mic-badge');
const permAllowBtn = document.getElementById('perm-allow-btn');
const permHelp = document.getElementById('perm-help');

const leftSidebar = document.getElementById('left-sidebar');
const rightSidebar = document.getElementById('right-sidebar');
const togglePeopleBtn = document.getElementById('toggle-people-btn');
const toggleRightBtn = document.getElementById('toggle-right-btn');
const sidebarRoomName = document.getElementById('sidebar-room-name');
const copyHostIpBtn = document.getElementById('copy-host-ip');
const roomTransportPill = document.getElementById('room-transport-pill');
const switchRelayBtn = document.getElementById('switch-relay-btn');
const hostControlsBox = document.getElementById('host-controls-box');
const hostLockBtn = document.getElementById('host-lock-btn');
const hostPinBtn = document.getElementById('host-pin-btn');
const participantCount = document.getElementById('participant-count');
const participantsList = document.getElementById('participants-list');
const videoGrid = document.getElementById('video-grid');

const tabChatBtn = document.getElementById('tab-chat-btn');
const tabFilesBtn = document.getElementById('tab-files-btn');
const tabChatPane = document.getElementById('tab-chat-pane');
const tabFilesPane = document.getElementById('tab-files-pane');
const filesBadge = document.getElementById('files-badge');
const messagesDiv = document.getElementById('messages');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const fileInput = document.getElementById('file-input');
const uploadProgressWrap = document.getElementById('upload-progress-wrap');
const uploadProgressBar = document.getElementById('upload-progress-bar');
const fileTransferStatus = document.getElementById('file-transfer-status');
const filesList = document.getElementById('files-list');

const toggleMicBtn = document.getElementById('toggle-mic');
const toggleCamBtn = document.getElementById('toggle-cam');
const flipCamBtn = document.getElementById('flip-cam-btn');
const toggleScreenBtn = document.getElementById('toggle-screen');
const copyUrlText = document.getElementById('copy-url-text');

const qrModal = document.getElementById('qr-modal');
const modalQrImg = document.getElementById('modal-qr-img');
const modalQrUrl = document.getElementById('modal-qr-url');
const modalTabRoom = document.getElementById('modal-tab-room');
const modalTabApk = document.getElementById('modal-tab-apk');
const scanModal = document.getElementById('scan-modal');
const scanVideo = document.getElementById('scan-video');
const scanStatus = document.getElementById('scan-status');

const ICONS = {
  micOn: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/></svg>',
  micOff: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="2" y1="2" x2="22" y2="22"/><path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/><path d="M5 10v2a7 7 0 0 0 12 5"/><path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/><path d="M9 9v3a3 3 0 0 0 5.12 2.12"/></svg>',
  camOn: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><path d="m22 8-6 4 6 4V8Z"/><rect x="2" y="6" width="14" height="12" rx="2"/></svg>',
  camOff: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><line x1="2" y1="2" x2="22" y2="22"/><path d="M10.66 6H14a2 2 0 0 1 2 2v2.34l1 1L22 8v8"/><path d="M16 16a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h2"/></svg>',
  screen: '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/></svg>',
};

// --- ONE-TIME PROFILE PERSISTENCE ---
function defaultProfile() {
  return { name: '', role: 'student', rollNo: '', branch: '', institution: '', avatarColor: '#2563eb' };
}

function loadProfile() {
  try {
    if (window.AndroidProfileBridge?.getProfileJson) {
      const raw = window.AndroidProfileBridge.getProfileJson();
      if (raw) return { ...defaultProfile(), ...JSON.parse(raw) };
    }
  } catch {}
  try {
    const raw = localStorage.getItem(PROFILE_KEY);
    if (raw) return { ...defaultProfile(), ...JSON.parse(raw) };
  } catch {}
  return defaultProfile();
}

function saveProfile(next) {
  profile = { ...defaultProfile(), ...next };
  const json = JSON.stringify(profile);
  try { localStorage.setItem(PROFILE_KEY, json); } catch {}
  try {
    if (window.AndroidProfileBridge?.saveProfileJson) window.AndroidProfileBridge.saveProfileJson(json);
  } catch {}
  syncProfileUI();
}

function initialsOf(name) {
  const clean = (name || 'S').replace(/\s*\(you\)\s*$/i, '').trim() || 'S';
  const parts = clean.split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[1][0] : parts[0].slice(0, 2)).toUpperCase();
}

function syncProfileUI() {
  const hasName = Boolean(profile.name?.trim());
  const initials = hasName ? initialsOf(profile.name) : '?';
  const color = profile.avatarColor || '#2563eb';
  const metaParts = [profile.role === 'faculty' ? 'Faculty' : 'Student', profile.rollNo, profile.branch].filter(Boolean);

  topAvatar.textContent = initials;
  topAvatar.style.background = color;
  topProfileName.textContent = hasName ? profile.name.split(' ')[0] : 'Set Profile';

  spAvatar.textContent = initials;
  spAvatar.style.background = color;
  spName.textContent = hasName ? profile.name : 'Set up your profile';
  spMeta.textContent = hasName ? metaParts.join(' • ') : 'Tap Edit to save your name once';

  overviewGreeting.textContent = hasName ? `Welcome, ${profile.name.split(' ')[0]}` : 'Welcome to Classroom';
  if (overviewInstBadge) overviewInstBadge.textContent = profile.institution || 'Offline Classroom';
  if (profile.institution) {
    topbarInst.textContent = profile.institution;
    topbarInst.classList.remove('hidden');
    bootInstSub.textContent = profile.institution;
    overviewInstHint.textContent = 'Live status of your local Wi-Fi classroom server.';
    onboardInstitution.value = profile.institution;
  }

  profName.value = profile.name || '';
  profRole.value = profile.role || 'student';
  profRoll.value = profile.rollNo || '';
  profBranch.value = profile.branch || '';
  profInstitution.value = profile.institution || '';
  updateProfilePreview();
}

function updateProfilePreview() {
  const name = profName.value.trim() || 'Student';
  const color = document.querySelector('#color-swatches .swatch.active')?.dataset.color || profile.avatarColor || '#2563eb';
  profPreviewAvatar.textContent = initialsOf(name);
  profPreviewAvatar.style.background = color;
  profPreviewName.textContent = name;
  const sub = [profRole.value === 'faculty' ? 'Faculty' : 'Student', profRoll.value.trim(), profBranch.value.trim()].filter(Boolean).join(' • ');
  profPreviewSub.textContent = sub || 'Saved locally on this device';
}

// --- HELPERS ---
function showStatus(text, isError = false, autoHideMs = 4500) {
  statusBar.textContent = text;
  statusBar.classList.toggle('error', isError);
  statusBar.classList.remove('hidden');
  clearTimeout(statusTimer);
  if (autoHideMs > 0) statusTimer = setTimeout(() => statusBar.classList.add('hidden'), autoHideMs);
}

function setBadge(el, text, kind) {
  if (!el) return;
  el.textContent = text;
  el.className = `pill pill-${kind}`;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function getRoomShareUrl(room) {
  const clean = (room || '').trim();
  return clean ? `${preferredHostUrl}/?room=${encodeURIComponent(clean)}` : `${preferredHostUrl}/`;
}

async function copyText(text, feedbackEl = null, originalText = '') {
  try {
    await navigator.clipboard.writeText(text);
    if (feedbackEl) {
      feedbackEl.textContent = 'Copied!';
      setTimeout(() => { feedbackEl.textContent = originalText; }, 1600);
    } else {
      showStatus('Copied to clipboard.', false, 2000);
    }
  } catch {
    window.prompt('Copy this text:', text);
  }
}

function serializeDesc(desc) {
  return desc && typeof desc.toJSON === 'function' ? desc.toJSON() : { type: desc.type, sdp: desc.sdp };
}

function serializeCandidate(cand) {
  return cand && typeof cand.toJSON === 'function'
    ? cand.toJSON()
    : { candidate: cand.candidate, sdpMid: cand.sdpMid, sdpMLineIndex: cand.sdpMLineIndex };
}

// --- NAVIGATION ---
function showView(name) {
  viewPermissions.classList.toggle('hidden', name !== 'permissions');
  viewIntro.classList.toggle('hidden', name !== 'intro');
  viewDash.classList.toggle('hidden', name !== 'dashboard');
  viewRoom.classList.toggle('hidden', name !== 'room');
  introActions.classList.toggle('hidden', name !== 'intro');
  dashActions.classList.toggle('hidden', name !== 'dashboard');
  roomActions.classList.toggle('hidden', name !== 'room');
  roomBadge.classList.toggle('hidden', name !== 'room');
  if (name !== 'room') lockBadge.classList.add('hidden');
  document.body.classList.toggle('in-room', name === 'room');
  if (name !== 'dashboard') setSetupMode(false);
  if (name === 'dashboard') refreshDashboard();
}

function setSetupMode(enabled) {
  document.body.classList.toggle('setup-mode', enabled);
  profileStepPill?.classList.toggle('hidden', !enabled);
  if (profileHeading) profileHeading.textContent = enabled ? 'Create Your Profile' : 'Your Profile';
  if (profileSaveBtn) profileSaveBtn.textContent = enabled ? 'Save & Open Dashboard →' : 'Save Profile';
}

async function refreshSetupPermissions() {
  const isSecure = window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia);
  if (!isSecure) {
    setBadge(setupCamBadge, 'HTTPS needed', 'warn');
    setBadge(setupMicBadge, 'HTTPS needed', 'warn');
    setupAllowBtn.disabled = true;
    setupPermHelp.textContent = 'Open the https:// link (or http://localhost) for camera & mic access, or continue for Chat & Files.';
    setupPermHelp.classList.remove('hidden');
    return false;
  }
  const [cam, mic] = await Promise.all([queryPermissionState('camera'), queryPermissionState('microphone')]);
  const map = (el, s) => setBadge(el, s === 'granted' ? 'Allowed' : s === 'denied' ? 'Blocked' : s === 'prompt' ? 'Needed' : 'Ask on Join', s === 'granted' ? 'ok' : s === 'denied' ? 'err' : s === 'prompt' ? 'warn' : 'neutral');
  map(setupCamBadge, cam);
  map(setupMicBadge, mic);
  setupAllowBtn.disabled = false;
  const bothOk = cam === 'granted' && mic === 'granted';
  if (bothOk) {
    setupPermHelp.classList.add('hidden');
  } else if (cam === 'denied' || mic === 'denied') {
    setupPermHelp.textContent = 'Permission blocked in browser settings. You can allow it from the lock icon or continue for Chat & Files.';
    setupPermHelp.classList.remove('hidden');
  } else {
    setupPermHelp.classList.add('hidden');
  }
  return bothOk;
}

async function showSetupPermissions() {
  showView('permissions');
  await refreshSetupPermissions();
}

function showSetupProfile() {
  setSetupMode(true);
  showView('dashboard');
  showDashPanel('profile');
}

function showDashPanel(panelName) {
  document.querySelectorAll('.dash-panel').forEach((p) => p.classList.toggle('hidden', p.id !== `panel-${panelName}`));
  document.querySelectorAll('.dash-nav-item, .bnav-item').forEach((b) => b.classList.toggle('active', b.dataset.panel === panelName));
  if (panelName === 'qr') { updateDashQr(); refreshApkInfo(); }
  if (panelName === 'overview') refreshDashboard();
  if (panelName === 'join') { runPreJoinCheck().catch(() => {}); window.scrollTo({ top: 0, behavior: 'instant' }); }
  if (panelName === 'profile') syncProfileUI();
}

function updateDashQr() {
  const room = qrRoomInput.value.trim() || 'class-101';
  qrTargetUrl.textContent = getRoomShareUrl(room);
  dashQrImg.src = `/api/qr?room=${encodeURIComponent(room)}&t=${Date.now()}`;
}

async function refreshApkInfo() {
  try {
    const res = await fetch('/api/app/version', { cache: 'no-store' });
    const data = await res.json();
    apkVersionPill.textContent = `v${data.versionName || '2.1'}`;
    dashApkQrImg.src = `/api/qr?type=apk&t=${Date.now()}`;
    if (data.available) {
      apkShareHint.textContent = `Ready to share offline (${formatBytes(data.size)}). Friends scan to install!`;
      apkDownloadLink.classList.remove('hidden');
    } else {
      apkShareHint.textContent = 'Host from the Android app (or add an APK to releases/) to share over Wi-Fi.';
      apkDownloadLink.classList.add('hidden');
    }
  } catch {
    apkShareHint.textContent = 'Could not check APK version.';
  }
}

function renderQrModal() {
  const isRoom = modalTab === 'room';
  modalTabRoom.classList.toggle('active', isRoom);
  modalTabApk.classList.toggle('active', !isRoom);
  if (isRoom) {
    modalQrUrl.textContent = getRoomShareUrl(currentRoom);
    modalQrImg.src = `/api/qr?room=${encodeURIComponent(currentRoom)}&t=${Date.now()}`;
  } else {
    modalQrUrl.textContent = `${preferredHostUrl}/api/app/download`;
    modalQrImg.src = `/api/qr?type=apk&t=${Date.now()}`;
  }
}

function openQrModal() {
  modalTab = 'room';
  renderQrModal();
  qrModal.classList.remove('hidden');
}

function switchRightTab(tab) {
  const isChat = tab === 'chat';
  tabChatBtn.classList.toggle('active', isChat);
  tabFilesBtn.classList.toggle('active', !isChat);
  tabChatPane.classList.toggle('hidden', !isChat);
  tabFilesPane.classList.toggle('hidden', isChat);
}

function setSidebarOpen(sidebar, button, open) {
  sidebar.classList.toggle('collapsed', !open);
  button.classList.toggle('active', open);
  button.setAttribute('aria-pressed', String(open));
}

// --- HEALTH, PING & PRE-JOIN SELF-TEST ---
async function refreshDashboard() {
  try {
    const res = await fetch('/health', { cache: 'no-store' });
    const data = await res.json();
    if (data.lanUrls?.length > 0 && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) {
      preferredHostUrl = data.lanUrls[0];
    }
    if (data.institution && !profile.institution && data.institution !== 'Offline Classroom') {
      topbarInst.textContent = data.institution;
      topbarInst.classList.remove('hidden');
      overviewInstHint.textContent = data.institution;
      if (overviewInstBadge) overviewInstBadge.textContent = data.institution;
    }

    const hostLabel = preferredHostUrl.replace(/^https?:\/\//, '');
    dashCopyIp.textContent = hostLabel;
    copyHostIpBtn.textContent = hostLabel;
    introHostUrl.textContent = hostLabel;
    introRoomsCount.textContent = String((data.rooms || []).length);

    statStatus.textContent = data.ok ? 'Online' : 'Offline';
    statUsers.textContent = String(data.totalUsers || 0);
    statRooms.textContent = String((data.rooms || []).length);
    statRtt.textContent = lastRttMs !== null ? `${lastRttMs} ms` : '—';
    introRtt.textContent = lastRttMs !== null ? `${lastRttMs} ms` : 'LAN';

    if (data.warnings?.length > 0) {
      hostWarningsBox.textContent = data.warnings.join(' ');
      hostWarningsBox.classList.remove('hidden');
    } else {
      hostWarningsBox.classList.add('hidden');
    }

    activeRoomsList.replaceChildren();
    const rooms = data.rooms || [];
    if (rooms.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-box';
      empty.textContent = 'No active rooms yet. Tap + Create to start one.';
      activeRoomsList.appendChild(empty);
    } else {
      for (const r of rooms) {
        const row = document.createElement('div');
        row.className = 'room-row';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = r.roomId;
        const meta = document.createElement('span');
        const flags = [r.locked ? 'Locked' : '', r.pinRequired ? 'PIN' : ''].filter(Boolean).join(', ');
        meta.textContent = ` • ${r.count} online${flags ? ` • ${flags}` : ''}`;
        info.appendChild(title);
        info.appendChild(meta);

        const joinBtn = document.createElement('button');
        joinBtn.type = 'button';
        joinBtn.className = 'btn-primary btn-sm';
        joinBtn.textContent = r.locked ? 'Locked' : 'Join';
        joinBtn.disabled = Boolean(r.locked);
        joinBtn.addEventListener('click', () => {
          document.getElementById('room-id').value = r.roomId;
          showDashPanel('join');
        });
        row.appendChild(info);
        row.appendChild(joinBtn);
        activeRoomsList.appendChild(row);
      }
    }
    qrTargetUrl.textContent = getRoomShareUrl(qrRoomInput.value.trim() || 'class-101');
    return data;
  } catch {
    statStatus.textContent = 'Offline';
    introHostUrl.textContent = 'unreachable';
    return null;
  }
}

async function queryPermissionState(name) {
  if (!navigator.permissions?.query) return 'unknown';
  try { return (await navigator.permissions.query({ name })).state; } catch { return 'unknown'; }
}

async function runPreJoinCheck() {
  const health = await refreshDashboard();
  setBadge(chkServerBadge, health?.ok ? 'OK' : 'Offline', health?.ok ? 'ok' : 'err');
  setBadge(chkWsBadge, socket.isOpen() ? (lastRttMs !== null ? `OK (${lastRttMs} ms)` : 'Connected') : 'Connecting...', socket.isOpen() ? 'ok' : 'warn');
  if (socket.isOpen()) socket.emit('ping', { t: Date.now() });

  const isSecure = window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia);
  if (!isSecure) {
    setBadge(chkHttpsBadge, 'HTTPS needed', 'err');
    setBadge(chkCamBadge, 'Blocked', 'err');
    setBadge(chkMicBadge, 'Blocked', 'err');
    permAllowBtn.disabled = true;
    permHelp.textContent = 'Open the https:// LAN link (or http://localhost) so the browser enables camera and microphone.';
    permHelp.classList.remove('hidden');
    return;
  }
  setBadge(chkHttpsBadge, 'OK', 'ok');
  permAllowBtn.disabled = false;
  const [cam, mic] = await Promise.all([queryPermissionState('camera'), queryPermissionState('microphone')]);
  const map = (el, s) => setBadge(el, s === 'granted' ? 'Allowed' : s === 'denied' ? 'Blocked' : s === 'prompt' ? 'Needed' : 'Ask on Join', s === 'granted' ? 'ok' : s === 'denied' ? 'err' : s === 'prompt' ? 'warn' : 'neutral');
  map(chkCamBadge, cam);
  map(chkMicBadge, mic);

  const mode = joinModeSelect.value;
  if ((mode === 'video' && cam === 'denied') || (mode !== 'chat' && mic === 'denied')) {
    permHelp.textContent = 'Blocked in browser settings. Allow Camera & Mic from the lock icon, or choose Chat & Files.';
    permHelp.classList.remove('hidden');
  } else if ((mode === 'video' && cam !== 'granted') || (mode !== 'chat' && mic !== 'granted')) {
    permHelp.textContent = 'Tap "Allow Camera & Mic" before joining.';
    permHelp.classList.remove('hidden');
  } else {
    permHelp.classList.add('hidden');
  }
}

async function requestMediaPermission() {
  const wantVideo = joinModeSelect.value !== 'audio';
  permAllowBtn.disabled = true;
  permAllowBtn.textContent = 'Requesting...';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: wantVideo, audio: true });
    for (const t of stream.getTracks()) t.stop();
    showStatus('Camera & mic permissions allowed!', false, 2500);
    await runPreJoinCheck();
  } catch (err) {
    permHelp.textContent = err.name === 'NotFoundError'
      ? 'No camera/mic found. You can still join in Chat & Files mode.'
      : 'Permission denied. Allow Camera & Mic in browser settings, or pick Chat & Files.';
    permHelp.classList.remove('hidden');
  } finally {
    permAllowBtn.disabled = false;
    permAllowBtn.textContent = 'Allow Camera & Mic';
  }
}

// --- HYBRID MEDIA TRANSPORT ---
function isAnyPeerInRelay() { return [...peerModes.values()].includes('relay'); }

function getLocalMediaFlags() {
  const audioTrack = localStream?.getAudioTracks()[0];
  const camTrack = localStream?.getVideoTracks()[0];
  const sharing = Boolean(screenStream && screenStream.getVideoTracks().some((t) => t.readyState === 'live'));
  return {
    micOn: Boolean(audioTrack && audioTrack.enabled),
    camOn: sharing || Boolean(camTrack && camTrack.enabled),
    sharing,
    transport: isAnyPeerInRelay() || myTransportPref === 'relay' ? 'relay' : 'p2p',
  };
}

function syncRelayCapture() {
  const needRelay = Boolean(currentRoom) && (myTransportPref === 'relay' || isAnyPeerInRelay());
  if (!needRelay) {
    window.ClassroomMedia.stopAllCapture();
    updateTransportPill();
    return;
  }
  window.ClassroomMedia.startAudioCapture(localStream, (bin) => socket.sendBinary(bin), () => Boolean(localStream?.getAudioTracks()[0]?.enabled));
  window.ClassroomMedia.startVideoCapture(
    () => screenStream || localStream,
    (bin) => socket.sendBinary(bin),
    () => Boolean(screenStream?.getVideoTracks().some((t) => t.readyState === 'live') || localStream?.getVideoTracks()[0]?.enabled),
    () => socket.isOpen() && socket.bufferedAmount() < 128 * 1024
  );
  updateTransportPill();
}

function updateTransportPill() {
  const modes = [...peerModes.values()];
  const hasRelay = myTransportPref === 'relay' || modes.includes('relay');
  const hasP2P = modes.includes('p2p');
  if (myTransportPref === 'relay') { setBadge(roomTransportPill, 'Wi-Fi Relay', 'warn'); switchRelayBtn.textContent = 'Try P2P'; }
  else if (hasRelay && !hasP2P) { setBadge(roomTransportPill, 'Wi-Fi Relay (auto)', 'warn'); switchRelayBtn.textContent = 'Retry P2P'; }
  else if (hasP2P && hasRelay) { setBadge(roomTransportPill, 'Mixed P2P / Relay', 'blue'); switchRelayBtn.textContent = 'Use Relay'; }
  else if (hasP2P) { setBadge(roomTransportPill, 'Direct P2P', 'ok'); switchRelayBtn.textContent = 'Use Relay'; }
  else { setBadge(roomTransportPill, 'Auto P2P', 'blue'); switchRelayBtn.textContent = 'Use Relay'; }
}

function updateHostUi() {
  hostControlsBox.classList.toggle('hidden', !isRoomHost);
  hostLockBtn.textContent = roomLocked ? 'Unlock Room' : 'Lock Room';
  hostPinBtn.textContent = roomPinRequired ? 'Change PIN' : 'Set PIN';
  lockBadge.classList.toggle('hidden', !roomLocked);
}

function clearPeerTimer(peerId) {
  const t = p2pTimers.get(peerId);
  if (t) { clearTimeout(t); p2pTimers.delete(peerId); }
}

function switchPeerToRelay(peerId, reason, notifyPeer = true) {
  clearPeerTimer(peerId);
  if (peerModes.get(peerId) === 'relay') return;
  peerModes.set(peerId, 'relay');
  const info = participants.get(peerId);
  if (info) info.transport = 'relay';
  const pc = peers.get(peerId);
  if (pc) {
    pc.onicecandidate = null; pc.ontrack = null;
    pc.oniceconnectionstatechange = null; pc.onconnectionstatechange = null;
    pc.close(); peers.delete(peerId);
  }
  setCardState(peerId, info?.sharing ? 'Presenting (Relay)' : 'Relay', 'relay');
  if (notifyPeer) socket.emit('relay-toggle', { target: peerId, mode: 'relay' });
  syncRelayCapture();
  renderParticipants();
  if (reason) showStatus(reason, false, 4500);
}

function forceAllPeersToRelay(enabled) {
  myTransportPref = enabled ? 'relay' : 'auto';
  if (enabled) {
    for (const peerId of participants.keys()) switchPeerToRelay(peerId, '', true);
    showStatus('Switched to Wi-Fi Relay mode.', false, 3000);
  } else {
    for (const [peerId, info] of participants.entries()) {
      peerModes.set(peerId, 'connecting');
      info.transport = 'p2p';
      socket.emit('relay-toggle', { target: peerId, mode: 'p2p' });
      initiateP2POffer(peerId, info.username, info);
    }
    showStatus('Retrying Direct P2P (falls back to Relay in 4 s if blocked)...', false, 3000);
  }
  syncRelayCapture();
  socket.emit('media-state', getLocalMediaFlags());
}

// --- PARTICIPANTS & VIDEO CARDS ---
function renderParticipants() {
  participantsList.replaceChildren();
  const localFlags = getLocalMediaFlags();
  const entries = [
    { id: 'local', username: currentUser, role: profile.role, rollNo: profile.rollNo, avatarColor: profile.avatarColor, isHost: isRoomHost, ...localFlags, isSelf: true },
    ...[...participants.entries()].map(([id, info]) => ({ id, ...info, mode: peerModes.get(id), isSelf: false })),
  ];
  participantCount.textContent = String(entries.length);

  for (const p of entries) {
    const li = document.createElement('li');
    li.className = `participant-item${p.isSelf ? ' is-self' : ''}`;

    const top = document.createElement('div');
    top.className = 'participant-top';

    const main = document.createElement('div');
    main.className = 'participant-main';
    const avatar = document.createElement('div');
    avatar.className = 'avatar-sm';
    avatar.style.background = p.avatarColor || '#2563eb';
    avatar.textContent = initialsOf(p.username);

    const meta = document.createElement('div');
    meta.className = 'participant-meta';
    const nameEl = document.createElement('div');
    nameEl.className = 'participant-name';
    nameEl.textContent = p.isSelf ? `${p.username} (You)` : p.username;
    meta.appendChild(nameEl);

    const sub = document.createElement('div');
    sub.className = 'participant-sub';
    const badges = [];
    if (p.isHost) badges.push('Host');
    else if (p.role === 'faculty') badges.push('Faculty');
    if (p.rollNo) badges.push(p.rollNo);
    if (p.sharing) badges.push('Presenting');
    else if (!p.isSelf && p.mode === 'relay') badges.push('Relay');
    else if (!p.isSelf && p.mode === 'p2p') badges.push('P2P');
    sub.textContent = badges.join(' • ') || (p.isSelf ? 'This device' : 'Connecting...');
    meta.appendChild(sub);

    main.appendChild(avatar);
    main.appendChild(meta);

    const icons = document.createElement('div');
    icons.className = 'participant-icons';
    if (p.sharing) {
      const sh = document.createElement('span'); sh.innerHTML = ICONS.screen; icons.appendChild(sh);
    }
    const micSpan = document.createElement('span');
    micSpan.className = p.micOn ? '' : 'muted';
    micSpan.innerHTML = p.micOn ? ICONS.micOn : ICONS.micOff;
    const camSpan = document.createElement('span');
    camSpan.className = p.camOn ? '' : 'muted';
    camSpan.innerHTML = p.camOn ? ICONS.camOn : ICONS.camOff;
    icons.appendChild(micSpan);
    icons.appendChild(camSpan);

    top.appendChild(main);
    top.appendChild(icons);
    li.appendChild(top);

    if (isRoomHost && !p.isSelf && hostToken) {
      const actions = document.createElement('div');
      actions.className = 'host-peer-actions';
      const muteBtn = document.createElement('button');
      muteBtn.type = 'button'; muteBtn.className = 'btn-mini'; muteBtn.textContent = 'Mute';
      muteBtn.addEventListener('click', () => socket.emit('host-action', { hostToken, action: 'mute', target: p.id }));
      const kickBtn = document.createElement('button');
      kickBtn.type = 'button'; kickBtn.className = 'btn-danger-xs'; kickBtn.textContent = 'Remove';
      kickBtn.addEventListener('click', () => {
        if (window.confirm(`Remove ${p.username} from the room?`)) {
          socket.emit('host-action', { hostToken, action: 'kick', target: p.id });
        }
      });
      actions.appendChild(muteBtn);
      actions.appendChild(kickBtn);
      li.appendChild(actions);
    }
    participantsList.appendChild(li);
  }
}

function ensureCard(id, name, { stream = null, muted = false, avatarColor = '#2563eb', stateText = undefined, stateKind = '' } = {}) {
  let card = document.getElementById(`card-${id}`);
  if (!card) {
    card = document.createElement('div');
    card.className = 'video-card no-video';
    card.id = `card-${id}`;

    const avatarWrap = document.createElement('div');
    avatarWrap.className = 'card-avatar-wrap';
    const avatar = document.createElement('div');
    avatar.className = 'avatar-lg';
    avatar.style.background = avatarColor;
    avatar.textContent = initialsOf(name);
    const camOff = document.createElement('div');
    camOff.className = 'cam-off-text';
    camOff.textContent = 'Camera off';
    avatarWrap.appendChild(avatar);
    avatarWrap.appendChild(camOff);

    const video = document.createElement('video');
    video.autoplay = true;
    video.playsInline = true;
    video.muted = muted;

    const relayImg = document.createElement('img');
    relayImg.className = 'relay-img hidden';
    relayImg.alt = `${name} video`;

    const overlay = document.createElement('div');
    overlay.className = 'card-overlay';
    const namePill = document.createElement('span');
    namePill.className = 'tile-pill peer-name';
    namePill.textContent = name;
    const statePill = document.createElement('span');
    statePill.className = 'tile-pill tile-state hidden';
    overlay.appendChild(namePill);
    overlay.appendChild(statePill);

    card.appendChild(avatarWrap);
    card.appendChild(video);
    card.appendChild(relayImg);
    card.appendChild(overlay);
    videoGrid.appendChild(card);
  } else {
    card.querySelector('.peer-name').textContent = name;
  }

  if (stream) {
    const video = card.querySelector('video');
    const relayImg = card.querySelector('.relay-img');
    relayImg.classList.add('hidden');
    video.classList.remove('hidden');
    if (video.srcObject !== stream) {
      video.srcObject = stream;
      video.play().catch(() => {});
    }
    const hasVideo = stream.getVideoTracks().some((t) => t.readyState === 'live');
    const info = participants.get(id);
    card.classList.toggle('no-video', !((info ? (info.camOn || info.sharing) : true) && hasVideo));
  }
  if (stateText !== undefined) setCardState(id, stateText, stateKind);
  return card;
}

function setCardState(id, text, kind = '') {
  const pill = document.getElementById(`card-${id}`)?.querySelector('.tile-state');
  if (!pill) return;
  if (!text) { pill.classList.add('hidden'); pill.textContent = ''; return; }
  pill.textContent = text;
  pill.className = `tile-pill tile-state${kind ? ` ${kind}` : ''}`;
}

function showRelayVideoFrame(peerId, objectUrl) {
  const info = participants.get(peerId);
  const card = ensureCard(peerId, info?.username || 'Classmate', { avatarColor: info?.avatarColor || '#2563eb' });
  const video = card.querySelector('video');
  const relayImg = card.querySelector('.relay-img');
  video.classList.add('hidden');
  relayImg.classList.remove('hidden');
  relayImg.src = objectUrl;
  card.classList.toggle('no-video', !(info?.camOn || info?.sharing));
}

function removeParticipant(socketId) {
  clearPeerTimer(socketId);
  window.ClassroomMedia.clearPeer(socketId);
  const pc = peers.get(socketId);
  if (pc) {
    pc.onicecandidate = null; pc.ontrack = null;
    pc.oniceconnectionstatechange = null; pc.onconnectionstatechange = null;
    pc.close(); peers.delete(socketId);
  }
  remoteStreams.delete(socketId);
  pendingCandidates.delete(socketId);
  participants.delete(socketId);
  peerModes.delete(socketId);
  document.getElementById(`card-${socketId}`)?.remove();
  syncRelayCapture();
  renderParticipants();
}

// --- SPEAKING INDICATOR (Local Mic Level) ---
function startSpeakingDetector() {
  stopSpeakingDetector();
  const track = localStream?.getAudioTracks()[0];
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!track || !AudioCtx) return;
  try {
    speakCtx = new AudioCtx();
    const src = speakCtx.createMediaStreamSource(new MediaStream([track]));
    const analyser = speakCtx.createAnalyser();
    analyser.fftSize = 256;
    src.connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    speakTimer = setInterval(() => {
      const localCard = document.getElementById('card-local');
      if (!localCard) return;
      if (!track.enabled) { localCard.classList.remove('speaking'); return; }
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) sum += data[i];
      localCard.classList.toggle('speaking', (sum / data.length) > 22);
    }, 180);
  } catch {}
}

function stopSpeakingDetector() {
  clearInterval(speakTimer);
  speakTimer = null;
  try { speakCtx?.close(); } catch {}
  speakCtx = null;
}

// --- CHAT ---
function showEmptyChatHint() {
  if (messagesDiv.children.length > 0) return;
  const empty = document.createElement('div');
  empty.className = 'chat-empty';
  empty.id = 'chat-empty-hint';
  empty.textContent = 'No messages yet. Say hi to your classmates!';
  messagesDiv.appendChild(empty);
}

function appendMessage({ username, role, senderId, message, time }) {
  document.getElementById('chat-empty-hint')?.remove();
  const isSelf = senderId === socket.id;
  const wrapper = document.createElement('div');
  wrapper.className = `msg${isSelf ? ' is-self' : ''}`;
  const meta = document.createElement('div');
  meta.className = 'msg-meta';
  const author = document.createElement('strong');
  author.textContent = isSelf ? `${username} (You)` : `${username}${role === 'faculty' ? ' • Faculty' : ''}`;
  const timeEl = document.createElement('time');
  timeEl.textContent = time || '';
  if (isSelf) { meta.appendChild(timeEl); meta.appendChild(author); }
  else { meta.appendChild(author); meta.appendChild(timeEl); }
  const bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  bubble.textContent = message; // XSS-safe
  wrapper.appendChild(meta);
  wrapper.appendChild(bubble);
  messagesDiv.appendChild(wrapper);
  messagesDiv.scrollTop = messagesDiv.scrollHeight;
}

// --- HTTP FILES ---
function appendFileItem(file) {
  document.getElementById('files-empty-hint')?.remove();
  if (document.getElementById(`file-${file.id}`)) return;
  sharedFilesCount += 1;
  filesBadge.textContent = String(sharedFilesCount);
  filesBadge.classList.remove('hidden');

  const isSelf = file.senderId === socket.id;
  const item = document.createElement('div');
  item.className = 'file-item';
  item.id = `file-${file.id}`;
  const name = document.createElement('div');
  name.className = 'file-name';
  name.textContent = file.name;
  const meta = document.createElement('div');
  meta.className = 'file-meta';
  meta.textContent = `${isSelf ? 'Shared by You' : `From ${file.senderName}`} • ${formatBytes(file.size)} • ${file.time || ''}`;
  const link = document.createElement('a');
  link.className = 'file-download';
  link.href = file.downloadUrl;
  link.download = file.name;
  link.textContent = 'Download';
  item.appendChild(name);
  item.appendChild(meta);
  item.appendChild(link);
  filesList.prepend(item);
}

function setTransferStatus(text) {
  if (!text) { fileTransferStatus.classList.add('hidden'); return; }
  fileTransferStatus.textContent = text;
  fileTransferStatus.classList.remove('hidden');
}

function uploadFileHttp(file) {
  if (!currentRoom || !socket.id) return showStatus('Not connected to room yet.', true, 4000);
  if (file.size > MAX_FILE_BYTES) return showStatus('File exceeds 50 MB limit.', true, 4500);
  if (file.size === 0) return showStatus('Cannot upload an empty file.', true, 4000);

  uploadProgressWrap.classList.remove('hidden');
  uploadProgressBar.style.width = '0%';
  setTransferStatus(`Uploading ${file.name}...`);

  const xhr = new XMLHttpRequest();
  xhr.open('POST', `/api/files?room=${encodeURIComponent(currentRoom)}&senderId=${encodeURIComponent(socket.id)}&name=${encodeURIComponent(file.name)}`, true);
  xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
  xhr.upload.onprogress = (e) => {
    if (e.lengthComputable) {
      const pct = Math.round((e.loaded / e.total) * 100);
      uploadProgressBar.style.width = `${pct}%`;
      setTransferStatus(`Uploading ${file.name} (${pct}%)`);
    }
  };
  xhr.onload = () => {
    uploadProgressWrap.classList.add('hidden');
    if (xhr.status >= 200 && xhr.status < 300) {
      setTransferStatus(`Shared ${file.name}!`);
      setTimeout(() => setTransferStatus(''), 2500);
    } else {
      let errMsg = `Upload failed (${xhr.status})`;
      try { errMsg = JSON.parse(xhr.responseText).error || errMsg; } catch {}
      setTransferStatus(errMsg);
      showStatus(errMsg, true, 5000);
    }
  };
  xhr.onerror = () => { uploadProgressWrap.classList.add('hidden'); setTransferStatus('Upload failed.'); };
  xhr.send(file);
}

// --- MEDIA, FRONT/BACK FLIP CAMERA & SCREEN SHARE ---
async function acquireMedia(mode) {
  if (mode === 'chat') return null;
  if (!navigator.mediaDevices?.getUserMedia) {
    showStatus('Camera/mic require HTTPS or localhost. Joining in Chat & Files mode.', true, 6000);
    return null;
  }
  const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true };
  if (mode === 'video') {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio,
        video: {
          facingMode: { ideal: currentFacingMode },
          width: { ideal: 480, max: 640 },
          height: { ideal: 360, max: 480 },
          frameRate: { ideal: 15, max: 24 },
        },
      });
    } catch {
      showStatus('Camera unavailable; trying audio-only mode.', true, 4000);
    }
  }
  try { return await navigator.mediaDevices.getUserMedia({ audio, video: false }); }
  catch { showStatus('Microphone unavailable. Joined in Chat & Files mode.', true, 5000); return null; }
}

function getOutgoingVideoTrack() {
  if (screenStream) {
    const t = screenStream.getVideoTracks()[0];
    if (t && t.readyState === 'live') return t;
  }
  return localStream?.getVideoTracks()[0] || null;
}

function syncMediaControls() {
  const audioTrack = localStream?.getAudioTracks()[0];
  const camTrack = localStream?.getVideoTracks()[0];
  const isSharing = Boolean(screenStream);
  const canShareScreen = Boolean(navigator.mediaDevices?.getDisplayMedia);

  toggleMicBtn.disabled = !audioTrack;
  toggleMicBtn.classList.toggle('off', Boolean(audioTrack && !audioTrack.enabled));
  toggleMicBtn.innerHTML = audioTrack && !audioTrack.enabled ? ICONS.micOff : ICONS.micOn;

  toggleCamBtn.disabled = !camTrack || isSharing;
  toggleCamBtn.classList.toggle('off', Boolean(camTrack && !camTrack.enabled));
  toggleCamBtn.innerHTML = camTrack && !camTrack.enabled ? ICONS.camOff : ICONS.camOn;

  flipCamBtn.disabled = !camTrack || isSharing;
  flipCamBtn.title = currentFacingMode === 'user' ? 'Switch to Back Camera' : 'Switch to Front Camera';

  toggleScreenBtn.disabled = !canShareScreen;
  toggleScreenBtn.classList.toggle('active', isSharing);

  const localCard = document.getElementById('card-local');
  if (localCard) {
    const videoEl = localCard.querySelector('video');
    const preview = isSharing ? screenStream : localStream;
    if (videoEl && preview && videoEl.srcObject !== preview) {
      videoEl.srcObject = preview;
      videoEl.play().catch(() => {});
    }
    // Mirror ONLY front-camera self preview (never back camera or screen share!)
    if (videoEl) videoEl.classList.toggle('mirror', !isSharing && currentFacingMode === 'user');
    localCard.classList.toggle('no-video', !(isSharing || (camTrack && camTrack.enabled)));
    setCardState('local', isSharing ? 'Presenting' : currentFacingMode === 'environment' ? 'Back Cam' : 'You');
  }
  renderParticipants();
}

async function flipCamera() {
  if (!localStream || !localStream.getVideoTracks().length || screenStream) return;
  const nextFacing = currentFacingMode === 'user' ? 'environment' : 'user';
  flipCamBtn.disabled = true;
  try {
    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { exact: nextFacing },
        width: { ideal: 480, max: 640 },
        height: { ideal: 360, max: 480 },
        frameRate: { ideal: 15, max: 24 },
      },
    }).catch(() => navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: nextFacing }, width: { ideal: 480, max: 640 }, height: { ideal: 360, max: 480 } },
    }));

    const newVideoTrack = newStream.getVideoTracks()[0];
    if (!newVideoTrack) throw new Error('No camera track');

    const oldVideoTrack = localStream.getVideoTracks()[0];
    const wasEnabled = oldVideoTrack ? oldVideoTrack.enabled : true;
    newVideoTrack.enabled = wasEnabled;

    if (oldVideoTrack) {
      localStream.removeTrack(oldVideoTrack);
      oldVideoTrack.stop();
    }
    localStream.addTrack(newVideoTrack);
    currentFacingMode = nextFacing;

    await applyVideoTrackToPeers(newVideoTrack);
    syncMediaControls();
    syncRelayCapture();
    showStatus(`Switched to ${nextFacing === 'user' ? 'front' : 'back'} camera.`, false, 2000);
  } catch {
    showStatus('Could not switch camera (this device may have only one camera).', true, 3500);
  } finally {
    flipCamBtn.disabled = !localStream?.getVideoTracks().length || Boolean(screenStream);
  }
}

async function applyVideoTrackToPeers(newTrack) {
  for (const [peerId, pc] of peers.entries()) {
    const sender = pc.getSenders().find((s) => s.track && s.track.kind === 'video');
    if (sender) await sender.replaceTrack(newTrack).catch(() => {});
    else if (newTrack) {
      pc.addTrack(newTrack, screenStream || localStream);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('offer', { target: peerId, offer: serializeDesc(offer) });
      } catch {}
    }
  }
}

async function startScreenShare() {
  if (!navigator.mediaDevices?.getDisplayMedia) return showStatus('Screen sharing works on desktop browsers only.', true, 4000);
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    screenStream.getVideoTracks()[0].onended = () => stopScreenShare();
    await applyVideoTrackToPeers(screenStream.getVideoTracks()[0]);
    syncMediaControls();
    syncRelayCapture();
    socket.emit('media-state', getLocalMediaFlags());
  } catch { screenStream = null; }
}

async function stopScreenShare() {
  if (!screenStream) return;
  for (const t of screenStream.getTracks()) t.stop();
  screenStream = null;
  await applyVideoTrackToPeers(localStream?.getVideoTracks()[0] || null);
  syncMediaControls();
  syncRelayCapture();
  socket.emit('media-state', getLocalMediaFlags());
}

// --- WEBRTC ---
async function flushIceCandidates(targetId, pc) {
  const queue = pendingCandidates.get(targetId);
  if (!queue?.length) return;
  pendingCandidates.delete(targetId);
  for (const c of queue) { try { await pc.addIceCandidate(new RTCIceCandidate(c)); } catch {} }
}

function createPeerConnection(targetId, remoteName, flags = null, initiator = false) {
  if (peers.has(targetId)) { peers.get(targetId).close(); peers.delete(targetId); }
  clearPeerTimer(targetId);

  const prev = participants.get(targetId) || { username: remoteName, role: 'student', rollNo: '', branch: '', avatarColor: '#2563eb', isHost: false, micOn: false, camOn: false, sharing: false, transport: 'p2p' };
  participants.set(targetId, {
    ...prev,
    username: remoteName || prev.username,
    role: flags?.role || prev.role,
    rollNo: flags?.rollNo ?? prev.rollNo,
    branch: flags?.branch ?? prev.branch,
    avatarColor: flags?.avatarColor || prev.avatarColor,
    micOn: flags ? Boolean(flags.micOn) : prev.micOn,
    camOn: flags ? Boolean(flags.camOn) : prev.camOn,
    sharing: flags ? Boolean(flags.sharing) : prev.sharing,
    transport: flags?.transport || prev.transport,
  });
  peerModes.set(targetId, 'connecting');
  ensureCard(targetId, remoteName || prev.username, { avatarColor: participants.get(targetId).avatarColor, stateText: 'Connecting...' });
  renderParticipants();

  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(targetId, pc);

  const audioTrack = localStream?.getAudioTracks()[0] || null;
  if (audioTrack) pc.addTrack(audioTrack, localStream);
  else if (initiator) pc.addTransceiver('audio', { direction: 'recvonly' });

  const videoTrack = getOutgoingVideoTrack();
  if (videoTrack) pc.addTrack(videoTrack, screenStream || localStream);
  else if (initiator) pc.addTransceiver('video', { direction: 'recvonly' });

  pc.ontrack = (event) => {
    let stream = remoteStreams.get(targetId);
    if (event.streams?.[0]) stream = event.streams[0];
    else { if (!stream) stream = new MediaStream(); if (!stream.getTracks().includes(event.track)) stream.addTrack(event.track); }
    remoteStreams.set(targetId, stream);
    ensureCard(targetId, participants.get(targetId)?.username || remoteName, { stream });
  };
  pc.onicecandidate = (e) => { if (e.candidate) socket.emit('ice-candidate', { target: targetId, candidate: serializeCandidate(e.candidate) }); };

  const onState = () => {
    const s = pc.iceConnectionState || pc.connectionState;
    if (s === 'connected' || s === 'completed') {
      clearPeerTimer(targetId);
      peerModes.set(targetId, 'p2p');
      setCardState(targetId, participants.get(targetId)?.sharing ? 'Presenting' : 'P2P');
      syncRelayCapture();
      renderParticipants();
    } else if (s === 'failed') {
      switchPeerToRelay(targetId, cellularDetected ? 'Host Mobile Data detected — switched to Wi-Fi Relay.' : 'Direct P2P blocked — switched to Wi-Fi Relay.', true);
    }
  };
  pc.oniceconnectionstatechange = onState;
  pc.onconnectionstatechange = onState;

  p2pTimers.set(targetId, setTimeout(() => {
    const active = peers.get(targetId);
    const s = active?.iceConnectionState || active?.connectionState;
    if (s !== 'connected' && s !== 'completed') {
      switchPeerToRelay(targetId, cellularDetected ? 'Using Wi-Fi Relay (host Mobile Data detected).' : 'Direct P2P timed out — switched to Wi-Fi Relay.', true);
    }
  }, P2P_FALLBACK_MS));

  return pc;
}

async function initiateP2POffer(socketId, username, flags) {
  if (myTransportPref === 'relay' || flags?.transport === 'relay') return switchPeerToRelay(socketId, '', true);
  try {
    const pc = createPeerConnection(socketId, username, flags, true);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    socket.emit('offer', { target: socketId, offer: serializeDesc(offer) });
  } catch { switchPeerToRelay(socketId, 'Switched to Wi-Fi Relay.', true); }
}

function exitRoomUi() {
  window.ClassroomMedia.reset();
  stopSpeakingDetector();
  if (screenStream) { for (const t of screenStream.getTracks()) t.stop(); screenStream = null; }
  for (const id of [...peers.keys()]) removeParticipant(id);
  for (const t of p2pTimers.values()) clearTimeout(t);
  p2pTimers.clear();
  participants.clear(); peerModes.clear(); pendingCandidates.clear(); remoteStreams.clear();
  cellularDetected = false;
  isRoomHost = false; hostToken = null; roomLocked = false; roomPinRequired = false;
  currentFacingMode = 'user';
  if (localStream) { for (const t of localStream.getTracks()) t.stop(); localStream = null; }

  sharedFilesCount = 0;
  filesBadge.classList.add('hidden');
  filesList.replaceChildren();
  const empty = document.createElement('div');
  empty.className = 'chat-empty'; empty.id = 'files-empty-hint'; empty.textContent = 'No files shared yet.';
  filesList.appendChild(empty);

  videoGrid.replaceChildren(); messagesDiv.replaceChildren();
  qrModal.classList.add('hidden');
  currentRoom = '';
  updateHostUi();
  showView('dashboard');
  showDashPanel('overview');
}

function leaveRoom(confirmFirst = true) {
  if (confirmFirst && currentRoom && !window.confirm('Leave this classroom?')) return;
  if (currentRoom) socket.emit('leave-room');
  exitRoomUi();
}

// --- WEB QR SCANNER ---
function stopQrScanner() {
  clearInterval(scanLoopTimer); scanLoopTimer = null;
  if (scanStream) { for (const t of scanStream.getTracks()) t.stop(); scanStream = null; }
  scanVideo.srcObject = null;
  scanModal.classList.add('hidden');
}

async function startQrScanner() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    showStatus('In-browser QR scan works on Chrome Android — use the phone Camera app or the Android app Scan QR button.', true, 5500);
    return;
  }
  try {
    const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
    scanVideo.srcObject = scanStream;
    scanStatus.textContent = 'Point camera at the host QR code.';
    scanModal.classList.remove('hidden');
    scanLoopTimer = setInterval(async () => {
      try {
        const codes = await detector.detect(scanVideo);
        if (codes.length > 0 && codes[0].rawValue) {
          const raw = codes[0].rawValue.trim();
          stopQrScanner();
          if (raw.startsWith('http://') || raw.startsWith('https://')) window.location.href = raw;
          else { document.getElementById('room-id').value = raw.slice(0, 32); showDashPanel('join'); }
        }
      } catch {}
    }, 350);
  } catch { showStatus('Camera permission needed to scan QR code.', true, 4500); stopQrScanner(); }
}

// --- SOCKET EVENTS ---
socket.on('connect', () => {
  lanStatusDot.classList.remove('offline');
  lanStatusText.textContent = 'LAN Ready';
  socket.emit('ping', { t: Date.now() });
  if (currentRoom) {
    socket.emit('join-room', {
      roomId: currentRoom, username: currentUser, role: profile.role,
      rollNo: profile.rollNo, branch: profile.branch, avatarColor: profile.avatarColor,
      pin: currentPin, institution: profile.institution, ...getLocalMediaFlags(),
    });
  }
});
socket.on('disconnect', () => {
  lanStatusDot.classList.add('offline');
  lanStatusText.textContent = 'Offline';
  if (currentRoom) showStatus('Connection lost. Reconnecting automatically...', true, 0);
});
socket.on('pong', ({ t }) => {
  if (typeof t === 'number') {
    lastRttMs = Math.max(1, Date.now() - t);
    introRtt.textContent = `${lastRttMs} ms`;
    statRtt.textContent = `${lastRttMs} ms`;
    setBadge(chkWsBadge, `OK (${lastRttMs} ms)`, 'ok');
  }
});

socket.on('join-denied', ({ message }) => {
  showStatus(message || 'Could not join room.', true, 6000);
  exitRoomUi();
  showDashPanel('join');
});

socket.on('room-joined', ({ roomId, institution, isHost, hostToken: token, locked, pinRequired, participants: existing, chatHistory, files }) => {
  currentRoom = roomId;
  isRoomHost = Boolean(isHost);
  hostToken = token || null;
  roomLocked = Boolean(locked);
  roomPinRequired = Boolean(pinRequired);
  roomBadge.textContent = roomId;
  sidebarRoomName.textContent = roomId;
  if (institution) { topbarInst.textContent = institution; topbarInst.classList.remove('hidden'); }
  chatInput.placeholder = `Message ${roomId}...`;
  updateHostUi();

  messagesDiv.replaceChildren();
  for (const m of chatHistory || []) appendMessage(m);
  showEmptyChatHint();
  for (const f of files || []) appendFileItem(f);

  for (const p of existing || []) {
    participants.set(p.socketId, { ...p, transport: p.transport || 'p2p' });
    peerModes.set(p.socketId, p.transport === 'relay' || myTransportPref === 'relay' ? 'relay' : 'connecting');
    ensureCard(p.socketId, p.username, {
      avatarColor: p.avatarColor || '#2563eb',
      stateText: p.transport === 'relay' || myTransportPref === 'relay' ? 'Relay' : 'Connecting...',
      stateKind: p.transport === 'relay' || myTransportPref === 'relay' ? 'relay' : '',
    });
  }
  syncRelayCapture();
  renderParticipants();
});

socket.on('host-promoted', ({ hostToken: token }) => {
  isRoomHost = true;
  hostToken = token;
  updateHostUi();
  renderParticipants();
  showStatus('You are now the room Host.', false, 3500);
});

socket.on('room-settings', ({ locked, pinRequired, hostId }) => {
  roomLocked = Boolean(locked);
  roomPinRequired = Boolean(pinRequired);
  for (const [id, info] of participants.entries()) info.isHost = id === hostId;
  updateHostUi();
  renderParticipants();
});

socket.on('force-mute', ({ by }) => {
  const track = localStream?.getAudioTracks()[0];
  if (track && track.enabled) {
    track.enabled = false;
    syncMediaControls();
    socket.emit('media-state', getLocalMediaFlags());
    showStatus(`Muted by host (${by}).`, false, 3500);
  }
});

socket.on('kicked', ({ reason }) => {
  showStatus(reason || 'Removed from room.', true, 6000);
  exitRoomUi();
});

socket.on('user-joined', (p) => initiateP2POffer(p.socketId, p.username, p));
socket.on('offer', async ({ from, offer, username, role, rollNo, branch, avatarColor, micOn, camOn, sharing, transport }) => {
  if (myTransportPref === 'relay' || transport === 'relay') return switchPeerToRelay(from, '', false);
  try {
    const pc = peers.get(from) || createPeerConnection(from, username, { role, rollNo, branch, avatarColor, micOn, camOn, sharing, transport }, false);
    await pc.setRemoteDescription(new RTCSessionDescription(offer));
    await flushIceCandidates(from, pc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    socket.emit('answer', { target: from, answer: serializeDesc(answer) });
  } catch { switchPeerToRelay(from, 'Switched to Wi-Fi Relay.', true); }
});
socket.on('answer', async ({ from, answer }) => {
  const pc = peers.get(from);
  if (!pc) return;
  try { await pc.setRemoteDescription(new RTCSessionDescription(answer)); await flushIceCandidates(from, pc); }
  catch { switchPeerToRelay(from, 'Switched to Wi-Fi Relay.', true); }
});
socket.on('ice-candidate', async ({ from, candidate }) => {
  const candStr = candidate?.candidate || '';
  if (candStr.includes(' 192.0.0.') || candStr.includes('network-cost 999')) cellularDetected = true;
  const pc = peers.get(from);
  if (pc && pc.remoteDescription) { try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {} return; }
  const q = pendingCandidates.get(from) || []; q.push(candidate); pendingCandidates.set(from, q);
});
socket.on('relay-toggle', ({ from, mode }) => {
  if (mode === 'relay') switchPeerToRelay(from, '', false);
  else if (myTransportPref !== 'relay') {
    const info = participants.get(from);
    if (info) { peerModes.set(from, 'connecting'); info.transport = 'p2p'; syncRelayCapture(); renderParticipants(); }
  }
});
socket.on('media-state', ({ socketId, micOn, camOn, sharing, transport }) => {
  const info = participants.get(socketId);
  if (!info) return;
  info.micOn = Boolean(micOn); info.camOn = Boolean(camOn); info.sharing = Boolean(sharing);
  if (transport) info.transport = transport;
  const card = document.getElementById(`card-${socketId}`);
  if (card) {
    const stream = remoteStreams.get(socketId);
    const hasLive = stream?.getVideoTracks().some((t) => t.readyState === 'live');
    if (peerModes.get(socketId) === 'relay') {
      card.classList.toggle('no-video', !(info.camOn || info.sharing));
      setCardState(socketId, info.sharing ? 'Presenting (Relay)' : 'Relay', 'relay');
    } else {
      card.classList.toggle('no-video', !((info.camOn || info.sharing) && hasLive));
      if (info.sharing) setCardState(socketId, 'Presenting');
    }
  }
  renderParticipants();
});
socket.on('binary', (buf) => window.ClassroomMedia.handleBinaryFrame(buf, (senderId, url) => showRelayVideoFrame(senderId, url)));
socket.on('user-left', ({ socketId }) => removeParticipant(socketId));
socket.on('chat-message', (entry) => appendMessage(entry));
socket.on('file-shared', (file) => {
  appendFileItem(file);
  if (file.senderId !== socket.id) showStatus(`New file from ${file.senderName}: ${file.name}`, false, 4000);
});
socket.on('file-deleted', ({ id }) => document.getElementById(`file-${id}`)?.remove());
socket.on('error', ({ message }) => { if (message) showStatus(message, true, 4500); });

// --- UI EVENTS ---
document.getElementById('brand-home-btn').addEventListener('click', () => {
  if (document.body.classList.contains('setup-mode') || !viewPermissions.classList.contains('hidden')) return;
  if (currentRoom) leaveRoom(true);
  else showView('dashboard');
});
document.getElementById('intro-nav-dashboard').addEventListener('click', () => {
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch {}
  showView('dashboard');
  showDashPanel(profile.name ? 'overview' : 'profile');
});
document.getElementById('intro-start-btn').addEventListener('click', () => {
  const inst = onboardInstitution.value.trim();
  if (inst) saveProfile({ ...profile, institution: inst });
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch {}
  showView('dashboard');
  showDashPanel(profile.name ? 'overview' : 'profile');
});
document.getElementById('dash-top-profile-btn').addEventListener('click', () => showDashPanel('profile'));
document.getElementById('dash-back-intro').addEventListener('click', () => showView('intro'));
document.getElementById('overview-refresh-btn').addEventListener('click', refreshDashboard);
document.getElementById('overview-scan-btn').addEventListener('click', startQrScanner);
document.getElementById('recheck-btn').addEventListener('click', runPreJoinCheck);
permAllowBtn.addEventListener('click', requestMediaPermission);
joinModeSelect.addEventListener('change', runPreJoinCheck);

document.querySelectorAll('.dash-nav-item, .bnav-item').forEach((b) => b.addEventListener('click', () => showDashPanel(b.dataset.panel)));
document.querySelectorAll('[data-goto-panel]').forEach((b) => b.addEventListener('click', () => showDashPanel(b.dataset.gotoPanel)));

// Profile form
document.querySelectorAll('#color-swatches .swatch').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#color-swatches .swatch').forEach((s) => s.classList.remove('active'));
    btn.classList.add('active');
    updateProfilePreview();
  });
});
[profName, profRole, profRoll, profBranch].forEach((el) => el.addEventListener('input', updateProfilePreview));

profileForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const name = profName.value.trim();
  if (!name) { showStatus('Please enter your full name.', true, 4000); profName.focus(); return; }
  const color = document.querySelector('#color-swatches .swatch.active')?.dataset.color || '#2563eb';
  saveProfile({
    name,
    role: profRole.value,
    rollNo: profRoll.value.trim(),
    branch: profBranch.value.trim(),
    institution: profInstitution.value.trim(),
    avatarColor: color,
  });
  try { localStorage.setItem(ONBOARD_KEY, '1'); } catch {}
  const wasSetup = document.body.classList.contains('setup-mode');
  if (wasSetup) {
    setSetupMode(false);
    showStatus('Setup complete! Welcome to Offline Classroom.', false, 2500);
    showDashPanel('overview');
  } else {
    showStatus('Profile saved on this device!', false, 2500);
    showDashPanel('join');
  }
});

// First-run setup permission buttons
setupAllowBtn?.addEventListener('click', async () => {
  setupAllowBtn.disabled = true;
  setupAllowBtn.textContent = 'Requesting...';
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
    for (const t of stream.getTracks()) t.stop();
    await refreshSetupPermissions();
    showSetupProfile();
  } catch (err) {
    setupPermHelp.textContent = err.name === 'NotFoundError'
      ? 'No camera/mic found — continuing with Chat & Files support.'
      : 'Permission denied. Allow Camera & Mic in browser settings, or tap Continue to Profile.';
    setupPermHelp.classList.remove('hidden');
    await refreshSetupPermissions();
  } finally {
    setupAllowBtn.disabled = false;
    setupAllowBtn.textContent = 'Allow Camera & Mic';
  }
});
document.getElementById('setup-skip-perm-btn')?.addEventListener('click', showSetupProfile);

// QR controls
qrRoomInput.addEventListener('input', () => { qrTargetUrl.textContent = getRoomShareUrl(qrRoomInput.value.trim() || 'class-101'); });
document.getElementById('qr-refresh-btn').addEventListener('click', updateDashQr);
document.getElementById('qr-copy-btn').addEventListener('click', () => copyText(getRoomShareUrl(qrRoomInput.value.trim() || 'class-101')));
document.getElementById('dash-copy-ip').addEventListener('click', () => copyText(`${preferredHostUrl}/`));

// Join Room submit (uses saved profile — zero re-typing!)
joinForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!profile.name?.trim()) {
    showStatus('Please save your profile once before joining a classroom.', true, 4500);
    showDashPanel('profile');
    profName.focus();
    return;
  }
  const roomEl = document.getElementById('room-id');
  const rawRoom = roomEl.value.trim();
  if (!rawRoom) { showStatus('Please enter a room name.', true, 4000); roomEl.focus(); return; }

  const rawPin = document.getElementById('room-pin').value.replace(/\D/g, '');
  if (rawPin && (rawPin.length < 4 || rawPin.length > 6)) {
    showStatus('Room PIN must be 4 to 6 digits (or leave blank).', true, 4000);
    return;
  }

  window.ClassroomMedia.initAudioOutput();
  const btn = document.getElementById('join-btn');
  btn.disabled = true; btn.textContent = 'Entering...';

  currentUser = profile.name.trim();
  currentRoom = rawRoom;
  currentPin = rawPin;
  currentFacingMode = 'user';
  myTransportPref = transportPrefSelect.value === 'relay' ? 'relay' : 'auto';

  try {
    localStream = await acquireMedia(joinModeSelect.value);
    showView('room');
    roomBadge.textContent = currentRoom;
    sidebarRoomName.textContent = currentRoom;
    qrRoomInput.value = currentRoom;
    chatInput.placeholder = `Message ${currentRoom}...`;

    const isMobile = window.matchMedia('(max-width: 768px)').matches;
    setSidebarOpen(leftSidebar, togglePeopleBtn, !isMobile);
    setSidebarOpen(rightSidebar, toggleRightBtn, !isMobile);
    switchRightTab('chat');

    ensureCard('local', `${currentUser} (You)`, { stream: localStream, muted: true, avatarColor: profile.avatarColor, stateText: 'You' });
    syncMediaControls();
    startSpeakingDetector();
    updateTransportPill();

    socket.emit('join-room', {
      roomId: currentRoom, username: currentUser, role: profile.role,
      rollNo: profile.rollNo, branch: profile.branch, avatarColor: profile.avatarColor,
      pin: currentPin, institution: profile.institution, ...getLocalMediaFlags(),
    });
  } catch (err) {
    showStatus(`Could not join room: ${err?.message || err}`, true, 5000);
  } finally {
    btn.disabled = false; btn.textContent = 'Enter Classroom';
  }
});

// Host Controls
hostLockBtn.addEventListener('click', () => {
  if (!isRoomHost || !hostToken) return;
  socket.emit('host-action', { hostToken, action: 'lock', locked: !roomLocked });
});
hostPinBtn.addEventListener('click', () => {
  if (!isRoomHost || !hostToken) return;
  const val = window.prompt('Enter 4–6 digit Room PIN (leave empty to remove PIN):', '');
  if (val === null) return;
  socket.emit('host-action', { hostToken, action: 'set-pin', pin: val.replace(/\D/g, '') });
  showStatus(val.trim() ? 'Room PIN updated.' : 'Room PIN removed.', false, 2500);
});
document.getElementById('host-attendance-btn').addEventListener('click', () => {
  if (!isRoomHost || !hostToken) return;
  const url = `/api/rooms/${encodeURIComponent(currentRoom)}/attendance.csv?hostToken=${encodeURIComponent(hostToken)}`;
  const a = document.createElement('a');
  a.href = url; a.download = `attendance-${currentRoom}.csv`;
  document.body.appendChild(a); a.click(); a.remove();
});

// Room Controls
chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const message = chatInput.value.trim();
  if (!message) return;
  socket.emit('chat-message', { message });
  chatInput.value = '';
});
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0]; fileInput.value = '';
  if (file) uploadFileHttp(file);
});
toggleMicBtn.addEventListener('click', () => {
  const t = localStream?.getAudioTracks()[0]; if (!t) return;
  t.enabled = !t.enabled; syncMediaControls(); socket.emit('media-state', getLocalMediaFlags());
});
toggleCamBtn.addEventListener('click', () => {
  const t = localStream?.getVideoTracks()[0]; if (!t || screenStream) return;
  t.enabled = !t.enabled; syncMediaControls(); socket.emit('media-state', getLocalMediaFlags());
});
flipCamBtn.addEventListener('click', flipCamera);
toggleScreenBtn.addEventListener('click', () => (screenStream ? stopScreenShare() : startScreenShare()));
switchRelayBtn.addEventListener('click', () => forceAllPeersToRelay(myTransportPref !== 'relay'));
togglePeopleBtn.addEventListener('click', () => setSidebarOpen(leftSidebar, togglePeopleBtn, leftSidebar.classList.contains('collapsed')));
toggleRightBtn.addEventListener('click', () => setSidebarOpen(rightSidebar, toggleRightBtn, rightSidebar.classList.contains('collapsed')));
document.getElementById('close-people-btn').addEventListener('click', () => setSidebarOpen(leftSidebar, togglePeopleBtn, false));
document.getElementById('close-right-btn').addEventListener('click', () => setSidebarOpen(rightSidebar, toggleRightBtn, false));
tabChatBtn.addEventListener('click', () => switchRightTab('chat'));
tabFilesBtn.addEventListener('click', () => switchRightTab('files'));

document.getElementById('room-qr-btn').addEventListener('click', openQrModal);
document.getElementById('sidebar-qr-btn').addEventListener('click', openQrModal);
modalTabRoom.addEventListener('click', () => { modalTab = 'room'; renderQrModal(); });
modalTabApk.addEventListener('click', () => { modalTab = 'apk'; renderQrModal(); });
document.getElementById('qr-modal-close').addEventListener('click', () => qrModal.classList.add('hidden'));
qrModal.addEventListener('click', (e) => { if (e.target === qrModal) qrModal.classList.add('hidden'); });
document.getElementById('modal-copy-btn').addEventListener('click', () => copyText(modalQrUrl.textContent));
document.getElementById('copy-url-btn').addEventListener('click', () => copyText(getRoomShareUrl(currentRoom), copyUrlText, 'Copy'));
copyHostIpBtn.addEventListener('click', () => copyText(getRoomShareUrl(currentRoom)));
document.getElementById('leave-btn').addEventListener('click', () => leaveRoom(true));

document.getElementById('web-scan-qr-btn').addEventListener('click', startQrScanner);
document.getElementById('scan-modal-close').addEventListener('click', stopQrScanner);
document.getElementById('scan-cancel-btn').addEventListener('click', stopQrScanner);
scanModal.addEventListener('click', (e) => { if (e.target === scanModal) stopQrScanner(); });

window.addEventListener('beforeunload', () => {
  window.ClassroomMedia.reset(); stopSpeakingDetector();
  if (screenStream) for (const t of screenStream.getTracks()) t.stop();
  if (localStream) for (const t of localStream.getTracks()) t.stop();
});

// --- PWA ---
let deferredInstallPrompt = null;
const installAppBtn = document.getElementById('install-app-btn');
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; installAppBtn?.classList.remove('hidden'); });
installAppBtn?.addEventListener('click', async () => { if (!deferredInstallPrompt) return; deferredInstallPrompt.prompt(); await deferredInstallPrompt.userChoice; deferredInstallPrompt = null; installAppBtn.classList.add('hidden'); });

// --- STARTUP BOOT SEQUENCE ---
async function runBootSequence() {
  bootRetryBtn.classList.add('hidden');
  bootProgressBar.style.width = '18%';
  bootStatusText.textContent = 'Loading saved profile...';
  [bootChkProfile, bootChkServer, bootChkWs, bootChkMedia].forEach((el) => { el.className = 'boot-chk'; });

  syncProfileUI();
  document.querySelectorAll('#color-swatches .swatch').forEach((s) => s.classList.toggle('active', s.dataset.color === (profile.avatarColor || '#2563eb')));
  bootChkProfile.className = profile.name ? 'boot-chk ok' : 'boot-chk warn';

  bootProgressBar.style.width = '40%';
  bootStatusText.textContent = 'Checking local classroom server...';
  const health = await refreshDashboard();
  if (!health?.ok) {
    bootChkServer.className = 'boot-chk err';
    bootStatusText.textContent = 'Cannot reach local server.';
    bootRetryBtn.classList.remove('hidden');
    return;
  }
  bootChkServer.className = 'boot-chk ok';

  bootProgressBar.style.width = '72%';
  bootStatusText.textContent = 'Connecting live link...';
  const wsOk = await socket.waitForWelcome(2000);
  bootChkWs.className = wsOk ? 'boot-chk ok' : 'boot-chk warn';

  bootProgressBar.style.width = '92%';
  bootStatusText.textContent = 'Preparing camera & relay engine...';
  bootChkMedia.className = window.ClassroomMedia ? 'boot-chk ok' : 'boot-chk warn';

  bootProgressBar.style.width = '100%';
  bootStatusText.textContent = 'Ready!';

  const params = new URLSearchParams(window.location.search);
  const prefillRoom = params.get('room');
  let onboarded = false;
  try { onboarded = localStorage.getItem(ONBOARD_KEY) === '1'; } catch {}
  // On Android WebView, native app already completed permissions + profile once
  const hasSavedSetup = Boolean(profile.name?.trim()) && (onboarded || Boolean(window.AndroidProfileBridge));
  if (hasSavedSetup && !onboarded) {
    try { localStorage.setItem(ONBOARD_KEY, '1'); } catch {}
  }

  if (prefillRoom && hasSavedSetup) {
    document.getElementById('room-id').value = prefillRoom.slice(0, 32);
    qrRoomInput.value = prefillRoom.slice(0, 32);
    showView('dashboard');
    showDashPanel('join');
  } else if (hasSavedSetup) {
    showView('dashboard');
    showDashPanel('overview');
  } else {
    if (prefillRoom) {
      document.getElementById('room-id').value = prefillRoom.slice(0, 32);
      qrRoomInput.value = prefillRoom.slice(0, 32);
    }
    const [cam, mic] = window.isSecureContext && navigator.mediaDevices?.getUserMedia
      ? await Promise.all([queryPermissionState('camera'), queryPermissionState('microphone')])
      : ['unknown', 'unknown'];
    if (cam === 'granted' && mic === 'granted') {
      showSetupProfile();
    } else {
      await showSetupPermissions();
    }
  }

  setTimeout(() => bootLoader.classList.add('fade-out'), 260);
}

bootRetryBtn.addEventListener('click', runBootSequence);
runBootSequence();
