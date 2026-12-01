// Página do telemóvel: rastreia o movimento físico e envia a pose ao PC.
//  Modo 'xr'  → WebXR immersive-ar (ARCore): odometria visual-inercial real, posição X/Y/Z em metros.
//  Modo 'vio' → sem WebXR (ex.: iPhone): fluxo óptico da câmara (rotação compensada pelo giroscópio)
//               dá a direcção do deslocamento; o acelerómetro detecta os passos e a sua amplitude.
// Transporte: WebSocket (controlo + recurso) e, sempre que possível, canal directo WebRTC pelo Wi-Fi
// (P2P, sem reenvios nem ordem forçada → a pose mais recente chega em poucos milissegundos).
import { OrientationTracker, OneEuro, StepDetector, StepWalker, FlowEstimator, stepDirection, DIR_OFFSET,
  yawPitchFromQuat, rotY, forwardOf, wrap, D2R } from './motion.js';

const $ = (id) => document.getElementById(id);
const hash = new URLSearchParams(location.hash.slice(1));
const sid = hash.get('sid');
let code = hash.get('code');
const key = hash.get('key');                // QR permanente
const TK = 'casa3d-token-' + location.host;
const FIXED = 'https://zilanboss140-del.github.io/casa-3d/ligar.html';
let downSince = 0;
// sem ligação há muito tempo (PC reiniciado → endereço novo): voltar à página fixa, que encontra o PC sozinha
setInterval(() => { if (key && !linked && downSince && Date.now() - downSince > 9000) location.replace(FIXED + '#k=' + encodeURIComponent(key)); }, 1000);

// ---------------- Ligação ao PC: WebSocket (reconexão automática) ----------------
let ws = null, linked = false, backoff = 400, seq = 0, rtt = null, stopped = false;
function setStatus(kind, txt) { $('dot').className = 'dot ' + kind; $('status').textContent = txt; }
function statusLinked() { setStatus('ok', dcOpen ? 'Ligado ao PC · Wi-Fi directo' : 'Ligado ao PC · Internet'); }
function connect() {
  if (stopped) return;
  if (!sid && !key) { setStatus('bad', 'Abra esta página pelo QR Code do PC'); return; }
  const token = localStorage.getItem(TK);
  const q = new URLSearchParams({ role: 'controller', sid: sid || '' });
  if (token) q.set('token', token); else if (key) q.set('key', key); else if (code) q.set('code', code);
  ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws?${q}`);
  ws.onmessage = (e) => onMsg(JSON.parse(e.data), 'ws');
  ws.onclose = (e) => {
    linked = false; downSince ||= Date.now();
    if (key && (e.code === 4001 || e.code === 4004)) { localStorage.removeItem(TK); if (token) { setTimeout(connect, 200); return; } }
    if (e.code === 4001 || e.code === 4004 || e.code === 4029) {
      localStorage.removeItem(TK);
      if (code && e.code === 4001 && token) { setTimeout(connect, 200); return; }
      setStatus('bad', e.code === 4004 ? 'Sessão terminada — digitalize o novo QR no PC' : e.reason || 'Código expirado — digitalize o QR novamente');
      stopped = true; downSince = 0; return;
    }
    if (e.code === 4000) { setStatus('bad', e.reason || 'Desligado'); stopped = true; return; }
    setStatus('wait', 'Ligação perdida — a reconectar…');
    setTimeout(connect, backoff); backoff = Math.min(backoff * 1.7, 4000);
  };
}
function onMsg(m, via) {
  if (m[0] === 'paired') {
    localStorage.setItem(TK, m[1].token); linked = true; backoff = 400; code = null; downSince = 0;
    if (!key) history.replaceState(null, '', location.pathname + '#sid=' + m[1].sid);
    statusLinked(); recal(); // o PC realinha a personagem
  } else if (m[0] === 'pong') { const r = performance.now() - m[1]; rtt = rtt == null ? r : rtt + (r - rtt) * 0.3; }
  else if (m[0] === 'room') $('room').textContent = m[1];
  else if (m[0] === 'bump') navigator.vibrate?.(35);
  else if (m[0] === 'rtc-hello' && via === 'ws') startRTC(m[1]);
  else if (m[0] === 'rtc' && via === 'ws') onRTC(m[1]);
}
function sendWS(msg) {
  if (!ws || ws.readyState !== 1 || !linked) return false;
  if (ws.bufferedAmount > 4000) return false; // rede lenta: descartar amostras antigas (a seguinte substitui)
  ws.send(JSON.stringify(msg)); return true;
}
// Pose: canal directo se aberto, senão WebSocket. Controlo: sempre WebSocket.
function sendPose(msg) {
  if (dcOpen && dc.bufferedAmount < 2000) { try { dc.send(JSON.stringify(msg)); return; } catch { /* recurso */ } }
  sendWS(msg);
}
setInterval(() => { const m = ['ping', performance.now()]; if (dcOpen) { try { dc.send(JSON.stringify(m)); return; } catch { /* */ } } sendWS(m); }, 700);
addEventListener('pagehide', () => { try { ws?.close(1000); pc?.close(); } catch { /* */ } });

// ---------------- Canal directo WebRTC (P2P pela rede local) ----------------
let pc = null, dc = null, dcOpen = false, rtcTarget = null;
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
async function startRTC(target) {
  if (!window.RTCPeerConnection) return;
  try { pc?.close(); } catch { /* */ }
  dcOpen = false; rtcTarget = target;
  pc = new RTCPeerConnection({ iceServers: ICE });
  dc = pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 });
  dc.onopen = () => { dcOpen = true; rtt = null; if (linked) statusLinked(); };
  dc.onclose = () => { dcOpen = false; if (linked) statusLinked(); };
  dc.onmessage = (e) => onMsg(JSON.parse(e.data), 'dc');
  pc.onicecandidate = (e) => { if (e.candidate) sendWS(['rtc', { to: rtcTarget, c: e.candidate.toJSON() }]); };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed' || pc.connectionState === 'closed') { dcOpen = false; if (linked) statusLinked(); }
  };
  await pc.setLocalDescription(await pc.createOffer());
  sendWS(['rtc', { to: target, sdp: pc.localDescription }]);
}
async function onRTC(d) {
  if (!pc || d.from !== rtcTarget) return;
  try {
    if (d.sdp) await pc.setRemoteDescription(d.sdp);
    else if (d.c) await pc.addIceCandidate(d.c);
  } catch (e) { console.warn('rtc', e); }
}

// ---------------- Estado do rastreamento ----------------
const track = { mode: null, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, v: 0, q: 'ok', cal: 0, calYaw: 0, trail: [] };
// nova calibração: a rotação de referência vai em todas as amostras → o PC alinha mesmo que cheguem fora de ordem
let calPending = false;
function recal() { track.cal++; calPending = true; }
let lastUI = 0, sentCount = 0, hz = 0, lastTrail = 0;
const r4 = (v) => Math.round(v * 10000) / 10000;
function emit(now) {
  if (calPending) { calPending = false; track.calYaw = track.yaw; }
  if (now - lastTrail > 50) { lastTrail = now; track.trail.push([track.x, track.z]); if (track.trail.length > 400) track.trail.shift(); }
  sendPose(['t', { m: track.mode, x: r4(track.x), y: r4(track.y), z: r4(track.z), yaw: r4(track.yaw), pitch: r4(track.pitch), v: r4(track.v),
    q: track.q, c: track.cal, cy: r4(track.calYaw), s: ++seq, ts: Math.round(now * 10) / 10, p: dcOpen ? 'p2p' : 'net', l: rtt == null ? null : Math.round(rtt) }]);
  sentCount++;
  if (now - lastUI > 120) { lastUI = now; ui(); }
}
setInterval(() => { hz = sentCount; sentCount = 0; }, 1000);

function setAlert(txt) { const a = $('alert'); a.classList.toggle('hidden', !txt); if (txt) a.textContent = txt; }
function ui() {
  $('vX').textContent = track.x.toFixed(2); $('vZ').textContent = (-track.z).toFixed(2); $('vY').textContent = track.y.toFixed(2);
  $('vYaw').textContent = Math.round(-track.yaw / D2R) + '°'; $('vPitch').textContent = Math.round(track.pitch / D2R) + '°';
  $('vSpd').textContent = track.v.toFixed(1); $('hz').textContent = hz;
  $('lat').textContent = rtt == null ? '—' : Math.round(rtt) + ' ms' + (dcOpen ? ' (Wi-Fi)' : ' (Internet)');
  const c = $('trail'), g = c.getContext('2d'); g.clearRect(0, 0, c.width, c.height);
  const s = 22, cx = c.width / 2, cy = c.height / 2, lx = track.x, lz = track.z;
  g.strokeStyle = 'rgba(201,164,106,.8)'; g.lineWidth = 3; g.beginPath();
  track.trail.forEach(([x, z], i) => { const px = cx + (x - lx) * s, py = cy + (z - lz) * s; i ? g.lineTo(px, py) : g.moveTo(px, py); });
  g.stroke();
  const [fx, fz] = forwardOf(track.yaw);
  g.fillStyle = '#fff'; g.beginPath(); g.arc(cx, cy, 6, 0, 7); g.fill();
  g.strokeStyle = '#fff'; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + fx * 26, cy + fz * 26); g.stroke();
}

// ---------------- Modo XR: WebXR immersive-ar (VIO real do ARCore) ----------------
async function startXR() {
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures: ['local'], optionalFeatures: ['dom-overlay'], domOverlay: { root: $('ov') },
  });
  track.mode = 'xr'; $('mode').textContent = 'Rastreamento 6DoF (ARCore)';
  const gl = $('xrgl').getContext('webgl', { xrCompatible: true, alpha: true });
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
  const ref = await session.requestReferenceSpace('local');
  // A pose do ARCore já é estável: filtros leves (cortes altos) → resposta quase imediata, só tira o tremor fino
  const F = { x: new OneEuro(4.5, 2.5), y: new OneEuro(3.0, 1.5), z: new OneEuro(4.5, 2.5), yaw: new OneEuro(4.0, 1.5), pitch: new OneEuro(4.0, 1.5) };
  let base = null, last = null, lostSince = 0, prevT = 0, px = 0, pz = 0;
  session.addEventListener('end', () => { setAlert('Sessão AR terminada. Recarregue a página para continuar.'); track.q = 'lost'; emit(performance.now()); });
  const onFrame = (t, frame) => {
    session.requestAnimationFrame(onFrame);
    const layer = session.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    const pose = frame.getViewerPose(ref);
    if (!pose || pose.emulatedPosition) {
      // só há orientação: NÃO inventar deslocamento
      if (!lostSince) lostSince = t;
      track.q = 'lost';
      setAlert(t - lostSince > 2500 ? 'Rastreamento perdido — aponte a câmara para o ambiente (luz e objectos) e fique parado um momento' : 'A localizar o espaço…');
      emit(t); return;
    }
    lostSince = 0;
    const p = pose.transform.position, o = pose.transform.orientation;
    const a = yawPitchFromQuat(o.x, o.y, o.z, o.w);
    if (!base) { base = { x: p.x, y: p.y, z: p.z, yaw: a.yaw, pitch: a.pitch }; recal(); }
    // Relocalização (salto brusco da pose): absorver o salto em vez de mover a personagem
    if (last && (Math.hypot(p.x - last.x, p.z - last.z) > 0.35 || Math.abs(wrap(a.yaw - last.yaw)) > 0.6)) {
      base.x += p.x - last.x; base.y += p.y - last.y; base.z += p.z - last.z; base.yaw += wrap(a.yaw - last.yaw);
      setAlert('Rastreamento realinhado');
      setTimeout(() => setAlert(null), 1500);
    } else if (track.q !== 'ok') setAlert(null);
    last = { x: p.x, y: p.y, z: p.z, yaw: a.yaw };
    track.q = 'ok';
    const [rx, rz] = rotY(p.x - base.x, p.z - base.z, -base.yaw);
    track.x = F.x.filter(rx, t); track.z = F.z.filter(rz, t); track.y = F.y.filter(p.y - base.y, t);
    track.yaw = F.yaw.filter(wrapNear(a.yaw - base.yaw, track.yaw), t);
    track.pitch = F.pitch.filter(a.pitch - base.pitch, t);
    const dt = (t - prevT) / 1000; prevT = t;
    if (dt > 0 && dt < 0.2) track.v += (Math.hypot(track.x - px, track.z - pz) / dt - track.v) * 0.15;
    px = track.x; pz = track.z;
    emit(t);
  };
  session.requestAnimationFrame(onFrame);
}
const wrapNear = (a, ref) => ref + wrap(a - ref); // continuidade do ângulo para o filtro

// ---------------- Modo VIO: câmara + giroscópio + acelerómetro (sem WebXR) ----------------
async function startVIO(perms) {
  await perms;
  track.mode = 'vio'; $('mode').textContent = 'Visual-inercial (precisão reduzida)';
  const video = $('cam');
  const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } }, audio: false });
  video.srcObject = stream; video.classList.remove('hidden'); await video.play();
  try { await navigator.wakeLock?.request('screen'); } catch { /* */ }

  const ori = new OrientationTracker(); ori.setStability(0.1);   // resposta rápida às rotações
  const steps = new StepDetector();
  const walker = new StepWalker();
  let rot = { yaw: 0, pitch: 0 }, lastMotion = 0, yawRate = 0, gotOri = false, gotMot = false, lastOriEmit = 0;
  const flowWin = [];  // resultados recentes do fluxo óptico
  let lowSince = 0, lastStepT = 0;

  addEventListener('deviceorientation', (e) => {
    if (e.alpha == null) return; gotOri = true;
    const now = performance.now();
    const o = ori.update(e.alpha, e.beta, e.gamma, now);
    track.yaw = o.yaw; track.pitch = o.pitch;
    if (now - lastMotion > 40 && now - lastOriEmit > 12) { lastOriEmit = now; emit(now); } // sem devicemotion: enviar aqui
  });
  addEventListener('devicemotion', (e) => {
    const now = performance.now(); gotMot = true;
    const dt = lastMotion ? Math.min(0.1, (now - lastMotion) / 1000) : 0; lastMotion = now;
    const rr = e.rotationRate || {};
    rot.yaw += (rr.gamma || 0) * D2R * dt; rot.pitch += (rr.beta || 0) * D2R * dt;
    yawRate = Math.abs(rr.gamma || 0);
    const g = e.accelerationIncludingGravity;
    if (g && g.x != null && steps.update(Math.hypot(g.x, g.y, g.z), now) && yawRate < 70) { // a rodar no lugar ≠ passo
      const recent = flowWin.filter((r) => now - r.t < 700);
      const w = recent.reduce((s, r) => s + r.conf, 0);
      const acc = w > 0 ? {
        conf: w / Math.max(1, recent.length),
        div: recent.reduce((s, r) => s + r.div * r.conf, 0) / w,
        tx: recent.reduce((s, r) => s + r.tx * r.conf, 0) / w,
      } : null;
      let dir = stepDirection(acc);
      if (!dir) { dir = 'fwd'; track.q = 'low'; lowSince ||= now; } else { track.q = 'ok'; lowSince = 0; }
      walker.step(now, steps.stepLength(), DIR_OFFSET[dir]);
      lastStepT = now;
    }
    // andar contínuo: percorre a distância dos passos detectados à cadência actual
    const d = walker.advance(dt);
    if (d > 0) { const [fx, fz] = forwardOf(track.yaw + walker.dirOff); track.x += fx * d; track.z += fz * d; }
    track.v += ((dt > 0 ? d / dt : 0) - track.v) * 0.2;
    emit(now);                                   // envio à taxa dos sensores (~60–100 Hz)
  });

  // fluxo óptico a ~30 imagens/s, comparando com a imagem de 3 quadros antes
  const portrait = video.videoHeight > video.videoWidth;
  const W = portrait ? 72 : 96, Hh = portrait ? 96 : 72;
  const est = new FlowEstimator(W, Hh, portrait ? 48 : 64);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = Hh;
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const ring = [];
  let lastFrame = 0;
  const loop = () => {
    requestAnimationFrame(loop);
    const now = performance.now();
    if (now - lastFrame < 30) return; lastFrame = now;        // ~30 Hz chega para a direcção
    cx.drawImage(video, 0, 0, W, Hh);
    const px = cx.getImageData(0, 0, W, Hh).data, gray = new Uint8Array(W * Hh);
    for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
    ring.push({ gray, rot: { ...rot }, t: now }); if (ring.length > 4) ring.shift();
    if (ring.length === 4) {
      const a = ring[0];
      const r = est.estimate(a.gray, gray, { yaw: rot.yaw - a.rot.yaw, pitch: rot.pitch - a.rot.pitch });
      flowWin.push({ ...r, t: now }); while (flowWin.length && now - flowWin[0].t > 1500) flowWin.shift();
      if (r.conf < 0.15) { lowSince ||= now; } else if (track.q === 'ok') lowSince = 0;
    }
    if (!gotOri || !gotMot) setAlert('Sem dados dos sensores — confirme a autorização de movimento');
    else if (lowSince && now - lowSince > 3000) setAlert('Pouca textura na imagem — aponte a câmara para o ambiente com luz. Direcção dos passos assumida em frente.');
    else setAlert(null);
    if (now - lastStepT > 3000 && track.q === 'low' && !lowSince) track.q = 'ok';
  };
  loop();
}

// ---------------- Arranque ----------------
let xrOK = false;
(async () => { try { xrOK = !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch { xrOK = false; } })();
function begin() {
  if (started) return; started = true;
  $('startMsg').textContent = '';
  // pedidos de permissão dentro do gesto do utilizador (obrigatório no iPhone)
  const perms = Promise.all([
    typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission ? DeviceMotionEvent.requestPermission() : 'granted',
    typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission ? DeviceOrientationEvent.requestPermission() : 'granted',
  ]).then((r) => { if (r.some((x) => x !== 'granted')) throw new Error('Permissão dos sensores recusada'); });
  const run = xrOK ? startXR().catch((e) => { console.warn('WebXR falhou, a usar visual-inercial', e); return startVIO(perms); }) : startVIO(perms);
  run.then(() => $('start').classList.add('hidden'))
    .catch((e) => { started = false; $('startMsg').textContent = 'Não foi possível iniciar: ' + e.message + ' — toque para tentar de novo'; });
}
let started = false;
// Um toque em qualquer sítio (o navegador exige um gesto para câmara/sensores/AR)
$('start').addEventListener('click', begin);
// Sem necessidade de gesto (Android sem WebXR AR): arranca sozinho
(async () => {
  await new Promise((r) => setTimeout(r, 400));
  const needsGesture = xrOK || (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function');
  if (!needsGesture) begin();
})();
connect();
if (!window.isSecureContext) $('startMsg').textContent = 'Esta página precisa de HTTPS para aceder aos sensores.';
window.__track = track; window.__emit = emit; window.__rtc = () => ({ dcOpen, state: pc?.connectionState, rtt });
