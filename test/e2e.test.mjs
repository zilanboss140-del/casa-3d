// Teste ponta a ponta do hub: emparelhamento, segurança, latência, rede instável e reconexão.
// node test/e2e.test.mjs   (arranca o hub em portas de teste, sem túnel)
import { spawn } from 'node:child_process';
import https from 'node:https';
import WebSocket from 'ws';

const HP = 18080, SP = 18443;
let fails = 0, n = 0;
const ok = (c, name, extra = '') => { n++; if (!c) fails++; console.log(`${c ? 'OK  ' : 'FALHA'} ${name}${extra ? ' — ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const hub = spawn(process.execPath, ['hub/server.mjs', '--http', HP, '--https', SP, '--no-tunnel', '--no-auto-open'], { stdio: ['ignore', 'pipe', 'pipe'] });
await new Promise((res, rej) => { hub.stdout.on('data', (d) => /Telemóvel|PC \(ecrã\)/.test(d) && res()); hub.on('exit', rej); setTimeout(res, 8000); });
await sleep(300);

const open = (url, opts = {}) => new Promise((res) => {
  const ws = new WebSocket(url, { rejectUnauthorized: false, ...opts });
  const msgs = []; ws.msgs = msgs;
  ws.on('message', (d) => msgs.push(JSON.parse(d.toString())));
  ws.on('open', () => res(ws));
  ws.on('close', (code) => { ws.closeCode = code; res(ws); });
  ws.on('error', () => res(ws));
});
const waitFor = async (ws, pred, ms = 3000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { const m = ws.msgs.find(pred); if (m) return m; await sleep(5); } return null; };
const getJSON = (url, headers = {}) => fetch(url, { headers }).then(async (r) => ({ status: r.status, body: r.status === 200 ? await r.json() : null }));
const httpsGet = (path) => new Promise((res) => https.get({ host: '127.0.0.1', port: SP, path, rejectUnauthorized: false }, (r) => { r.resume(); res(r.statusCode); }).on('error', () => res(0)));

// 1. Ecrã (PC) liga-se e recebe a sessão
const disp = await open(`ws://127.0.0.1:${HP}/ws?role=display`);
const ses = await waitFor(disp, (m) => m[0] === 'session');
ok(ses && /^\d{6}$/.test(ses[1].code), 'PC recebe sessão com código temporário de 6 dígitos', ses?.[1].code);
const { sid } = ses[1];

// 2–3. Segurança: pedidos vindos do túnel não podem ser "ecrã" nem ler o código
const fake = await open(`ws://127.0.0.1:${HP}/ws?role=display`, { headers: { 'cf-ray': 'x', 'cf-connecting-ip': '1.2.3.4' } });
await sleep(100);
ok(fake.closeCode === 4003, 'ligação externa (túnel) recusada como ecrã', String(fake.closeCode));
const leak = await getJSON(`http://127.0.0.1:${HP}/api/session`, { 'cf-ray': 'x' });
ok(leak.status === 403, 'código de emparelhamento não é exposto pela Internet', String(leak.status));
ok((await httpsGet('/hub/.cert/key.pem')) === 404 && (await httpsGet('/src/main.js')) === 404, 'chave privada e código-fonte não são servidos');
ok((await httpsGet('/comando.html')) === 200, 'página do comando servida em HTTPS');

// 4. Código errado é recusado
const bad = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&code=000000`);
await sleep(100);
ok(bad.closeCode === 4001, 'código errado recusado', String(bad.closeCode));

// 5. Emparelhamento com o código do QR
let ctrl = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&code=${ses[1].code}`);
const paired = await waitFor(ctrl, (m) => m[0] === 'paired');
ok(!!paired?.[1].token, 'telemóvel emparelhado e recebe token de sessão');
ok(!!(await waitFor(disp, (m) => m[0] === 'peer' && m[1] === true)), 'PC é avisado: telemóvel ligado');
const reuse = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&code=${ses[1].code}`);
await sleep(100);
ok(reuse.closeCode === 4001, 'código é de uso único (não pode ser reutilizado)');
await sleep(150); // o comando legítimo continua ligado?
ok(ctrl.readyState === 1, 'comando legítimo mantém-se ligado');

// 6. Fluxo contínuo a 60 Hz: ordem e latência
const lat = [];
disp.on('message', (d) => { const m = JSON.parse(d.toString()); if (m[0] === 't' && m[1].ts) lat.push(Number(process.hrtime.bigint() - BigInt(m[1].ts)) / 1e6); });
let seq = 0;
const sample = (extra = {}) => JSON.stringify(['t', { m: 'xr', x: seq * 0.01, y: 0, z: -seq * 0.02, yaw: 0, pitch: 0, v: 1.2, q: 'ok', c: 1, s: ++seq, ts: String(process.hrtime.bigint()), ...extra }]);
for (let i = 0; i < 300; i++) { ctrl.send(sample()); await sleep(16); }
await sleep(200);
const got = disp.msgs.filter((m) => m[0] === 't');
const inOrder = got.every((m, i) => i === 0 || m[1].s > got[i - 1][1].s);
lat.sort((a, b) => a - b);
ok(got.length === 300 && inOrder, '300 amostras recebidas pela ordem', `${got.length}`);
ok(lat[Math.floor(lat.length * 0.95)] < 15, 'latência do hub (p95) < 15 ms', `mediana ${lat[lat.length >> 1].toFixed(2)} ms, p95 ${lat[Math.floor(lat.length * 0.95)].toFixed(2)} ms`);

// 7. Rede instável: atrasos aleatórios e rajadas (Wi-Fi fraco)
disp.msgs.length = 0;
const start = seq;
for (let i = 0; i < 200; i++) { if (Math.random() < 0.15) await sleep(80 + Math.random() * 150); ctrl.send(sample()); if (Math.random() < 0.5) await sleep(Math.random() * 20); }
await sleep(400);
const got2 = disp.msgs.filter((m) => m[0] === 't');
ok(got2.length === 200 && got2.every((m, i) => i === 0 || m[1].s > got2[i - 1][1].s) && got2.at(-1)[1].s === start + 200, 'rede instável: nada perdido nem fora de ordem; a última pose chega');

// 8. Ida e volta PC ⇄ telemóvel (ping/pong) e mensagens do PC para o telemóvel
disp.on('message', (d) => { const m = JSON.parse(d.toString()); if (m[0] === 'ping') disp.send(JSON.stringify(['pong', m[1]])); });
ctrl.send(JSON.stringify(['ping', 123]));
ok(!!(await waitFor(ctrl, (m) => m[0] === 'pong' && m[1] === 123)), 'ping/pong telemóvel → PC → telemóvel (medição de latência)');
disp.send(JSON.stringify(['room', 'Sala de estar']));
ok(!!(await waitFor(ctrl, (m) => m[0] === 'room')), 'PC envia a divisão actual para o telemóvel');

// 8b. DOIS ecrãs abertos no PC (a causa do "não mexe"): o telemóvel é avisado e ambos recebem a pose
const dispB = await open(`ws://127.0.0.1:${HP}/ws?role=display`);
ok(!!(await waitFor(ctrl, (m) => m[0] === 'displays' && m[1] === 2)), 'telemóvel é avisado de que há 2 ecrãs no PC');
disp.msgs.length = 0;
ctrl.send(sample());
const gA = await waitFor(disp, (m) => m[0] === 't'), gB = await waitFor(dispB, (m) => m[0] === 't');
ok(!!gA && !!gB, 'os dois ecrãs recebem a pose');
dispB.close();
ok(!!(await waitFor(ctrl, (m, i) => m[0] === 'displays' && m[1] === 1 && i > ctrl.msgs.findIndex((x) => x[0] === 'displays' && x[1] === 2))), 'ao fechar um ecrã o telemóvel é avisado');
// 8c. diagnóstico do telemóvel fica registado e chega ao PC
ctrl.send(JSON.stringify(['stat', { m: 'vio', hz: 60, sensorHz: 60, steps: 12, q: 'ok', dir: 'fwd', flow: 0.8, x: 1, z: -5, yaw: 10, dc: 1, rtt: 9, ua: 'teste' }]));
ok(!!(await waitFor(disp, (m) => m[0] === 'stat' && m[1].steps === 12)), 'estado do telemóvel (passos, sensores) chega ao PC');

// 9. Desligar e voltar a ligar (perda de rede) com o token
const token = paired[1].token;
ctrl.terminate();
ok(!!(await waitFor(disp, (m) => m[0] === 'peer' && m[1] === false)), 'queda do telemóvel detectada no PC');
const t0 = Date.now();
ctrl = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&token=${token}`);
ok(!!(await waitFor(ctrl, (m) => m[0] === 'paired')), 'reconexão automática com o token (sem novo QR)', `${Date.now() - t0} ms`);
ok(!!(await waitFor(disp, (m, i) => m[0] === 'peer' && m[1] === true && disp.msgs.lastIndexOf(m) > disp.msgs.findIndex((x) => x[0] === 'peer' && x[1] === false))), 'PC volta a receber o telemóvel');

// 10. Ecrã do PC recarregado → volta a ligar e recebe o estado
const disp2 = await open(`ws://127.0.0.1:${HP}/ws?role=display`);
ok(!!(await waitFor(disp2, (m) => m[0] === 'peer' && m[1] === true)), 'PC recarregado recupera a ligação ao telemóvel');

// 11. Sessão antiga (hub reiniciado) → telemóvel recebe aviso claro
const old = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=OUTRA&token=${token}`);
await sleep(100);
ok(old.closeCode === 4004, 'sessão expirada é identificada (pedir novo QR)');

// 12. Força bruta ao código → bloqueio temporário
for (let i = 0; i < 5; i++) await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&code=11111${i}`);
const locked = await open(`wss://127.0.0.1:${SP}/ws?role=controller&sid=${sid}&code=999999`);
await sleep(100);
ok(locked.closeCode === 4029, 'tentativas repetidas bloqueadas durante 60 s');

console.log(`\n${n - fails}/${n} testes passaram`);
hub.kill();
process.exit(fails ? 1 : 0);
