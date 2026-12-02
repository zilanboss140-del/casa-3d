// Testes unitários do processamento de movimento (node test/motion.test.mjs)
import { OrientationTracker, OneEuro, StepDetector, FlowEstimator, stepDirection, yawPitchFromQuat, rotY, forwardOf, D2R } from '../src/motion.js';

let fails = 0, n = 0;
const ok = (cond, name, extra = '') => { n++; if (!cond) fails++; console.log(`${cond ? 'OK  ' : 'FALHA'} ${name}${extra ? ' — ' + extra : ''}`); };
const deg = (r) => (r / D2R).toFixed(1) + '°';

// 1–4: orientação (telemóvel de pé, câmara traseira para a frente)
{
  const t = new OrientationTracker();
  let ts = 0;
  const feed = (a, b, g, k = 40) => { let o; for (let i = 0; i < k; i++) o = t.update(a, b, g, (ts += 16)); return o; };
  feed(0, 90, 0);
  ok(t.pose === 'camera', 'postura detectada: de pé (câmara)');
  let o = feed(30, 90, 0);
  ok(Math.abs(o.yaw - 30 * D2R) < 2 * D2R, 'virar para a ESQUERDA → yaw positivo (câmara do PC vira à esquerda)', deg(o.yaw));
  o = feed(-40, 90, 0);
  ok(Math.abs(o.yaw + 40 * D2R) < 2 * D2R, 'virar para a DIREITA → yaw negativo', deg(o.yaw));
  feed(0, 90, 0);
  o = feed(0, 115, 0);
  ok(Math.abs(o.pitch - 25 * D2R) < 2 * D2R, 'inclinar para CIMA → olhar para cima', deg(o.pitch));
  o = feed(0, 65, 0);
  ok(Math.abs(o.pitch + 25 * D2R) < 2 * D2R, 'inclinar para BAIXO → olhar para baixo', deg(o.pitch));
  // volta completa sem descontinuidade
  feed(0, 90, 0);
  for (let a = 0; a <= 360; a += 10) o = feed(a % 360, 90, 0, 3);
  o = feed(0, 90, 0, 40); // deixar o filtro assentar
  ok(Math.abs(o.yaw - 2 * Math.PI) < 5 * D2R, 'volta completa de 360° contínua (sem saltos)', deg(o.yaw));
  // recentrar
  t.recenter(); o = feed(0, 90, 0, 60);
  ok(Math.abs(o.yaw) < 1 * D2R, 'recentrar → direcção actual passa a neutra', deg(o.yaw));
}

// 5: quaternião WebXR → yaw/pitch
{
  const q = (ax, ay, az, ang) => { const s = Math.sin(ang / 2); return [ax * s, ay * s, az * s, Math.cos(ang / 2)]; };
  let r = yawPitchFromQuat(...q(0, 1, 0, 30 * D2R));
  ok(Math.abs(r.yaw - 30 * D2R) < 1e-6 && Math.abs(r.pitch) < 1e-6, 'WebXR: rotação 30° em Y → yaw +30° (esquerda)');
  r = yawPitchFromQuat(...q(1, 0, 0, 20 * D2R));
  ok(Math.abs(r.pitch - 20 * D2R) < 1e-6, 'WebXR: rotação 20° em X → olhar para cima 20°');
  // caminhar em frente após virar 90° à direita → deslocamento na nova direcção
  const [fx, fz] = forwardOf(-90 * D2R);
  ok(Math.abs(fx - 1) < 1e-9 && Math.abs(fz) < 1e-9, 'em frente depois de virar à direita = +X');
  const [rx, rz] = rotY(0, -1, 90 * D2R);
  ok(Math.abs(rx + 1) < 1e-9 && Math.abs(rz) < 1e-9, 'rotY alinha o referencial do telemóvel com a casa');
}

// 6: One Euro reduz tremor mantendo resposta
{
  const f = new OneEuro(1.2, 0.35); let ts = 0, err = 0, raw = 0;
  for (let i = 0; i < 300; i++) { const noise = (Math.random() - 0.5) * 0.02; const y = f.filter(noise, (ts += 16)); err += y * y; raw += noise * noise; }
  ok(err < raw * 0.2, 'One Euro: tremor em repouso reduzido >80%', `${(100 * (1 - err / raw)).toFixed(0)}%`);
  let y; for (let i = 0; i < 20; i++) y = f.filter(1, (ts += 16));
  ok(y > 0.9, 'One Euro: movimento rápido seguido em <320 ms', y.toFixed(2));
}

// 7: pedómetro
{
  const s = new StepDetector(); let c = 0, ts = 0;
  for (let i = 0; i < 625; i++) { const t = i * 16; if (s.update(9.81 + 2.6 * Math.sin(2 * Math.PI * 1.8 * t / 1000) + (Math.random() - 0.5) * 0.4, (ts = t))) c++; }
  ok(c >= 16 && c <= 20, 'pedómetro: 10 s a 1,8 passos/s → ~18 passos', String(c));
  const s2 = new StepDetector(); let c2 = 0;
  for (let i = 0; i < 625; i++) if (s2.update(9.81 + (Math.random() - 0.5) * 0.5, i * 16)) c2++;
  ok(c2 === 0, 'pedómetro: parado (só ruído) → 0 passos', String(c2));
}

// 7a: passos SUAVES (telemóvel nas mãos, andar devagar) e taxas de sensor diferentes
{
  const run = (amp, hz, f = 1.7, secs = 10, noise = 0.25) => { const s = new StepDetector(); let c = 0; const dt = 1000 / hz; for (let t = 0; t < secs * 1000; t += dt) if (s.update(9.81 + amp * Math.sin(2 * Math.PI * f * t / 1000) + (Math.random() - 0.5) * noise, t)) c++; return c; };
  const soft = run(0.8, 60), soft100 = run(0.8, 100), slow = run(1.2, 60, 1.3);
  ok(soft >= 15 && soft <= 18, 'passos suaves (±0,8 m/s²) detectados a 60 Hz', `${soft} de 17`);
  ok(soft100 >= 15 && soft100 <= 18, 'passos suaves detectados a 100 Hz (iPhone/Android)', `${soft100} de 17`);
  ok(slow >= 11 && slow <= 14, 'andar lento (1,3 passos/s) detectado', `${slow} de 13`);
  const still = run(0, 60, 1.7, 20, 0.6);
  ok(still === 0, 'telemóvel parado na mão (tremor ±0,3) → 0 passos', String(still));
}
// 7a2: postura "na mão": a direcção não muda ao inclinar o telemóvel de pé → deitado
{
  const { attitude, deviceAxes } = await import('../src/motion.js');
  const hs = [90, 70, 45, 20, 5].map((b) => attitude(deviceAxes(30, b, 0), 'hand').heading);
  const spread = Math.max(...hs) - Math.min(...hs);
  ok(spread < 0.01, 'direcção estável com o telemóvel de pé, inclinado ou deitado', `variação ${(spread / D2R).toFixed(2)}°`);
}

// 7b: comprimento de passo adaptativo + andar contínuo
{
  const walk = (amp) => { const s = new StepDetector(); for (let i = 0; i < 625; i++) s.update(9.81 + amp * Math.sin(2 * Math.PI * 1.8 * i * 16 / 1000), i * 16); return s.stepLength(); };
  const soft = walk(1.6), normal = walk(2.6), strong = walk(5);
  ok(soft < normal && normal < strong && normal > 0.55 && normal < 0.8, 'comprimento do passo acompanha a intensidade da passada', `${soft.toFixed(2)} / ${normal.toFixed(2)} / ${strong.toFixed(2)} m`);
  const { StepWalker } = await import('../src/motion.js');
  const w = new StepWalker(); let dist = 0, maxJump = 0, t = 0, movingAfterStop = 0;
  for (let k = 0; k < 10; k++) { w.step(t, 0.65, 0); for (let i = 0; i < 34; i++) { const d = w.advance(0.016); dist += d; maxJump = Math.max(maxJump, d); t += 16; } }
  const stopT = t; for (let i = 0; i < 80; i++) { const d = w.advance(0.016); dist += d; if (d > 0) movingAfterStop = (t - stopT); t += 16; }
  ok(Math.abs(dist - 6.5) < 0.05, 'andar contínuo: 10 passos de 0,65 m → 6,5 m (nada inventado)', dist.toFixed(2) + ' m');
  ok(maxJump < 0.05, 'movimento suave: sem saltos por fotograma', (maxJump * 100).toFixed(1) + ' cm/fotograma');
  ok(movingAfterStop < 600, 'pára pouco depois do último passo', movingAfterStop + ' ms');
}

// 8: odometria visual (fluxo óptico com compensação da rotação)
{
  const W = 96, H = 72;
  const tex = (x, y) => 128 + 60 * Math.sin(x * 0.7) * Math.cos(y * 0.5) + 50 * Math.sin((x + 2 * y) * 0.23) + 30 * Math.cos(x * 0.31 - y * 0.17);
  const img = (fn) => { const a = new Uint8Array(W * H); for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const [sx, sy] = fn(x - W / 2, y - H / 2); a[y * W + x] = Math.max(0, Math.min(255, tex(sx + W / 2, sy + H / 2))); } return a; };
  const est = new FlowEstimator(W, H, 64);
  const base = img((x, y) => [x, y]);
  const acc = (r) => ({ ...r, conf: Math.max(r.conf, 0) });
  let r = est.estimate(base, img((x, y) => [x / 1.07, y / 1.07]));
  ok(stepDirection(acc(r)) === 'fwd', 'imagem a expandir → passo EM FRENTE', `div=${r.div.toFixed(3)} conf=${r.conf.toFixed(2)}`);
  r = est.estimate(base, img((x, y) => [x / 0.94, y / 0.94]));
  ok(stepDirection(acc(r)) === 'back', 'imagem a contrair → passo ATRÁS', `div=${r.div.toFixed(3)}`);
  r = est.estimate(base, img((x, y) => [x + 2.5, y]));
  ok(stepDirection(acc(r)) === 'right', 'cena desliza para a esquerda → deslocação à DIREITA', `tx=${r.tx.toFixed(2)}`);
  r = est.estimate(base, img((x, y) => [x - 2.5, y]));
  ok(stepDirection(acc(r)) === 'left', 'cena desliza para a direita → deslocação à ESQUERDA', `tx=${r.tx.toFixed(2)}`);
  // rodar a câmara para a esquerda (cena desliza para a direita) e informar o giroscópio → não é deslocamento
  const yaw = 3 / est.f;
  r = est.estimate(base, img((x, y) => [x - 3, y]), { yaw, pitch: 0 });
  ok(stepDirection(acc(r)) === null, 'rotação medida pelo giroscópio NÃO é confundida com deslocamento', `tx=${r.tx.toFixed(2)}`);
  // telemóvel a rodar de lado (rotação no plano da imagem) enquanto avança: continua a ver "em frente"
  const ang = 0.04, cs = Math.cos(ang), sn = Math.sin(ang);
  r = est.estimate(base, img((x, y) => [(cs * x + sn * y) / 1.07, (-sn * x + cs * y) / 1.07]));
  ok(stepDirection(acc(r)) === 'fwd', 'avançar com o telemóvel a rodar de lado → continua EM FRENTE', `div=${r.div.toFixed(3)} curl=${r.curl.toFixed(3)}`);
  const flat = new Uint8Array(W * H).fill(120);
  r = est.estimate(flat, flat);
  ok(stepDirection(r) === null, 'parede lisa (sem textura) → direcção não inventada', `conf=${r.conf}`);
}

// 8b: sentido do andar com a câmara — frente/trás e inércia
{
  const { classifyStep, DirectionTracker } = await import('../src/motion.js');
  const win = (div, tx, conf = 0.8, n = 6) => Array.from({ length: n }, () => ({ div, tx, conf }));
  ok(classifyStep(win(0.025, 0)).raw === 'fwd', 'expansão fraca (andar normal) → em frente');
  ok(classifyStep(win(-0.025, 0)).raw === 'back', 'contracção fraca (andar para trás) → para trás');
  ok(classifyStep(win(0.025, 0.6)).raw === 'fwd', 'balanço lateral da mão não estraga a frente');
  ok(classifyStep(win(0, -2.0)).raw === 'right', 'deslize lateral forte → lado');
  ok(classifyStep(win(0.03, 0, 0.1)).raw === null, 'imagem sem qualidade → sem decisão');
  // andar para trás: 1.º passo confirma, a seguir passos ambíguos CONTINUAM para trás (antes viravam "frente")
  const d = new DirectionTracker(); let t = 0; const seq = [];
  for (const raw of ['back', 'back', null, null, 'back', null]) seq.push(d.decide(raw, (t += 550)));
  ok(JSON.stringify(seq) === JSON.stringify([null, 'back', 'back', 'back', 'back', 'back']), 'andar para trás: confirma no 2.º passo e mantém-se com passos ambíguos', seq.join(','));
  // andar em frente com um passo mal lido como "trás": não recua (só pausa esse passo)
  const f = new DirectionTracker(); t = 0; const s2 = [];
  for (const raw of ['fwd', null, 'back', 'fwd', null]) s2.push(f.decide(raw, (t += 550)));
  ok(!s2.includes('back') && s2.filter((x) => x === 'fwd').length >= 3, 'a andar em frente, um passo mal lido não faz recuar', s2.join(','));
  // parar e recomeçar a andar em frente depois de ter andado para trás
  t += 3000; ok(d.decide(null, t) === 'fwd', 'depois de parar, recomeça em frente');
}

// 9: colisões — nunca ficar preso encostado a um móvel
{
  const { moveBlocked } = await import('../src/house.js');
  const box = [{ minX: 0, maxX: 1, minZ: 0, maxZ: 1 }], r = 0.24;
  ok(moveBlocked(box, 1.5, 0.5, 1.1, 0.5, r), 'andar contra o móvel é bloqueado');
  ok(!moveBlocked(box, 1.5, 0.5, 1.3, 0.5, r), 'aproximar sem tocar é permitido');
  // encostado com 1 cm de sobreposição (o caso real que prendia a personagem no corredor)
  ok(!moveBlocked(box, 1.23, 0.5, 1.23, 0.2, r), 'encostado: deslizar ao longo do móvel é permitido');
  ok(!moveBlocked(box, 1.23, 0.5, 1.4, 0.5, r), 'encostado: afastar-se é permitido');
  ok(moveBlocked(box, 1.23, 0.5, 1.15, 0.5, r), 'encostado: entrar mais no móvel continua bloqueado');
}

console.log(`\n${n - fails}/${n} testes passaram`);
process.exit(fails ? 1 : 0);
