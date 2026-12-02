// Ligação do PC (ecrã) ao hub local: recebe a pose do telemóvel e expõe-a ao controlo da personagem.
// Transporte: WebSocket via hub + canal directo WebRTC (P2P pelo Wi-Fi) quando a rede o permite.
import QRCode from 'qrcode';
import { wrap } from './motion.js';
import { OnlineLink, newRoom, validRoom } from './online.js';

export const remote = {
  hub: false, linked: false, enabled: true, info: null, ws: null,
  target: null,            // última amostra {yaw, pitch, y, v, q, m, x, z}
  cal: null, needAlign: true, baseYaw: 0,
  last: null,              // última posição do telemóvel (referencial calibrado)
  pending: [0, 0],         // deslocamento detectado ainda por aplicar (referencial do telemóvel)
  lastMsgT: 0, seq: 0, hz: 0, count: 0, rtt: null,
  yawRate: 0, pitchRate: 0, prevTs: null, arrivedAt: 0, path: 'net', direct: false,
};
const myId = Math.random().toString(36).slice(2, 10);

function sendWS(msg) {
  if (remote.online) { link?.send(msg, { pose: msg[0] === 'pose' }); return; }
  if (remote.ws && remote.ws.readyState === 1) remote.ws.send(JSON.stringify(msg));
}
export function sendToPhone(msg) {
  if (!remote.linked) return;
  if (dcOpen) { try { dc.send(JSON.stringify(msg)); return; } catch { /* recurso */ } }
  sendWS(msg);
}

function onSample(s, via) {
  const now = performance.now();
  remote.lastMsgT = now; remote.count++;
  if (s.l != null) remote.rtt = s.l;
  if (s.c !== remote.cal) {               // nova calibração no telemóvel → realinhar sem saltos
    remote.cal = s.c; remote.needAlign = true; remote.alignYaw = s.cy ?? s.yaw; remote.last = { x: s.x, z: s.z }; remote.pending = [0, 0]; remote.prevTs = null;
  } else if (s.s <= remote.seq) return;   // amostra atrasada/duplicada (canal directo não garante ordem)
  remote.seq = s.s;
  if (via === 'dc') remote.lastDC = now;
  remote.direct = now - (remote.lastDC || 0) < 1500;
  remote.path = remote.direct ? 'p2p' : 'net';
  // velocidade angular (para prever a rotação e compensar a latência)
  if (remote.prevTs != null && s.ts > remote.prevTs && remote.target) {
    const dt = (s.ts - remote.prevTs) / 1000;
    if (dt > 0.002 && dt < 0.2) {
      remote.yawRate += (wrap(s.yaw - remote.target.yaw) / dt - remote.yawRate) * 0.5;
      remote.pitchRate += ((s.pitch - remote.target.pitch) / dt - remote.pitchRate) * 0.5;
    }
  }
  remote.prevTs = s.ts ?? null;
  if (remote.last && s.q !== 'lost') {
    remote.pending[0] += s.x - remote.last.x;
    remote.pending[1] += s.z - remote.last.z;
  }
  remote.last = { x: s.x, z: s.z };
  remote.arrivedAt = now;
  remote.target = { yaw: s.yaw, pitch: s.pitch, y: s.y, v: s.v, q: s.q, m: s.m, x: s.x, z: s.z };
  remote.cp = Array.isArray(s.cp) ? s.cp : null;     // pose da personagem calculada no telemóvel (referência)
}
setInterval(() => { remote.hz = remote.count; remote.count = 0; }, 1000);

function handle(m, via) {
  if (m[0] === 't') onSample(m[1], via);
  else if (m[0] === 'stat') remote.stat = { ...m[1], at: performance.now() };
  else if (m[0] === 'ping') { const r = ['pong', m[1]]; if (via === 'dc' && dcOpen) dc.send(JSON.stringify(r)); else sendWS(r); }
}

// ---------------- Canal directo WebRTC (o telemóvel oferece, o PC responde) ----------------
let pc = null, dc = null, dcOpen = false;
function lanIP() { return remote.info?.lan?.[0]?.ip || null; }
async function onRTC(d) {
  if (d.to !== myId) return;
  if (d.sdp && d.sdp.type === 'offer') {
    try { pc?.close(); } catch { /* */ }
    dcOpen = false; remote.direct = false;
    pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] });
    pc.ondatachannel = (e) => {
      dc = e.channel;
      dc.onopen = () => { dcOpen = true; };
      dc.onclose = () => { dcOpen = false; remote.direct = false; };
      dc.onmessage = (ev) => handle(JSON.parse(ev.data), 'dc');
    };
    pc.onicecandidate = (e) => {
      if (!e.candidate) return;
      const c = e.candidate.toJSON();
      sendWS(['rtc', { from: myId, c }]);
      // o navegador esconde o IP local (nome .local); o hub conhece-o → enviar também o candidato com o IP real
      const ip = lanIP();
      if (ip && / typ host/.test(c.candidate) && /\.local /.test(c.candidate)) {
        sendWS(['rtc', { from: myId, c: { ...c, candidate: c.candidate.replace(/\S+\.local /, ip + ' ') } }]);
      }
    };
    await pc.setRemoteDescription(d.sdp);
    await pc.setLocalDescription(await pc.createAnswer());
    sendWS(['rtc', { from: myId, sdp: pc.localDescription }]);
  } else if (d.c && pc) {
    try { await pc.addIceCandidate(d.c); } catch { /* candidato de outra sessão */ }
  }
}
function helloRTC() { if (window.RTCPeerConnection) sendWS(['rtc-hello', myId]); }

function connectDisplay(ui) {
  const ws = new WebSocket(`ws://${location.host}/ws?role=display`);
  remote.ws = ws;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m[0] === 't' || m[0] === 'ping' || m[0] === 'stat') handle(m, 'ws');
    else if (m[0] === 'rtc') onRTC(m[1]);
    else if (m[0] === 'session') { remote.info = m[1]; ui.onSession(m[1]); }
    else if (m[0] === 'peer') {
      const was = remote.linked;
      remote.linked = m[1];
      if (!m[1]) { remote.target = null; remote.pending = [0, 0]; dcOpen = false; remote.direct = false; try { pc?.close(); } catch { /* */ } }
      else helloRTC();                       // pedir ao telemóvel o canal directo
      remote.needAlign = true; remote.cal = null; remote.seq = 0;
      if (was !== m[1]) ui.onPeer(m[1]);
    }
  };
  ws.onclose = () => { if (remote.linked) ui.onPeer(false); remote.linked = false; setTimeout(() => connectDisplay(ui), 1000); };
}

export async function initRemote(ui) {
  try {
    const r = await fetch('api/hub', { cache: 'no-store' });
    const j = r.ok ? await r.json() : null;
    remote.hub = !!(j && j.hub);
  } catch { remote.hub = false; }
  if (remote.hub) { ui.onHub(true); connectDisplay(ui); }
  else startOnlinePC(ui);                   // sem programa local: versão online
}

export async function drawQR(canvas, url) {
  await QRCode.toCanvas(canvas, url, { width: 300, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#111214', light: '#ffffff' } });
}
export async function newCode() {
  if (remote.online) { const r = newRoom(); saveRoom(r); startLink(r); return; }
  await fetch('api/session?new=1', { cache: 'no-store' });
}

// ---------------- Versão ONLINE (sem programa no PC) ----------------
// A sala e a chave ficam guardadas neste navegador (o QR fica igual sempre) ou vêm do endereço (#sala=…&chave=…).
const PAGES = 'https://zilanboss140-del.github.io/casa-3d/';
let link = null, uiRef = null, phoneId = null, phoneSeen = 0, lastHello = 0, helloTimer = 0;
function loadRoom() {
  const h = new URLSearchParams(location.hash.slice(1));
  const fromUrl = { sala: h.get('sala'), chave: h.get('chave') };
  if (validRoom(fromUrl)) { saveRoom(fromUrl); history.replaceState(null, '', location.pathname + location.search); return fromUrl; }
  try { const s = JSON.parse(localStorage.getItem('casa3d-sala') || 'null'); if (validRoom(s)) return s; } catch { /* */ }
  const r = newRoom(); saveRoom(r); return r;
}
function saveRoom(r) { try { localStorage.setItem('casa3d-sala', JSON.stringify(r)); } catch { /* */ } }
export function phoneUrl(r) {
  const base = location.hostname.endsWith('github.io') ? new URL('comando.html', location.href).href : PAGES + 'comando.html';
  return `${base}#sala=${r.sala}&chave=${r.chave}`;
}
export function pcUrl(r) { return `${PAGES}#sala=${r.sala}&chave=${r.chave}`; }
function startLink(room) {
  try { link?.close(); } catch { /* */ }
  dropPhone();
  remote.room = room;
  remote.info = { online: true, permanentUrl: phoneUrl(room), pcUrl: pcUrl(room), brokers: 0 };
  uiRef?.onSession(remote.info);
  link = new OnlineLink({
    ...room, role: 'pc',
    onMessage: (m, from) => onOnline(m, from),
    onStatus: (s) => { remote.info.brokers = s.brokers; uiRef?.onSession(remote.info); },
  });
  link.start().then(() => link.send(['pc-hello', link.id]));
}
function dropPhone() {
  const was = remote.linked;
  remote.linked = false; remote.target = null; remote.pending = [0, 0]; phoneId = null;
  dcOpen = false; remote.direct = false; try { pc?.close(); } catch { /* */ }
  if (was) uiRef?.onPeer(false);
}
function onOnline(m, from) {
  if (m[0] === 'tel-hello' || m[0] === 't' || m[0] === 'stat' || m[0] === 'ping') {
    phoneSeen = Date.now();
    if (!remote.linked || phoneId !== from) {
      const fresh = !remote.linked;
      phoneId = from; remote.linked = true;
      remote.needAlign = true; remote.cal = null; remote.seq = 0;
      if (fresh) uiRef?.onPeer(true);
      lastHello = Date.now(); helloRTC();            // pedir o canal directo pelo Wi-Fi
    }
  }
  if (m[0] === 'tel-hello') return;
  if (m[0] === 'rtc') onRTC(m[1]);
  else handle(m, 'net');
}
async function startOnlinePC(ui) {
  uiRef = ui; remote.online = true;
  ui.onHub(true);
  startLink(loadRoom());
  // link do PC colado num separador já aberto: o navegador não recarrega (só muda o '#') → aplicar a sala nova
  addEventListener('hashchange', () => {
    if (!/sala=/.test(location.hash)) return;
    const r = loadRoom();
    if (r.sala !== remote.room?.sala || r.chave !== remote.room?.chave) startLink(r);
  });
  clearInterval(helloTimer);
  helloTimer = setInterval(() => {
    link?.send(['pc-hello', link.id]);
    if (remote.linked && Date.now() - phoneSeen > 5000) dropPhone();          // telemóvel saiu
    else if (remote.linked && !dcOpen && Date.now() - lastHello > 10000) { lastHello = Date.now(); helloRTC(); } // tentar P2P de novo
  }, 1500);
}