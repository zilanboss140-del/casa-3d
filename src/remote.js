// Ligação do PC (ecrã) ao hub local: recebe a pose do telemóvel e expõe-a ao controlo da personagem.
import QRCode from 'qrcode';

export const remote = {
  hub: false, linked: false, enabled: true, info: null, ws: null,
  target: null,            // última amostra {yaw, pitch, y, v, q, m}
  cal: null, needAlign: true, baseYaw: 0,
  last: null,              // última posição do telemóvel (referencial calibrado)
  pending: [0, 0],         // deslocamento detectado ainda por aplicar (referencial do telemóvel)
  lastMsgT: 0, seq: 0, hz: 0, count: 0, rtt: null,
};

export function sendToPhone(msg) { if (remote.ws && remote.ws.readyState === 1 && remote.linked) remote.ws.send(JSON.stringify(msg)); }

function onSample(s) {
  remote.lastMsgT = performance.now(); remote.count++;
  if (s.l != null) remote.rtt = s.l;
  if (s.c !== remote.cal) {               // nova calibração no telemóvel → realinhar sem saltos
    remote.cal = s.c; remote.needAlign = true; remote.last = { x: s.x, z: s.z }; remote.pending = [0, 0];
  } else if (s.s <= remote.seq) return;   // amostra atrasada/duplicada
  remote.seq = s.s;
  if (remote.last && s.q !== 'lost') {
    remote.pending[0] += s.x - remote.last.x;
    remote.pending[1] += s.z - remote.last.z;
  }
  remote.last = { x: s.x, z: s.z };
  remote.target = { yaw: s.yaw, pitch: s.pitch, y: s.y, v: s.v, q: s.q, m: s.m, x: s.x, z: s.z };
}
setInterval(() => { remote.hz = remote.count; remote.count = 0; }, 1000);

function connectDisplay(ui) {
  const ws = new WebSocket(`ws://${location.host}/ws?role=display`);
  remote.ws = ws;
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m[0] === 't') onSample(m[1]);
    else if (m[0] === 'ping') ws.send(JSON.stringify(['pong', m[1]]));
    else if (m[0] === 'session') { remote.info = m[1]; ui.onSession(m[1]); }
    else if (m[0] === 'peer') {
      remote.linked = m[1];
      if (!m[1]) { remote.target = null; remote.pending = [0, 0]; }
      remote.needAlign = true; remote.cal = null; remote.seq = 0;
      ui.onPeer(m[1]);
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
