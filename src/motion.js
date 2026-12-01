// Processamento de movimento do smartphone (puro, sem DOM) — usado pelo comando e pelos testes.
// Referencial do mundo (W3C DeviceOrientation): X = este, Y = norte, Z = cima.
// Eixos do aparelho: x = direita do ecrã, y = topo do aparelho, z = para fora do ecrã.

export const D2R = Math.PI / 180;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

// Matriz de rotação R = Rz(alpha)·Rx(beta)·Ry(gamma); devolve os eixos do aparelho no mundo.
export function deviceAxes(alpha, beta, gamma) {
  const a = alpha * D2R, b = beta * D2R, g = gamma * D2R;
  const ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cg = Math.cos(g), sg = Math.sin(g);
  return {
    x: [ca * cg - sa * sb * sg, sa * cg + ca * sb * sg, -cb * sg],
    y: [-sa * cb, ca * cb, sb],
    z: [ca * sg + sa * sb * cg, sa * sg - ca * sb * cg, cb * cg],
  };
}

// Postura: 'remote' = deitado, topo a apontar para o monitor (estilo comando Wii);
//          'camera' = de pé, câmara traseira a apontar em frente.
export function detectPose(axes) { return Math.abs(axes.y[2]) > 0.7 ? 'camera' : 'remote'; }

// Atitude: direcção (heading) e elevação do vector de apontar + inclinação lateral (roll).
export function attitude(axes, pose) {
  const p = pose === 'camera' ? axes.z.map((v) => -v) : axes.y;
  return {
    heading: Math.atan2(p[0], p[1]),           // positivo = rodar para a direita (sentido horário visto de cima)
    elev: Math.asin(clamp(p[2], -1, 1)),       // positivo = apontar para cima
    roll: Math.asin(clamp(axes.x[2], -1, 1)),  // positivo = lado direito levantado
  };
}

// Filtro One Euro (Casiez et al.): suaviza tremores em repouso sem atrasar movimentos rápidos.
class LowPass { constructor() { this.y = null; } f(x, a) { this.y = this.y == null ? x : a * x + (1 - a) * this.y; return this.y; } }
export class OneEuro {
  constructor(minCutoff = 1.2, beta = 0.35, dCutoff = 1.0) { Object.assign(this, { minCutoff, beta, dCutoff }); this.reset(); }
  reset() { this.x = new LowPass(); this.dx = new LowPass(); this.t = null; this.prev = 0; }
  static alpha(cut, dt) { const tau = 1 / (2 * Math.PI * cut); return 1 / (1 + tau / dt); }
  filter(v, tMs) {
    if (this.t == null) { this.t = tMs; this.prev = v; this.x.y = v; this.dx.y = 0; return v; }
    const dt = clamp((tMs - this.t) / 1000, 0.001, 0.25);
    this.t = tMs;
    const d = (v - this.prev) / dt; this.prev = v;
    const ed = this.dx.f(d, OneEuro.alpha(this.dCutoff, dt));
    return this.x.f(v, OneEuro.alpha(this.minCutoff + this.beta * Math.abs(ed), dt));
  }
}

// Seguidor de orientação: calibração, recentragem, desenrolar do ângulo e filtragem.
export class OrientationTracker {
  constructor() {
    this.f = { h: new OneEuro(), e: new OneEuro(), r: new OneEuro() };
    this.pose = 'remote';
    this.neutral = null;     // {heading, elev, roll}
    this.unwrapped = 0; this.lastH = null;
    this.last = null; this.calSamples = null;
  }
  setStability(s) { // s: 0 (rápido) .. 1 (muito estável)
    const min = 2.4 - 2.0 * s, beta = 0.5 - 0.35 * s;
    for (const k of ['h', 'e', 'r']) { this.f[k].minCutoff = min; this.f[k].beta = beta; }
  }
  update(alpha, beta, gamma, tMs) {
    const axes = deviceAxes(alpha, beta, gamma);
    if (!this.neutral) { this.pose = detectPose(axes); }
    const a = attitude(axes, this.pose);
    if (this.calSamples) this.calSamples.push(a);
    if (!this.neutral) this.neutral = { ...a };
    // desenrolar a direcção para permitir voltas completas
    if (this.lastH == null) this.lastH = a.heading;
    this.unwrapped += wrap(a.heading - this.lastH); this.lastH = a.heading;
    const rel = {
      yaw: -(this.unwrapped - this.neutral.unwrappedAt0 || 0),
      pitch: a.elev - this.neutral.elev,
      roll: wrap(a.roll - this.neutral.roll),
    };
    if (this.neutral.unwrappedAt0 === undefined) { this.neutral.unwrappedAt0 = this.unwrapped; rel.yaw = 0; }
    this.last = {
      yaw: this.f.h.filter(rel.yaw, tMs),
      pitch: this.f.e.filter(rel.pitch, tMs),
      roll: this.f.r.filter(rel.roll, tMs),
      raw: a, pose: this.pose,
    };
    return this.last;
  }
  // Calibrar: define a postura e a posição actual como neutras (yaw, pitch e roll = 0)
  calibrate() {
    this.neutral = null; this.lastH = null; this.unwrapped = 0;
    for (const k of ['h', 'e', 'r']) this.f[k].reset();
  }
  // Recentrar: só a direcção horizontal volta a zero (mantém postura e inclinações)
  recenter() {
    if (!this.neutral) return;
    this.neutral.unwrappedAt0 = this.unwrapped;
    this.f.h.reset();
  }
  // Medição do tremor durante a calibração → estabilização automática
  beginNoiseSample() { this.calSamples = []; }
  endNoiseSample() {
    const s = this.calSamples || []; this.calSamples = null;
    if (s.length < 5) return null;
    const std = (k) => { const m = s.reduce((t, v) => t + v[k], 0) / s.length; return Math.sqrt(s.reduce((t, v) => t + (v[k] - m) ** 2, 0) / s.length); };
    return Math.max(std('elev'), std('roll'), std('heading')) / D2R; // graus
  }
}

// Passos reais (pedómetro) a partir da magnitude da aceleração com gravidade.
export class StepDetector {
  constructor() {
    this.lp = 9.81; this.base = 9.81; this.high = false; this.last = -1e9; this.minInt = 280; this.th = 1.25;
    this.peak = 0; this.trough = 0; this.range = 4; // amplitude da passada (m/s²), usada no comprimento do passo
  }
  update(mag, tMs) {
    this.lp += 0.3 * (mag - this.lp);
    this.base += 0.02 * (this.lp - this.base);
    const d = this.lp - this.base;
    if (this.high) this.peak = Math.max(this.peak, d); else this.trough = Math.min(this.trough, d);
    if (!this.high && d > this.th && tMs - this.last > this.minInt) {
      this.high = true; this.last = tMs; this.peak = d; return true;
    }
    if (this.high && d < 0.25) {          // fim da fase alta: amplitude completa do ciclo anterior
      this.high = false;
      this.range += (clamp(this.peak - this.trough, 1, 14) - this.range) * 0.5;
      this.trough = d;
    }
    return false;
  }
  // Comprimento do passo (fórmula de Weinberg): L = K · (amax − amin)^(1/4)
  stepLength(K = 0.44) { return clamp(K * Math.pow(this.range, 0.25), 0.4, 0.9); }
}

// Converte passos discretos num andar contínuo: cada passo detectado acrescenta a sua distância
// a um "orçamento" que é percorrido à cadência actual — sem solavancos e sem andar mais do que foi detectado.
export class StepWalker {
  constructor() { this.budget = 0; this.speed = 0; this.lastStep = 0; this.interval = 0.55; this.dirOff = 0; }
  step(tMs, L, dirOff) {
    const dt = (tMs - this.lastStep) / 1000;
    if (this.lastStep && dt > 0.25 && dt < 1.5) this.interval += (dt - this.interval) * 0.5;
    this.lastStep = tMs;
    this.budget = Math.min(this.budget + L, 1.6 * L);
    this.dirOff = dirOff;
    this.speed = clamp((L / this.interval) * 1.15, 0.45, 2.6);
  }
  advance(dtS) {
    if (this.budget <= 0) return 0;
    const d = Math.min(this.budget, this.speed * dtS);
    this.budget -= d;
    return d;
  }
  get moving() { return this.budget > 0.005; }
}


// ---------- Pose 6DoF (WebXR) ----------
// Convenção igual ao PC: yaw positivo = virar à esquerda; forward(yaw) = (-sin yaw, 0, -cos yaw).
export function yawPitchFromQuat(qx, qy, qz, qw) {
  const fx = -2 * (qx * qz + qw * qy), fy = -2 * (qy * qz - qw * qx), fz = -(1 - 2 * (qx * qx + qy * qy));
  return { yaw: Math.atan2(-fx, -fz), pitch: Math.asin(clamp(fy, -1, 1)) };
}
// Roda um vector horizontal (x,z) em torno do eixo vertical.
export function rotY(x, z, a) { const c = Math.cos(a), s = Math.sin(a); return [x * c + z * s, -x * s + z * c]; }
export const forwardOf = (yaw) => [-Math.sin(yaw), -Math.cos(yaw)];

// ---------- Odometria visual (fallback sem WebXR) ----------
// Fluxo óptico por correspondência de blocos entre imagens em tons de cinzento, com a rotação
// (medida pelo giroscópio) subtraída. O resíduo é ajustado ao modelo u = tx + d·x, v = ty + d·y:
//   d > 0  → expansão  → câmara avança;   d < 0 → contracção → recua
//   tx < 0 → cena desliza para a esquerda → câmara desloca-se para a direita
export class FlowEstimator {
  constructor(w = 96, h = 72, hfovDeg = 64) {
    this.w = w; this.h = h; this.f = (w / 2) / Math.tan((hfovDeg / 2) * D2R);
    this.B = 8; this.S = 5; this.step = 10;
  }
  // a, b: Uint8Array (w*h) — imagem anterior e actual; rot: rotação da câmara entre elas {yaw, pitch} em rad
  estimate(a, b, rot = { yaw: 0, pitch: 0 }) {
    const { w, h, B, S } = this;
    const vecs = [];
    for (let by = S + 1; by + B + S + 1 < h; by += this.step) {
      for (let bx = S + 1; bx + B + S + 1 < w; bx += this.step) {
        // textura do bloco (soma de gradientes) — blocos lisos não dão fluxo fiável
        let tex = 0;
        for (let y = by; y < by + B; y++) for (let x = bx; x < bx + B; x++) {
          const i = y * w + x; tex += Math.abs(a[i + 1] - a[i]) + Math.abs(a[i + w] - a[i]);
        }
        if (tex < B * B * 6) continue;
        let best = Infinity, bu = 0, bv = 0; const sad = {};
        for (let dy = -S; dy <= S; dy++) for (let dx = -S; dx <= S; dx++) {
          let s = 0;
          for (let y = 0; y < B; y++) {
            const ia = (by + y) * w + bx, ib = (by + y + dy) * w + bx + dx;
            for (let x = 0; x < B; x++) s += Math.abs(a[ia + x] - b[ib + x]);
            if (s >= best) break;
          }
          sad[dx + ',' + dy] = s;
          if (s < best) { best = s; bu = dx; bv = dy; }
        }
        // refinamento sub-pixel (parábola)
        const sp = (m, z, p) => (m != null && p != null && m + p - 2 * z > 0 ? (m - p) / (2 * (m + p - 2 * z)) : 0);
        const u = bu + sp(sad[(bu - 1) + ',' + bv], best, sad[(bu + 1) + ',' + bv]);
        const v = bv + sp(sad[bu + ',' + (bv - 1)], best, sad[bu + ',' + (bv + 1)]);
        if (Math.abs(bu) === S || Math.abs(bv) === S) continue; // fora do alcance
        vecs.push({ x: bx + B / 2 - w / 2, y: by + B / 2 - h / 2, u: u - this.f * rot.yaw, v: v - this.f * rot.pitch });
      }
    }
    const n = vecs.length;
    if (n < 6) return { n, conf: 0, tx: 0, ty: 0, div: 0 };
    let mx = 0, my = 0, mu = 0, mv = 0;
    for (const p of vecs) { mx += p.x; my += p.y; mu += p.u; mv += p.v; }
    mx /= n; my /= n; mu /= n; mv /= n;
    let num = 0, den = 0;
    for (const p of vecs) { num += (p.x - mx) * (p.u - mu) + (p.y - my) * (p.v - mv); den += (p.x - mx) ** 2 + (p.y - my) ** 2; }
    const d = den > 0 ? num / den : 0;
    let err = 0;
    const tx = mu - d * mx, ty = mv - d * my;
    for (const p of vecs) err += (p.u - tx - d * p.x) ** 2 + (p.v - ty - d * p.y) ** 2;
    const rms = Math.sqrt(err / n);
    return { n, conf: clamp(n / 20, 0, 1) * clamp(1.5 / (rms + 0.3), 0, 1), tx, ty, div: d };
  }
}

// Decide a direcção de um passo a partir do fluxo acumulado. Devolve null se a imagem não permite decidir.
export function stepDirection(acc, radius = 28) {
  if (!acc || acc.conf < 0.25) return null;
  const fwd = acc.div * radius;   // px de expansão no raio típico
  const lat = -acc.tx;            // px: positivo = deslocação para a direita
  if (Math.max(Math.abs(fwd), Math.abs(lat)) < 0.6) return null;
  if (Math.abs(fwd) >= Math.abs(lat)) return fwd > 0 ? 'fwd' : 'back';
  return lat > 0 ? 'right' : 'left';
}
export const DIR_OFFSET = { fwd: 0, back: Math.PI, left: Math.PI / 2, right: -Math.PI / 2 };
