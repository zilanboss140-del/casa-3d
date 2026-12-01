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
  const flat = new Uint8Array(W * H).fill(120);
  r = est.estimate(flat, flat);
  ok(stepDirection(r) === null, 'parede lisa (sem textura) → direcção não inventada', `conf=${r.conf}`);
}

console.log(`\n${n - fails}/${n} testes passaram`);
process.exit(fails ? 1 : 0);
