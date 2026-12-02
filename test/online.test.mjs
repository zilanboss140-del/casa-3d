// Teste da ligação ONLINE real (servidores MQTT públicos): node test/online.test.mjs
import { OnlineLink, newRoom, validRoom } from '../src/online.js';

let fails = 0, n = 0;
const ok = (c, name, extra = '') => { n++; if (!c) fails++; console.log(`${c ? 'OK  ' : 'FALHA'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const waitFor = async (arr, pred, ms = 15000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const x = arr.find(pred); if (x) return x; await sleep(20); } return null; };

const room = newRoom();
ok(validRoom(room), 'sala e chave geradas (128 + 256 bits)', `${room.sala.length}+${room.chave.length} caracteres`);

const inPC = [], inTel = [], inSpy = [];
const st = { pc: 0, tel: 0 };
const pc = new OnlineLink({ ...room, role: 'pc', onMessage: (m, f) => inPC.push({ m, f, t: Date.now() }), onStatus: (s) => (st.pc = s.brokers) });
const tel = new OnlineLink({ ...room, role: 'tel', onMessage: (m, f) => inTel.push({ m, f, t: Date.now() }), onStatus: (s) => (st.tel = s.brokers) });
// alguém na mesma sala mas SEM a chave certa (ex.: adivinhou o tópico)
const spy = new OnlineLink({ sala: room.sala, chave: newRoom().chave, role: 'pc', onMessage: (m) => inSpy.push(m) });
const t0 = Date.now();
await Promise.all([pc.start(), tel.start(), spy.start()]);
for (let i = 0; i < 100 && (st.pc < 1 || st.tel < 1); i++) await sleep(100);
ok(st.pc >= 1 && st.tel >= 1, 'PC e telemóvel ligados aos servidores públicos', `${Date.now() - t0} ms · PC ${st.pc}/2 · telemóvel ${st.tel}/2`);
await sleep(2500); // dar tempo ao 2.º servidor

// presença nos dois sentidos
await pc.send(['pc-hello', pc.id]); await tel.send(['tel-hello', tel.id]);
ok(!!(await waitFor(inTel, (x) => x.m[0] === 'pc-hello')), 'telemóvel vê o PC (presença)');
ok(!!(await waitFor(inPC, (x) => x.m[0] === 'tel-hello')), 'PC vê o telemóvel (presença)');

// controlo pelos dois servidores → entregue UMA vez
inPC.length = 0;
await tel.send(['rtc', { to: 'x', sdp: 'teste' }]);
await sleep(2500);
ok(inPC.filter((x) => x.m[0] === 'rtc').length === 1, 'mensagem enviada por 2 servidores chega só 1 vez', `${inPC.filter((x) => x.m[0] === 'rtc').length}`);

// fluxo de poses (até 20/s pela Internet) e latência
inPC.length = 0;
const sent = new Map();
for (let i = 1; i <= 60; i++) { const ts = Date.now(); if (await tel.send(['t', { s: i, ts }], { pose: true })) sent.set(i, ts); await sleep(50); }
await sleep(2000);
const got = inPC.filter((x) => x.m[0] === 't');
const lat = got.map((x) => x.t - x.m[1].ts).sort((a, b) => a - b);
ok(got.length >= sent.size * 0.95, 'poses pela Internet entregues', `${got.length}/${sent.size}`);
ok(lat.length && lat[lat.length >> 1] < 600, 'atraso pela Internet (recurso quando não há Wi-Fi directo)', lat.length ? `mediana ${lat[lat.length >> 1]} ms · p95 ${lat[Math.floor(lat.length * 0.95)]} ms` : '');

// segurança: quem não tem a chave não lê nada
ok(inSpy.length === 0, 'sem a chave do QR não se consegue ler nenhuma mensagem', `${inSpy.length} mensagens lidas`);
// e não consegue injectar: mensagem cifrada com outra chave é ignorada
inPC.length = 0;
const evil = new OnlineLink({ sala: room.sala, chave: newRoom().chave, role: 'tel' });
await evil.start(); await sleep(2500);
await evil.send(['t', { s: 999999, x: 50, z: 50 }]);
await sleep(2500);
ok(!inPC.some((x) => x.m[1]?.s === 999999), 'mensagem falsa (sem a chave) é rejeitada pelo PC');

console.log(`\n${n - fails}/${n} testes passaram`);
for (const l of [pc, tel, spy, evil]) l.close();
setTimeout(() => process.exit(fails ? 1 : 0), 300);
