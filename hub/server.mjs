// Hub local do Comando por Smartphone — liga o telemóvel (comando) ao PC (ecrã) pela rede Wi-Fi.
//  • PC:        http://localhost:8090            (localhost = contexto seguro, sem avisos)
//  • Telemóvel: https://<IP-da-rede>:8443/comando.html  (HTTPS é obrigatório para ler os sensores)
//  • WebSocket: /ws  — ecrã (role=display, só a partir do próprio PC) e comando (role=controller, com código/token)
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { exec, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import selfsigned from 'selfsigned';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const HTTP_PORT = Number(arg('http', 8090));
const HTTPS_PORT = Number(arg('https', 8443));
// Chave permanente do QR fixo (guardada só neste PC, fora do repositório)
fs.mkdirSync(path.join(HERE, '.cert'), { recursive: true });
const KEY_F = path.join(HERE, '.cert', 'pair.key');
if (!fs.existsSync(KEY_F)) fs.writeFileSync(KEY_F, crypto.randomBytes(18).toString('base64url'));
const PAIR_KEY = fs.readFileSync(KEY_F, 'utf8').trim();
const PAGES = 'https://zilanboss140-del.github.io/casa-3d/ligar.html';
const REPO = 'zilanboss140-del/casa-3d';
const CODE_TTL = 10 * 60 * 1000;

// ---------- IP da rede local ----------
function lanIPs() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' || a.internal || a.address.startsWith('169.254')) continue;
      if (/vethernet|virtualbox|vmware|hyper-v|wsl|docker/i.test(name)) continue;
      out.push({ name, ip: a.address });
    }
  }
  out.sort((a, b) => (/wi-?fi|wlan/i.test(b.name) ? 1 : 0) - (/wi-?fi|wlan/i.test(a.name) ? 1 : 0));
  return out;
}

// ---------- Certificado autoassinado (gerado localmente, renovado se o IP mudar) ----------
async function getCert(ips) {
  const dir = path.join(HERE, '.cert');
  fs.mkdirSync(dir, { recursive: true });
  const metaF = path.join(dir, 'meta.json'), keyF = path.join(dir, 'key.pem'), certF = path.join(dir, 'cert.pem');
  const want = ['127.0.0.1', ...ips].sort().join(',');
  try {
    const meta = JSON.parse(fs.readFileSync(metaF, 'utf8'));
    if (meta.ips === want && new Date(meta.until) > new Date(Date.now() + 86400e3)) {
      return { key: fs.readFileSync(keyF), cert: fs.readFileSync(certF) };
    }
  } catch { /* gerar novo */ }
  const until = new Date(); until.setFullYear(until.getFullYear() + 1);
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'Casa 3D - Comando local' }], {
    keySize: 2048, algorithm: 'sha256', notAfterDate: until,
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, ...['127.0.0.1', ...ips].map((ip) => ({ type: 7, ip }))] },
    ],
  });
  fs.writeFileSync(keyF, pems.private); fs.writeFileSync(certF, pems.cert);
  fs.writeFileSync(metaF, JSON.stringify({ ips: want, until }));
  return { key: pems.private, cert: pems.cert };
}

// ---------- Sessão de emparelhamento ----------
const session = {
  id: crypto.randomBytes(6).toString('base64url'),
  code: null, codeExp: 0,
  tokens: new Set(),
};
function newCode() {
  session.code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  session.codeExp = Date.now() + CODE_TTL;
  broadcastDisplays(['session', sessionInfo()]);
}
let LAN = [];
let tunnelUrl = null;
function sessionInfo() {
  const ip = LAN[0]?.ip;
  const hash = `#sid=${session.id}&code=${session.code}`;
  return {
    sid: session.id, code: session.code, exp: session.codeExp,
    url: tunnelUrl ? `https://${tunnelUrl}/comando.html${hash}` : ip ? `https://${ip}:${HTTPS_PORT}/comando.html${hash}` : null,
    lanUrl: ip ? `https://${ip}:${HTTPS_PORT}/comando.html${hash}` : null,
    tunnel: !!tunnelUrl,
    permanentUrl: `${PAGES}#k=${PAIR_KEY}`,
    lan: LAN, httpsPort: HTTPS_PORT, controller: !!controller,
  };
}
const failures = new Map(); // ip -> {n, until}

// ---------- Ficheiros estáticos (lista branca) ----------
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.json': 'application/json', '.txt': 'text/plain' };
function handle(req, res, secure) {
  const url = new URL(req.url, 'http://x');
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  if (url.pathname === '/api/hub') { res.setHeader('Access-Control-Allow-Origin', '*'); return send(200, JSON.stringify({ hub: true, secure })); }
  if (url.pathname === '/api/session') {
    if (!isLocal(req)) return send(403, '{}');
    if (url.searchParams.has('new') || Date.now() > session.codeExp) newCode();
    return send(200, JSON.stringify(sessionInfo()));
  }
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const f = path.resolve(ROOT, '.' + p);
  const rel = path.relative(ROOT, f);
  if (rel.startsWith('..') || /(^|[\\/])(\.|node_modules|hub|src|test)/.test(rel) || !TYPES[path.extname(f)]) return send(404, 'Não encontrado', 'text/plain');
  fs.readFile(f, (err, data) => {
    if (err) return send(404, 'Não encontrado', 'text/plain');
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)], 'Cache-Control': 'no-cache' });
    res.end(data);
  });
}
// Pedidos que chegam pelo túnel também vêm de 127.0.0.1 (cloudflared) — distinguem-se pelos cabeçalhos CF.
const viaTunnel = (req) => !!(req.headers['cf-connecting-ip'] || req.headers['cf-ray'] || req.headers['cdn-loop']);
const isLocal = (req) => !viaTunnel(req) && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);

// ---------- WebSocket: relé ecrã ⇄ comando ----------
const displays = new Set();
let controller = null;
function sendTo(ws, msg) { if (ws && ws.readyState === 1) ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg)); }
function broadcastDisplays(msg) { const s = typeof msg === 'string' ? msg : JSON.stringify(msg); for (const d of displays) sendTo(d, s); }

function onConnection(ws, req) {
  ws._socket?.setNoDelay?.(true);
  const url = new URL(req.url, 'http://x');
  const role = url.searchParams.get('role');
  const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress;

  if (role === 'display') {
    if (!isLocal(req)) { ws.close(4003, 'Ecrã só no próprio PC'); return; }
    displays.add(ws);
    sendTo(ws, ['session', sessionInfo()]);
    sendTo(ws, ['peer', !!controller]);
    sendTo(controller, ['displays', displays.size]);
    ws.on('message', (data) => { if (controller) sendTo(controller, data.toString()); });
    ws.on('close', () => { displays.delete(ws); sendTo(controller, ['displays', displays.size]); });
    return;
  }

  if (role === 'controller') {
    const sid = url.searchParams.get('sid'), code = url.searchParams.get('code'), token = url.searchParams.get('token'), key = url.searchParams.get('key');
    const f = failures.get(ip);
    if (f && f.until > Date.now()) { ws.close(4029, 'Demasiadas tentativas'); return; }
    let ok = false, newToken = null;
    if (token && session.tokens.has(token) && (!sid || sid === session.id)) ok = true;
    else if (key && PAIR_KEY && key.length === PAIR_KEY.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(PAIR_KEY))) {
      ok = true; newToken = crypto.randomBytes(18).toString('base64url'); session.tokens.add(newToken); // QR permanente
    }
    else if (sid === session.id && code && code === session.code && Date.now() < session.codeExp) {
      ok = true; newToken = crypto.randomBytes(18).toString('base64url');
      session.tokens.add(newToken);
      newCode(); // código de uso único
    }
    if (!ok) {
      const n = (f?.n || 0) + 1;
      failures.set(ip, { n, until: n >= 5 ? Date.now() + 60e3 : 0 });
      ws.close(sid === session.id ? 4001 : 4004, sid === session.id ? 'Código inválido ou expirado' : 'Sessão expirada');
      return;
    }
    failures.delete(ip);
    if (controller && controller !== ws) controller.close(4000, 'Substituído por outro comando');
    controller = ws;
    ws.token = token || newToken;
    sendTo(ws, ['paired', { token: ws.token, sid: session.id }]);
    sendTo(ws, ['displays', displays.size]);
    broadcastDisplays(['peer', true]);
    log(`Telemóvel ligado (${ip}) · ecrãs abertos no PC: ${displays.size}`);
    // ninguém a ver a casa no PC? abrir o navegador automaticamente
    if (!displays.size && !process.argv.includes('--no-auto-open') && Date.now() - lastAutoOpen > 20000) {
      lastAutoOpen = Date.now(); log('A abrir a casa no navegador do PC…');
      exec(`start "" "http://localhost:${HTTP_PORT}/"`);
    }
    ws.isAlive = true;
    ws.on('pong', () => (ws.isAlive = true));
    ws.on('message', (data) => {
      const s = data.toString();
      if (s.startsWith('["bye"')) { session.tokens.delete(ws.token); }
      if (s.startsWith('["stat"')) { try { logStat(JSON.parse(s)[1]); } catch { /* */ } }
      broadcastDisplays(s);
    });
    ws.on('close', () => {
      if (controller === ws) { controller = null; broadcastDisplays(['peer', false]); log('Telemóvel desligado'); }
    });
    return;
  }
  ws.close(4000, 'Papel desconhecido');
}
// detectar ligações mortas (Wi-Fi caiu) — o comando reconecta sozinho
setInterval(() => {
  if (!controller) return;
  if (!controller.isAlive) { controller.terminate(); return; }
  controller.isAlive = false; controller.ping();
}, 4000);

// registo em consola e em ficheiro (hub/logs) — permite diagnosticar depois o que aconteceu
const LOG_DIR = path.join(HERE, 'logs'); fs.mkdirSync(LOG_DIR, { recursive: true });
const log = (m) => {
  const line = `[${new Date().toLocaleString('pt-PT')}] ${m}`;
  console.log(line);
  try { fs.appendFileSync(path.join(LOG_DIR, `hub-${new Date().toISOString().slice(0, 10)}.log`), line + '\n'); } catch { /* */ }
};
let lastAutoOpen = 0, lastStatLog = 0;
function logStat(s) {
  if (Date.now() - lastStatLog < 10000) return; lastStatLog = Date.now();
  log(`Estado do telemóvel: modo=${s.m} sensores=${s.sensorHz}Hz envio=${s.hz}Hz passos=${s.steps} últimaDir=${s.dir || '-'} qualidade=${s.q} fluxo=${s.flow} câmara=${s.cam ?? "-"}fps pos=(${s.x},${s.z}) rot=${s.yaw}° canaisDirectos=${s.dc} rtt=${s.rtt}ms ecrãs=${displays.size} · ${s.ua}`);
}

// ---------- Arranque ----------
LAN = lanIPs();
const { key, cert } = await getCert(LAN.map((l) => l.ip));
newCode();
const httpSrv = http.createServer((q, r) => handle(q, r, false));
const httpsSrv = https.createServer({ key, cert }, (q, r) => handle(q, r, true));
for (const srv of [httpSrv, httpsSrv]) {
  const wss = new WebSocketServer({ server: srv, path: '/ws', perMessageDeflate: false, maxPayload: 4096 });
  wss.on('connection', onConnection);
}
// já há um hub a correr (ex.: arrancou com o Windows)? não duplicar
for (const srv of [httpSrv, httpsSrv]) srv.on('error', (e) => {
  if (e.code === 'EADDRINUSE') {
    if (globalThis.__dup) return; globalThis.__dup = true;
    console.log('O Comando Casa 3D já está a correr.');
    if (process.argv.includes('--open')) exec(`start "" "http://localhost:${HTTP_PORT}/?comando=1"`);
    setTimeout(() => process.exit(0), 300);
  } else throw e;
});
httpSrv.listen(HTTP_PORT, '127.0.0.1');
httpsSrv.listen(HTTPS_PORT, '0.0.0.0', () => {
  console.log('\n  Casa 3D — Comando por Smartphone');
  console.log(`  PC (ecrã):      http://localhost:${HTTP_PORT}/`);
  for (const l of LAN) console.log(`  Telemóvel:      https://${l.ip}:${HTTPS_PORT}/comando.html   (${l.name})`);
  if (!LAN.length) console.log('  Aviso: sem rede local detectada — ligue o PC ao Wi-Fi.');
  console.log('  Feche esta janela para desligar.\n');
  if (process.argv.includes('--open')) exec(`start "" "http://localhost:${HTTP_PORT}/?comando=1"`);
});
// IP mudou (ex.: trocou de Wi-Fi)? actualizar o endereço do QR
setInterval(() => {
  const now = lanIPs();
  if (now.map((l) => l.ip).join() !== LAN.map((l) => l.ip).join()) {
    const wasOffline = !LAN.length;
    LAN = now; log('Rede alterada: ' + (LAN[0]?.ip || 'sem rede'));
    broadcastDisplays(['session', sessionInfo()]);
    if (LAN.length && (wasOffline || !tunnelUrl)) setTimeout(() => restartTunnel('a rede voltou'), 3000);
  }
}, 10000);

// ---------- Túnel HTTPS (Cloudflare Quick Tunnel, sem conta) ----------
// Dá ao telemóvel um endereço https:// com certificado válido → câmara, sensores e WebXR funcionam sem avisos,
// também no iPhone. Se não houver Internet, fica o endereço da rede local (certificado autoassinado).
function findCloudflared() {
  const cands = [process.env.CLOUDFLARED, 'C:/Program Files (x86)/cloudflared/cloudflared.exe', 'C:/Program Files/cloudflared/cloudflared.exe',
    path.join(os.homedir(), 'AppData/Local/Microsoft/WinGet/Links/cloudflared.exe')].filter(Boolean);
  for (const c of cands) if (fs.existsSync(c)) return c;
  const pk = path.join(os.homedir(), 'AppData/Local/Microsoft/WinGet/Packages');
  try { for (const d of fs.readdirSync(pk)) if (/cloudflared/i.test(d)) { const f = path.join(pk, d, 'cloudflared.exe'); if (fs.existsSync(f)) return f; } } catch { /* */ }
  return 'cloudflared';
}
let tunnelProc = null, tunnelAttempt = 0, tunnelFails = 0, tunnelStarting = false;
function startTunnel() {
  if (process.argv.includes('--no-tunnel') || tunnelStarting) return;
  tunnelStarting = true;
  const cf = spawn(findCloudflared(), ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${HTTP_PORT}`], { windowsHide: true });
  tunnelProc = cf;
  const onData = (d) => {
    const m = d.toString().match(/https:\/\/([a-z0-9-]+\.trycloudflare\.com)/);
    if (m && tunnelUrl !== m[1] && tunnelProc === cf) {
      tunnelUrl = m[1]; tunnelAttempt = 0; tunnelFails = 0; tunnelStarting = false;
      log(`Túnel HTTPS activo: https://${tunnelUrl}/comando.html`);
      broadcastDisplays(['session', sessionInfo()]); publishAddress();
    }
  };
  cf.stdout.on('data', onData); cf.stderr.on('data', onData);
  cf.on('error', () => log('cloudflared não encontrado — a usar só a rede local (aceite o aviso de certificado no telemóvel).'));
  cf.on('exit', () => {
    if (tunnelProc !== cf) return;          // processo antigo (já substituído)
    tunnelUrl = null; tunnelProc = null; tunnelStarting = false; broadcastDisplays(['session', sessionInfo()]);
    tunnelAttempt++;
    setTimeout(startTunnel, Math.min(60000, 3000 * tunnelAttempt)); // tentar sempre (Internet pode voltar)
  });
}
// recriar o túnel (morreu, rede caiu/voltou): matar o processo actual — o 'exit' arranca um novo
function restartTunnel(why) {
  log(`A recriar o túnel (${why})…`);
  const old = tunnelProc;
  tunnelUrl = null; tunnelProc = null; tunnelStarting = false; tunnelFails = 0;
  broadcastDisplays(['session', sessionInfo()]);
  try { old?.kill(); } catch { /* */ }
  setTimeout(startTunnel, 1500);
}
// Verificação de saúde: o túnel pode "morrer" sem o processo terminar (ex.: queda de rede) — o endereço deixa de
// existir e o telemóvel não encontra o PC. Testar o próprio endereço público a cada 20 s.
setInterval(async () => {
  if (!tunnelUrl || process.argv.includes('--no-tunnel')) return;
  try {
    const r = await fetch(`https://${tunnelUrl}/api/hub`, { signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    tunnelFails = 0;
  } catch (e) {
    tunnelFails++;
    log(`Túnel não responde (${tunnelFails}/2): ${e.message}`);
    if (tunnelFails >= 2) restartTunnel('endereço público inacessível');
  }
}, 20000);
process.on('exit', () => { try { tunnelProc?.kill(); } catch { /* */ } });// limpar túneis órfãos de execuções anteriores antes de abrir um novo
// (só depois de este processo ter ficado com a porta — se já houver outro hub, este sai sem tocar em nada)
httpSrv.once('listening', () => exec(`powershell -NoProfile -ExecutionPolicy Bypass -File "${path.join(HERE, 'limpar.ps1')}" -Port ${HTTP_PORT}`, { windowsHide: true }, () => startTunnel()));
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
// ---------- Endereço actual publicado para o QR permanente ----------
// O QR fixo abre ligar.html (GitHub Pages), que lê este ficheiro no ramo "hub" e redirecciona para o túnel actual.
// Só o endereço é público; a chave de emparelhamento está apenas no QR.
function gh(args, input) {
  return new Promise((res) => {
    const p = spawn('gh', args, { windowsHide: true });
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('error', () => res({ code: -1, out, err: 'gh não encontrado' }));
    p.on('close', (code) => res({ code, out: out.trim(), err }));
    if (input) { p.stdin.write(input); } p.stdin.end();
  });
}
async function publishAddress() {
  if (process.argv.includes('--no-publish') || !tunnelUrl) return;
  const body = JSON.stringify({ url: `https://${tunnelUrl}`, t: Date.now() });
  let r = await gh(['api', `repos/${REPO}/git/ref/heads/hub`]);
  if (r.code !== 0) {
    const main = await gh(['api', `repos/${REPO}/git/ref/heads/main`, '--jq', '.object.sha']);
    r = await gh(['api', '-X', 'POST', `repos/${REPO}/git/refs`, '-f', 'ref=refs/heads/hub', '-f', `sha=${main.out}`]);
  }
  const cur = await gh(['api', `repos/${REPO}/contents/ligacao.json?ref=hub`, '--jq', '.sha']);
  const args = ['api', '-X', 'PUT', `repos/${REPO}/contents/ligacao.json`, '-f', 'message=Endereço actual do comando', '-f', `content=${Buffer.from(body).toString('base64')}`, '-f', 'branch=hub'];
  if (cur.code === 0 && /^[0-9a-f]{40}$/.test(cur.out)) args.push('-f', `sha=${cur.out}`);
  const put = await gh(args);
  log(put.code === 0 ? 'QR permanente pronto (endereço actual publicado)' : 'Aviso: não foi possível publicar o endereço para o QR permanente — ' + put.err.split('\n')[0] + ' (nova tentativa em 30 s)');
  if (put.code !== 0) setTimeout(publishAddress, 30000);
}