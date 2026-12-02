// Ligação ONLINE entre o PC e o telemóvel, sem programa local: mensagens cifradas (AES-256-GCM) através de
// servidores MQTT públicos (dois em paralelo — se um falhar, o outro continua). A sala e a chave existem só no QR
// (parte "#" do endereço, que nunca é enviada a nenhum servidor); quem não tiver o QR não consegue ler nem enviar.
// É também o canal de sinalização para a ligação directa WebRTC (P2P) pelo Wi-Fi, que transporta a pose quando abre.
import * as mqttNs from 'mqtt';

const mqttConnect = mqttNs.connect || mqttNs.default?.connect;
export const BROKERS = ['wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];

const b64u = {
  enc: (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''),
  dec: (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0)),
};
export function newRoom() {
  const r = crypto.getRandomValues(new Uint8Array(16)), k = crypto.getRandomValues(new Uint8Array(32));
  return { sala: b64u.enc(r), chave: b64u.enc(k) };
}
export const validRoom = (s) => !!(s && /^[A-Za-z0-9_-]{16,}$/.test(s.sala || '') && /^[A-Za-z0-9_-]{40,}$/.test(s.chave || ''));

export class OnlineLink {
  // role: 'pc' | 'tel'
  constructor({ sala, chave, role, onMessage, onStatus, brokers = BROKERS }) {
    Object.assign(this, { sala, chave, role, onMessage, onStatus, brokers });
    this.peerRole = role === 'pc' ? 'tel' : 'pc';
    this.id = role + '-' + b64u.enc(crypto.getRandomValues(new Uint8Array(6)));
    this.clients = []; this.seen = new Map(); this.n = 0; this.lastPoseNet = 0;
  }
  topic(r) { return `casa3d/v1/${this.sala}/${r}`; }
  async start() {
    this.key = await crypto.subtle.importKey('raw', b64u.dec(this.chave), 'AES-GCM', false, ['encrypt', 'decrypt']);
    for (const url of this.brokers) {
      const c = mqttConnect(url, { clientId: this.id + '-' + this.clients.length, keepalive: 20, reconnectPeriod: 2500, connectTimeout: 9000, clean: true });
      c.url = url; c.ok = false;
      c.on('connect', () => { c.ok = true; c.subscribe(this.topic(this.peerRole), { qos: 0 }); this.status(); });
      c.on('close', () => { if (c.ok) { c.ok = false; this.status(); } });
      c.on('error', () => {});
      c.on('message', (t, payload) => this.receive(payload));
      this.clients.push(c);
    }
  }
  connected() { return this.clients.filter((c) => c.ok).length; }
  status() { this.onStatus?.({ brokers: this.connected(), total: this.clients.length }); }
  async receive(payload) {
    try {
      const u8 = payload instanceof Uint8Array ? payload : new Uint8Array(payload);
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12) }, this.key, u8.slice(12));
      const env = JSON.parse(new TextDecoder().decode(plain));
      if (this.seen.has(env.i)) return;            // a mesma mensagem chega pelos dois servidores
      this.seen.set(env.i, Date.now());
      if (this.seen.size > 600) { const old = Date.now() - 20000; for (const [k, t] of this.seen) if (t < old) this.seen.delete(k); }
      this.onMessage?.(env.m, env.f);
    } catch { /* mensagem de outra sala/chave ou corrompida: ignorar */ }
  }
  // Mensagens de controlo vão por todos os servidores; poses só pelo primeiro ligado e no máximo 20×/s.
  async send(msg, { pose = false } = {}) {
    const live = this.clients.filter((c) => c.ok);
    if (!live.length) return false;
    if (pose) {
      const now = performance.now();
      if (now - this.lastPoseNet < 50) return false;
      this.lastPoseNet = now;
    }
    const env = { i: this.id + ':' + (++this.n), f: this.id, m: msg };
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, this.key, new TextEncoder().encode(JSON.stringify(env))));
    const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
    for (const c of pose ? live.slice(0, 1) : live) c.publish(this.topic(this.role), out, { qos: 0 });
    return true;
  }
  close() { for (const c of this.clients) { try { c.end(true); } catch { /* */ } } }
}
