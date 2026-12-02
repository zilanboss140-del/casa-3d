// Mede a ligação aos servidores MQTT públicos (ida e volta, perdas) — node test/brokers.mjs
import mqtt from 'mqtt';
import crypto from 'node:crypto';

export const BROKERS = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt', 'wss://test.mosquitto.org:8081/mqtt'];

async function probe(url, n = 40) {
  const topic = 'casa3d/teste/' + crypto.randomBytes(8).toString('hex');
  const t0 = Date.now();
  const opts = { connectTimeout: 8000, reconnectPeriod: 0, clean: true };
  const a = mqtt.connect(url, opts), b = mqtt.connect(url, opts);
  try {
    await Promise.all([a, b].map((c) => new Promise((res, rej) => { c.once('connect', res); c.once('error', rej); setTimeout(() => rej(new Error('timeout')), 9000); })));
    const conn = Date.now() - t0;
    await new Promise((res) => b.subscribe(topic, { qos: 0 }, res));
    const rtts = []; const sent = new Map();
    b.on('message', (t, p) => { const i = Number(p.toString()); if (sent.has(i)) rtts.push(Date.now() - sent.get(i)); });
    for (let i = 0; i < n; i++) { sent.set(i, Date.now()); a.publish(topic, String(i), { qos: 0 }); await new Promise((r) => setTimeout(r, 33)); }
    await new Promise((r) => setTimeout(r, 1500));
    rtts.sort((x, y) => x - y);
    return { url, ok: true, conn, recebidas: `${rtts.length}/${n}`, mediana: rtts[rtts.length >> 1], p95: rtts[Math.floor(rtts.length * 0.95)] };
  } catch (e) { return { url, ok: false, erro: e.message }; }
  finally { a.end(true); b.end(true); }
}
if (process.argv[1].endsWith('brokers.mjs')) {
  for (const u of BROKERS) console.log(await probe(u));
  process.exit(0);
}
