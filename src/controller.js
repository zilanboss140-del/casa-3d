// Página do telemóvel: mostra a casa em 3D no próprio ecrã e rastreia o movimento físico, enviando a pose ao PC.
//  Modo 'xr'  → WebXR immersive-ar (ARCore): odometria visual-inercial real, posição X/Y/Z em metros.
//  Modo 'vio' → sem WebXR (ex.: iPhone): passos (acelerómetro, limiar adaptativo) + direcção do passo pelo fluxo
//               óptico da câmara (rotação compensada pelo giroscópio) + rotação pelos sensores de orientação.
// Transporte: WebSocket (controlo + recurso) e canal directo WebRTC pelo Wi-Fi para cada ecrã do PC.
import { OrientationTracker, OneEuro, StepDetector, StepWalker, FlowEstimator, classifyStep, DirectionTracker, DIR_OFFSET,
  yawPitchFromQuat, rotY, wrap, D2R } from './motion.js';
import { createPhoneView } from './phoneview.js';
import { OnlineLink, validRoom } from './online.js';

const $ = (id) => document.getElementById(id);
const hash = new URLSearchParams(location.hash.slice(1));
const sid = hash.get('sid');
let code = hash.get('code');
const key = hash.get('key');                // QR permanente
const SOLO = hash.has('solo');              // só no telemóvel (sem PC)
const ROOM = { sala: hash.get('sala'), chave: hash.get('chave') };
const ONLINE = validRoom(ROOM);             // versão online: sala + chave do QR (sem programa no PC)
const TK = 'casa3d-token-' + location.host;
const FIXED = 'https://zilanboss140-del.github.io/casa-3d/ligar.html';
let downSince = 0;
// sem ligação há muito tempo (PC reiniciado → endereço novo): voltar à página fixa, que encontra o PC sozinha
setInterval(() => {
  if (key && !SOLO && !linked && downSince && Date.now() - downSince > 9000 && !tracking) location.replace(FIXED + '#k=' + encodeURIComponent(key));
}, 1000);

// ---------------- Vista 3D no telemóvel ----------------
const view = createPhoneView($('view'));
$('loading').classList.add('hidden');
$('start').classList.remove('hidden');
let lastRender = 0, roomName = '';
function renderView(now) {
  if (now - lastRender < 8) return;          // evita desenhar duas vezes no mesmo fotograma
  lastRender = now;
  const r = view.render(tracking ? track : null);
  if (r !== roomName) { roomName = r; $('room').textContent = r; }
}
function viewLoop() { requestAnimationFrame(viewLoop); renderView(performance.now()); } // arrancado no fim (depois de tudo declarado)
let camFull = false;
$('swap').onclick = (e) => {
  e.stopPropagation(); camFull = !camFull;
  $('cam').classList.toggle('full', camFull); $('view').classList.toggle('off', camFull);
  $('swap').textContent = camFull ? 'Ver casa' : 'Ver câmara';
};

// ---------------- Ligação ao PC: WebSocket (reconexão automática) ----------------
let ws = null, linked = false, backoff = 400, seq = 0, rtt = null, stopped = false, displayCount = 1;
function setStatus(kind, txt) { $('dot').className = 'dot ' + kind; $('status').textContent = txt; }
function statusLinked() { setStatus('ok', openDCs() ? 'PC ligado · Wi-Fi directo' : 'PC ligado · Internet'); }
function connect() {
  if (stopped) return;
  if (ONLINE) { startOnline(); return; }
  if (SOLO) { setStatus('wait', 'Só no telemóvel — à procura do PC…'); findPC(); return; }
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
      setStatus('bad', e.code === 4004 ? 'Sessão terminada — leia o QR de novo' : e.reason || 'Código expirado — leia o QR de novo');
      stopped = true; downSince = 0; return;
    }
    if (e.code === 4000) { setStatus('bad', e.reason || 'Desligado'); stopped = true; return; }
    setStatus('wait', 'Ligação ao PC perdida — a reconectar…');
    setTimeout(connect, backoff); backoff = Math.min(backoff * 1.7, 4000);
  };
}
function onMsg(m, via) {
  if (m[0] === 'paired') {
    localStorage.setItem(TK, m[1].token); linked = true; backoff = 400; code = null; downSince = 0;
    if (!key) history.replaceState(null, '', location.pathname + '#sid=' + m[1].sid);
    statusLinked(); recal(); // o PC realinha a personagem
  } else if (m[0] === 'pong') { const r = performance.now() - m[1]; rtt = rtt == null ? r : rtt + (r - rtt) * 0.3; }
  else if (m[0] === 'bump') navigator.vibrate?.(35);
  else if (m[0] === 'pose') { if (tracking) view.correct(m[1].x, m[1].z, m[1].yaw); }
  else if (m[0] === 'tp') view.teleport(m[1].x, m[1].z, m[1].yaw, tracking ? track : null); // o PC mudou de divisão
  else if (m[0] === 'displays') { displayCount = m[1]; if (linked) statusLinked(); }
  else if (m[0] === 'rtc-hello' && via !== 'dc') startRTC(m[1]);
  else if (m[0] === 'rtc' && via !== 'dc') onRTC(m[1]);
}
function sendWS(msg) {
  if (ONLINE) {                               // versão online: mensagens cifradas pelos servidores públicos
    if (!link) return false;
    const m = typeof msg === 'string' ? JSON.parse(msg) : msg;
    link.send(m, { pose: m[0] === 't' }); return true;
  }
  if (!ws || ws.readyState !== 1 || !linked) return false;
  if (ws.bufferedAmount > 4000) return false; // rede lenta: descartar amostras antigas (a seguinte substitui)
  ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); return true;
}
// Pose: canal directo para cada ecrã que o tenha; WebSocket se algum ecrã ainda não tiver canal directo.
function sendPose(msg) {
  const s = JSON.stringify(msg);
  let sent = 0;
  for (const p of peers.values()) if (p.open && p.dc.bufferedAmount < 2000) { try { p.dc.send(s); sent++; } catch { /* */ } }
  if (sent < displayCount) sendWS(s);
}
setInterval(() => {
  const m = JSON.stringify(['ping', performance.now()]);
  const p = [...peers.values()].find((x) => x.open);
  if (p) { try { p.dc.send(m); return; } catch { /* */ } }
  sendWS(m);
}, 700);
addEventListener('pagehide', () => { try { ws?.close(1000); for (const p of peers.values()) p.pc.close(); } catch { /* */ } });

// ---------------- Versão online (sem programa no PC) ----------------
let link = null;
const pcs = new Map();                       // ecrãs (PCs) vistos recentemente
const activePCs = () => { let n = 0; const t = Date.now(); for (const [id, ts] of pcs) { if (t - ts < 5000) n++; else pcs.delete(id); } return n; };
async function startOnline() {
  setStatus('wait', 'A ligar à Internet…');
  link = new OnlineLink({
    ...ROOM, role: 'tel',
    onMessage: (m, from) => {
      if (m[0] === 'pc-hello') {
        pcs.set(from, Date.now()); displayCount = activePCs();
        if (!linked) { linked = true; downSince = 0; recal(); }
        statusLinked(); return;
      }
      onMsg(m, 'net');
    },
    onStatus: (s) => { if (!s.brokers) setStatus('wait', 'Sem Internet — a tentar de novo…'); else if (!linked) setStatus('wait', 'À espera do PC — abra a casa no computador'); },
  });
  await link.start();
  const hello = () => link.send(['tel-hello', link.id]);
  hello(); setInterval(hello, 1500);
  setInterval(() => {
    displayCount = activePCs();
    if (linked && !displayCount) { linked = false; for (const p of peers.values()) p.pc.close(); peers.clear(); setStatus('wait', 'PC desligado — à espera…'); }
  }, 1000);
}

// Modo "só telemóvel": continuar a procurar o PC e ligar-se automaticamente quando aparecer
async function findPC() {
  const API = 'https://api.github.com/repos/zilanboss140-del/casa-3d/contents/ligacao.json?ref=hub';
  let url = null, lastApi = 0;
  const tick = async () => {
    try {
      if (!url || Date.now() - lastApi > 30000) {
        lastApi = Date.now();
        const r = await fetch(API + '&n=' + Date.now(), { headers: { Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
        if (r.ok) url = (await r.json()).url;
      }
      if (url && key && await fetch(url + '/api/hub', { cache: 'no-store' }).then((x) => x.ok).catch(() => false)) {
        setAlert('PC encontrado — a ligar…');
        setTimeout(() => location.replace(url + '/comando.html#key=' + encodeURIComponent(key)), 1200);
        return;
      }
    } catch { /* */ }
    setTimeout(tick, 6000);
  };
  tick();
}

// ---------------- Canais directos WebRTC (um por ecrã do PC) ----------------
const peers = new Map();
const openDCs = () => [...peers.values()].filter((p) => p.open).length;
const ICE = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
async function startRTC(target) {
  if (!window.RTCPeerConnection || !target || hash.has('nop2p')) return; // nop2p: teste do caminho pela Internet
  try { peers.get(target)?.pc.close(); } catch { /* */ }
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const dc = pc.createDataChannel('pose', { ordered: false, maxRetransmits: 0 });
  const p = { pc, dc, open: false };
  peers.set(target, p);
  dc.onopen = () => { p.open = true; rtt = null; if (linked) statusLinked(); };
  dc.onclose = () => { p.open = false; if (peers.get(target) === p) peers.delete(target); if (linked) statusLinked(); };
  dc.onmessage = (e) => onMsg(JSON.parse(e.data), 'dc');
  pc.onicecandidate = (e) => { if (e.candidate) sendWS(['rtc', { to: target, c: e.candidate.toJSON() }]); };
  pc.onconnectionstatechange = () => { if (pc.connectionState === 'failed' || pc.connectionState === 'closed') { p.open = false; if (linked) statusLinked(); } };
  await pc.setLocalDescription(await pc.createOffer());
  sendWS(['rtc', { to: target, sdp: pc.localDescription }]);
}
async function onRTC(d) {
  const p = peers.get(d.from); if (!p) return;
  try { if (d.sdp) await p.pc.setRemoteDescription(d.sdp); else if (d.c) await p.pc.addIceCandidate(d.c); } catch (e) { console.warn('rtc', e); }
}

// ---------------- Estado do rastreamento ----------------
const track = { mode: null, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, v: 0, q: 'ok', cal: 0, calYaw: 0, steps: 0, dir: '', flow: 0 };
let tracking = false;
// nova calibração: a rotação de referência vai em todas as amostras → o PC alinha mesmo que cheguem fora de ordem
let calPending = false;
function recal() { track.cal++; calPending = true; }
let lastUI = 0, sentCount = 0, hz = 0, sensorCount = 0, sensorHz = 0;
const r4 = (v) => Math.round(v * 10000) / 10000;
function emit(now) {
  if (calPending) { calPending = false; track.calYaw = track.yaw; }
  sendPose(['t', { m: track.mode, x: r4(track.x), y: r4(track.y), z: r4(track.z), yaw: r4(track.yaw), pitch: r4(track.pitch), v: r4(track.v),
    q: track.q, c: track.cal, cy: r4(track.calYaw), s: ++seq, ts: Math.round(now * 10) / 10, n: track.steps, l: rtt == null ? null : Math.round(rtt),
    // posição da personagem calculada no telemóvel (já com colisões): é a referência — o PC só a espelha
    cp: [r4(view.P.x), r4(view.P.z), r4(view.P.yaw), r4(view.P.pitch), r4(view.P.eye)] }]);
  sentCount++;
  if (now - lastUI > 200) { lastUI = now; ui(); }
}
setInterval(() => {
  hz = sentCount; sentCount = 0; sensorHz = sensorCount; sensorCount = 0;
  // diagnóstico para o PC (registo e painel): permite perceber à distância porque algo não mexe
  if (tracking) sendWS(['stat', { m: track.mode, hz, sensorHz, steps: track.steps, q: track.q, dir: track.dir, flow: Math.round(track.flow * 100) / 100, cam: track.camFps ?? null,
    x: r4(track.x), z: r4(track.z), yaw: Math.round(track.yaw / D2R), dc: openDCs(), rtt: rtt == null ? null : Math.round(rtt), ua: navigator.userAgent.slice(0, 80) }]);
}, 2000);

function setAlert(txt) { const a = $('alert'); a.classList.toggle('hidden', !txt); if (txt) a.textContent = txt; }
function ui() {
  const lat = rtt == null ? '' : ` · <b>${Math.round(rtt)} ms</b>`;
  const dist = Math.hypot(track.x, track.z);
  $('info').innerHTML = track.mode === 'vio'
    ? `passos <b>${track.steps}</b> · <b>${dist.toFixed(1)} m</b>${lat} · ${hz} Hz`
    : `<b>${dist.toFixed(1)} m</b> · ${track.v.toFixed(1)} m/s${lat} · ${hz} Hz`;
}
function flashStep() { const s = $('step'); s.classList.add('on'); setTimeout(() => s.classList.remove('on'), 60); }

// ---------------- Modo XR: WebXR immersive-ar (VIO real do ARCore) ----------------
async function startXR() {
  const session = await navigator.xr.requestSession('immersive-ar', {
    requiredFeatures: ['local'], optionalFeatures: ['dom-overlay'], domOverlay: { root: $('ov') },
  });
  track.mode = 'xr'; $('mode').textContent = '6DoF · ARCore';
  const gl = $('xrgl').getContext('webgl', { xrCompatible: true, alpha: true });
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl) });
  const ref = await session.requestReferenceSpace('local');
  // A pose do ARCore já é estável: filtros leves (cortes altos) → resposta quase imediata, só tira o tremor fino
  const F = { x: new OneEuro(4.5, 2.5), y: new OneEuro(3.0, 1.5), z: new OneEuro(4.5, 2.5), yaw: new OneEuro(4.0, 1.5), pitch: new OneEuro(4.0, 1.5) };
  let base = null, last = null, lostSince = 0, prevT = 0, px = 0, pz = 0;
  tracking = true;
  session.addEventListener('end', () => { setAlert('Sessão AR terminada. Recarregue a página para continuar.'); track.q = 'lost'; emit(performance.now()); });
  const onFrame = (t, frame) => {
    session.requestAnimationFrame(onFrame);
    const layer = session.renderState.baseLayer;
    gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    sensorCount++;
    const pose = frame.getViewerPose(ref);
    if (!pose || pose.emulatedPosition) {
      // só há orientação: NÃO inventar deslocamento
      if (!lostSince) lostSince = t;
      track.q = 'lost';
      setAlert(t - lostSince > 2500 ? 'Rastreamento perdido — aponte a câmara para o ambiente (luz e objectos) e fique parado um momento' : 'A localizar o espaço…');
      emit(t); renderView(performance.now()); return;
    }
    lostSince = 0;
    const p = pose.transform.position, o = pose.transform.orientation;
    const a = yawPitchFromQuat(o.x, o.y, o.z, o.w);
    if (!base) { base = { x: p.x, y: p.y, z: p.z, yaw: a.yaw, pitch: a.pitch }; recal(); }
    // Relocalização (salto brusco da pose): absorver o salto em vez de mover a personagem
    if (last && (Math.hypot(p.x - last.x, p.z - last.z) > 0.35 || Math.abs(wrap(a.yaw - last.yaw)) > 0.6)) {
      base.x += p.x - last.x; base.y += p.y - last.y; base.z += p.z - last.z; base.yaw += wrap(a.yaw - last.yaw);
      setAlert('Rastreamento realinhado'); setTimeout(() => setAlert(null), 1500);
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
    renderView(performance.now());      // durante a sessão AR desenhar a casa aqui
  };
  session.requestAnimationFrame(onFrame);
}
const wrapNear = (a, ref) => ref + wrap(a - ref); // continuidade do ângulo para o filtro

// ---------------- Modo VIO: câmara + giroscópio + acelerómetro (sem WebXR) ----------------
async function startVIO(perms) {
  await perms;
  track.mode = 'vio'; $('mode').textContent = 'Passos + câmara';
  const video = $('cam');
  let stream = null;
  if (!hash.has('nocam')) try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 320 }, height: { ideal: 240 }, frameRate: { ideal: 30 } }, audio: false });
    video.srcObject = stream; video.classList.remove('hidden'); await video.play();
    $('swap').classList.remove('hidden');
  } catch (e) { console.warn('câmara indisponível', e); }      // sem câmara: passos + rotação continuam a funcionar
  try { await navigator.wakeLock?.request('screen'); } catch { /* */ }

  const ori = new OrientationTracker('hand'); ori.setStability(0.1);   // resposta rápida; estável em qualquer inclinação
  const steps = new StepDetector();
  const walker = new StepWalker();
  let rot = { yaw: 0, pitch: 0 }, lastMotion = 0, yawRate = 0, gotOri = false, gotMot = false, lastOriEmit = 0;
  const flowWin = [];  // resultados recentes do fluxo óptico
  let lowSince = 0, lastStepAt = 0;
  const dirs = new DirectionTracker();
  window.__flow = (r) => flowWin.push({ ...r, t: performance.now() });   // testes: injectar resultados da câmara
  tracking = true;

  addEventListener('deviceorientation', (e) => {
    if (e.alpha == null) return; gotOri = true;
    const now = performance.now();
    const o = ori.update(e.alpha, e.beta, e.gamma, now);
    track.yaw = o.yaw; track.pitch = o.pitch;
    if (now - lastMotion > 40 && now - lastOriEmit > 12) { lastOriEmit = now; emit(now); } // sem devicemotion: enviar aqui
  });
  addEventListener('devicemotion', (e) => {
    const now = performance.now(); gotMot = true; sensorCount++;
    const dt = lastMotion ? Math.min(0.1, (now - lastMotion) / 1000) : 0; lastMotion = now;
    const rr = e.rotationRate || {};
    rot.yaw += (rr.gamma || 0) * D2R * dt; rot.pitch += (rr.beta || 0) * D2R * dt;
    yawRate += (Math.abs(rr.gamma || 0) - yawRate) * 0.25;        // média curta: ignora solavancos do passo
    const g = e.accelerationIncludingGravity;
    if (g && g.x != null && steps.update(Math.hypot(g.x, g.y, g.z), now) && yawRate < 110) { // a rodar no lugar ≠ passo
      // todas as estimativas de fluxo desde o passo anterior (entre 0,3 e 0,9 s)
      const since = Math.min(900, Math.max(300, now - lastStepAt)); lastStepAt = now;
      const cls = classifyStep(flowWin.filter((r) => now - r.t < since));
      track.flow = cls.conf;
      // Sentido do passo: inércia (passos ambíguos continuam o sentido actual) + 2 passos para mudar de sentido
      const raw = cls.raw;
      if (!raw && stream && cls.conf < 0.2) { track.q = 'low'; lowSince ||= now; } else { track.q = 'ok'; lowSince = 0; }
      const dir = dirs.decide(raw, now);
      track.dir = dir || ('?' + raw); track.steps++;
      if (dir) walker.step(now, steps.stepLength(), DIR_OFFSET[dir]);
      flashStep(); navigator.vibrate?.(8);
    }
    // andar contínuo: percorre a distância dos passos detectados à cadência actual
    const d = walker.advance(dt);
    if (d > 0) { const a = track.yaw + walker.dirOff; track.x += -Math.sin(a) * d; track.z += -Math.cos(a) * d; }
    track.v += ((dt > 0 ? d / dt : 0) - track.v) * 0.2;
    emit(now);                                   // envio à taxa dos sensores (~60–100 Hz)
  });

  if (stream) {
    // fluxo óptico a ~30 imagens/s, comparando com a imagem de 3 quadros antes
    const portrait = video.videoHeight > video.videoWidth;
    const W = portrait ? 72 : 96, Hh = portrait ? 96 : 72;
    const est = new FlowEstimator(W, Hh, portrait ? 48 : 64);
    const cv = document.createElement('canvas'); cv.width = W; cv.height = Hh;
    const cx = cv.getContext('2d', { willReadFrequently: true });
    const ring = [];
    let lastFrame = 0, lastVT = -1, camFrames = 0;
    setInterval(() => { track.camFps = camFrames; camFrames = 0; }, 1000);
    const loop = () => {
      requestAnimationFrame(loop);
      const now = performance.now();
      if (now - lastFrame < 30) return; lastFrame = now;
      if (video.currentTime === lastVT) return;      // sem imagem nova da câmara
      lastVT = video.currentTime; camFrames++;
      cx.drawImage(video, 0, 0, W, Hh);
      const px = cx.getImageData(0, 0, W, Hh).data, gray = new Uint8Array(W * Hh);
      for (let i = 0; i < gray.length; i++) gray[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
      ring.push({ gray, rot: { ...rot }, t: now }); if (ring.length > 4) ring.shift();
      if (ring.length === 4) {
        const a = ring[0];
        const r = est.estimate(a.gray, gray, { yaw: rot.yaw - a.rot.yaw, pitch: rot.pitch - a.rot.pitch });
        flowWin.push({ ...r, t: now }); while (flowWin.length && now - flowWin[0].t > 1500) flowWin.shift();
        if (r.conf >= 0.15 && track.q === 'ok') lowSince = 0;
      }
    };
    loop();
  }
  setInterval(() => {
    const now = performance.now();
    if (!gotOri || !gotMot) setAlert('Sem dados dos sensores — nas definições do Safari, active "Movimento e orientação" e recarregue');
    else if (lowSince && now - lowSince > 4000) setAlert('Pouca luz ou textura na câmara — a direcção dos passos é assumida em frente');
    else setAlert(null);
  }, 500);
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
  ]).then((r) => { if (r.some((x) => x !== 'granted')) throw new Error('os sensores de movimento não foram autorizados. No iPhone: Definições › Safari › active "Movimento e orientação", feche este separador e leia o QR outra vez.'); });
  const run = xrOK ? startXR().catch((e) => { console.warn('WebXR falhou, a usar passos + câmara', e); return startVIO(perms); }) : startVIO(perms);
  run.then(() => { $('start').classList.add('hidden'); recal(); })
    .catch((e) => { started = false; $('startMsg').textContent = 'Não foi possível iniciar: ' + e.message + ' — toque para tentar de novo'; });
}
let started = false;
// Um toque em qualquer sítio (o navegador exige um gesto para câmara/sensores/AR)
$('start').addEventListener('click', begin);
// Sem necessidade de gesto (Android sem WebXR AR): arranca sozinho
(async () => {
  await new Promise((r) => setTimeout(r, 500));
  const needsGesture = xrOK || (typeof DeviceMotionEvent !== 'undefined' && typeof DeviceMotionEvent.requestPermission === 'function');
  if (!needsGesture) begin();
})();
viewLoop();
connect();
// outro QR/link aberto neste separador (só muda o '#', o navegador não recarrega): recomeçar com a sala nova
addEventListener('hashchange', () => { if (/sala=|key=|sid=/.test(location.hash)) location.reload(); });
if (!window.isSecureContext) $('startMsg').textContent = 'Esta página precisa de HTTPS para aceder aos sensores.';
window.__track = track; window.__emit = emit; window.__rtc = () => ({ open: openDCs(), peers: peers.size, displayCount, rtt });
window.__view = view;
window.__test = (on) => { tracking = on; if (on && !track.mode) track.mode = 'xr'; };
