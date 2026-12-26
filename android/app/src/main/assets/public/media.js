// Hybrid Media Relay Engine: 16 kHz mono G.711 µ-law audio + adaptive 320x240 JPEG video over WSS binary frames.
// Used automatically whenever direct WebRTC P2P ICE is blocked (e.g., Android hotspot with Mobile Data ON).
(function () {
  const FRAME_AUDIO = 0x01;
  const FRAME_VIDEO = 0x02;
  const HEADER_LEN = 13;
  const TARGET_SAMPLE_RATE = 16000;
  const VIDEO_WIDTH = 320;
  const VIDEO_HEIGHT = 240;
  const VIDEO_INTERVAL_MS = 200; // 5 fps
  const MAX_JPEG_BYTES = 60 * 1024;

  // Standard G.711 µ-law encoding/decoding (pure JS, zero external codecs)
  function encodeMulawSample(sample) {
    const BIAS = 0x84;
    const CLIP = 32635;
    let pcm = Math.max(-1, Math.min(1, sample)) * 32767;
    let sign = 0;
    if (pcm < 0) { sign = 0x80; pcm = -pcm; }
    if (pcm > CLIP) pcm = CLIP;
    pcm += BIAS;
    let exponent = 7;
    for (let mask = 0x4000; (pcm & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
    const mantissa = (pcm >> (exponent + 3)) & 0x0f;
    return ~(sign | (exponent << 4) | mantissa) & 0xff;
  }

  function decodeMulawSample(uVal) {
    const inv = (~uVal) & 0xff;
    const sign = inv & 0x80;
    const exponent = (inv >> 4) & 0x07;
    const mantissa = inv & 0x0f;
    let pcm = ((mantissa << 3) + 0x84) << exponent;
    pcm -= 0x84;
    if (sign !== 0) pcm = -pcm;
    return pcm / 32768;
  }

  function packFrame(type, payloadBytes) {
    const out = new Uint8Array(HEADER_LEN + payloadBytes.length);
    out[0] = type;
    // Bytes 1..12 are overwritten by the server with the authenticated sender's real socketId
    out.set(payloadBytes, HEADER_LEN);
    return out;
  }

  function unpackFrame(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    if (bytes.length <= HEADER_LEN) return null;
    const type = bytes[0];
    let senderId = '';
    for (let i = 1; i < HEADER_LEN; i++) senderId += String.fromCharCode(bytes[i]);
    return {
      type,
      senderId: senderId.trim(),
      payload: bytes.subarray(HEADER_LEN),
    };
  }

  // Audio playback state
  let playCtx = null;
  const nextPlayTime = new Map(); // senderId -> audioCtx.currentTime cursor

  // Audio/Video capture state
  let captureCtx = null;
  let captureSource = null;
  let captureProcessor = null;
  let captureTrackId = null;
  let videoTimer = null;
  let captureCanvas = null;
  let captureVideoEl = null;
  const peerFrameUrls = new Map(); // senderId -> last ObjectURL

  function initAudioOutput() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!playCtx) playCtx = new AudioCtx();
    if (playCtx.state === 'suspended') playCtx.resume().catch(() => {});
  }

  function playAudioPayload(senderId, ulawBytes) {
    if (!playCtx || playCtx.state !== 'running') return;
    const samples = new Float32Array(ulawBytes.length);
    for (let i = 0; i < ulawBytes.length; i++) samples[i] = decodeMulawSample(ulawBytes[i]);

    const buffer = playCtx.createBuffer(1, samples.length, TARGET_SAMPLE_RATE);
    buffer.getChannelData(0).set(samples);

    const src = playCtx.createBufferSource();
    src.buffer = buffer;
    src.connect(playCtx.destination);

    const now = playCtx.currentTime;
    let startAt = nextPlayTime.get(senderId) || now;
    if (startAt < now || startAt > now + 0.6) startAt = now + 0.04;
    src.start(startAt);
    nextPlayTime.set(senderId, startAt + buffer.duration);
  }

  function handleBinaryFrame(arrayBuffer, onVideoFrame) {
    const frame = unpackFrame(arrayBuffer);
    if (!frame || !frame.senderId) return;

    if (frame.type === FRAME_AUDIO) {
      playAudioPayload(frame.senderId, frame.payload);
    } else if (frame.type === FRAME_VIDEO && onVideoFrame) {
      const blob = new Blob([frame.payload], { type: 'image/jpeg' });
      const url = URL.createObjectURL(blob);
      const prev = peerFrameUrls.get(frame.senderId);
      peerFrameUrls.set(frame.senderId, url);
      onVideoFrame(frame.senderId, url);
      if (prev) setTimeout(() => URL.revokeObjectURL(prev), 300);
    }
  }

  function startAudioCapture(audioStream, sendBinary, isMicActive) {
    const track = audioStream?.getAudioTracks()[0];
    if (!track) return;
    if (captureProcessor && captureTrackId === track.id) return;
    stopAudioCapture();

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    captureCtx = new AudioCtx();
    if (captureCtx.state === 'suspended') captureCtx.resume().catch(() => {});

    captureSource = captureCtx.createMediaStreamSource(new MediaStream([track]));
    // ScriptProcessor works universally across Chrome, Edge, Safari, and Android WebView
    captureProcessor = captureCtx.createScriptProcessor(2048, 1, 1);
    captureTrackId = track.id;

    const ratio = captureCtx.sampleRate / TARGET_SAMPLE_RATE;
    captureProcessor.onaudioprocess = (e) => {
      if (!isMicActive()) return;
      const input = e.inputBuffer.getChannelData(0);
      const outLen = Math.floor(input.length / ratio);
      if (outLen <= 0) return;
      const ulaw = new Uint8Array(outLen);
      for (let i = 0; i < outLen; i++) {
        ulaw[i] = encodeMulawSample(input[Math.floor(i * ratio)]);
      }
      sendBinary(packFrame(FRAME_AUDIO, ulaw));
    };

    // Route through a silent gain node so onaudioprocess fires without local echo feedback
    const silent = captureCtx.createGain();
    silent.gain.value = 0;
    captureSource.connect(captureProcessor);
    captureProcessor.connect(silent);
    silent.connect(captureCtx.destination);
  }

  function stopAudioCapture() {
    try { captureProcessor?.disconnect(); } catch {}
    try { captureSource?.disconnect(); } catch {}
    try { captureCtx?.close(); } catch {}
    captureProcessor = null;
    captureSource = null;
    captureCtx = null;
    captureTrackId = null;
  }

  function startVideoCapture(getVideoStream, sendBinary, isVideoActive, canSendVideo) {
    if (videoTimer) return;
    captureCanvas = document.createElement('canvas');
    captureCanvas.width = VIDEO_WIDTH;
    captureCanvas.height = VIDEO_HEIGHT;
    const ctx = captureCanvas.getContext('2d');

    captureVideoEl = document.createElement('video');
    captureVideoEl.muted = true;
    captureVideoEl.playsInline = true;
    captureVideoEl.autoplay = true;

    let encoding = false;
    videoTimer = setInterval(() => {
      if (encoding || !isVideoActive() || !canSendVideo()) return;
      const stream = getVideoStream();
      if (!stream || stream.getVideoTracks().every((t) => t.readyState !== 'live')) return;
      if (captureVideoEl.srcObject !== stream) {
        captureVideoEl.srcObject = stream;
        captureVideoEl.play().catch(() => {});
      }
      if (captureVideoEl.readyState < 2) return;

      encoding = true;
      ctx.drawImage(captureVideoEl, 0, 0, VIDEO_WIDTH, VIDEO_HEIGHT);
      captureCanvas.toBlob(async (blob) => {
        try {
          if (blob && blob.size > 0 && blob.size <= MAX_JPEG_BYTES) {
            const buf = new Uint8Array(await blob.arrayBuffer());
            sendBinary(packFrame(FRAME_VIDEO, buf));
          }
        } finally {
          encoding = false;
        }
      }, 'image/jpeg', 0.55);
    }, VIDEO_INTERVAL_MS);
  }

  function stopVideoCapture() {
    clearInterval(videoTimer);
    videoTimer = null;
    if (captureVideoEl) {
      captureVideoEl.srcObject = null;
      captureVideoEl = null;
    }
    captureCanvas = null;
  }

  function clearPeer(peerId) {
    nextPlayTime.delete(peerId);
    const url = peerFrameUrls.get(peerId);
    if (url) {
      URL.revokeObjectURL(url);
      peerFrameUrls.delete(peerId);
    }
  }

  function stopAllCapture() {
    stopAudioCapture();
    stopVideoCapture();
  }

  function reset() {
    stopAllCapture();
    nextPlayTime.clear();
    for (const url of peerFrameUrls.values()) URL.revokeObjectURL(url);
    peerFrameUrls.clear();
  }

  window.ClassroomMedia = {
    initAudioOutput,
    handleBinaryFrame,
    startAudioCapture,
    stopAudioCapture,
    startVideoCapture,
    stopVideoCapture,
    stopAllCapture,
    clearPeer,
    reset,
    encodeMulawSample,
    decodeMulawSample,
  };
})();
