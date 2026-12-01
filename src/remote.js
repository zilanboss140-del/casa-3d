// Ligação do PC (ecrã) ao hub local: recebe a pose do telemóvel e expõe-a ao controlo da personagem.
// Transporte: WebSocket via hub + canal directo WebRTC (P2P pelo Wi-Fi) quando a rede o permite.
import QRCode from 'qrcode';
import { wrap } from './motion.js';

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

function sendWS(msg) { if (remote.ws && remote.ws.readyState === 1) remote.ws.send(JSON.stringify(msg)); }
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
  ui.onHub(remote.hub);
  if (remote.hub) connectDisplay(ui);
}

export async function drawQR(canvas, url) {
  await QRCode.toCanvas(canvas, url, { width: 300, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#111214', light: '#ffffff' } });
}
export async function newCode() { await fetch('api/session?new=1', { cache: 'no-store' }); }
