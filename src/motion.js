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
  if (pose === 'hand') {
    // telemóvel segurado à frente (de pé, inclinado ou deitado): a frente é a soma da câmara (-z) com o topo (y),
    // estável em qualquer inclinação; o olhar vertical segue a câmara.
    const fx = -axes.z[0] + axes.y[0], fy = -axes.z[1] + axes.y[1];
    return { heading: Math.atan2(fx, fy), elev: Math.asin(clamp(-axes.z[2], -1, 1)), roll: Math.asin(clamp(axes.x[2], -1, 1)) };
  }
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
  constructor(forcePose = null) {
    this.f = { h: new OneEuro(), e: new OneEuro(), r: new OneEuro() };
    this.forcePose = forcePose;
    this.pose = forcePose || 'remote';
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
    if (!this.neutral) { this.pose = this.forcePose || detectPose(axes); }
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
// Limiar ADAPTATIVO: aprende a amplitude da passada de cada pessoa (passos suaves com o telemóvel nas mãos
// ou passos fortes), com um mínimo que rejeita o tremor da mão parada. Filtros dependentes do tempo
// (funciona igual a 50, 60 ou 100 Hz).
export class StepDetector {
  constructor() {
    this.lp = 9.81; this.lp2 = 9.81; this.base = 9.81; this.high = false; this.last = -1e9; this.tPrev = null;
    this.minInt = 260; this.amp = 1.4; this.minTh = 0.42; this.count = 0;
    this.peak = 0; this.trough = 0; this.range = 3; // amplitude da passada (m/s²), usada no comprimento do passo
  }
  get th() { return clamp(0.45 * this.amp, this.minTh, 1.6); }
  update(mag, tMs) {
    const dt = this.tPrev == null ? 0.016 : clamp((tMs - this.tPrev) / 1000, 0.002, 0.1); this.tPrev = tMs;
    const a = 1 - Math.exp(-dt * 2 * Math.PI * 3.2);           // passa-baixo ~3 Hz (2 estágios)
    this.lp += a * (mag - this.lp); this.lp2 += a * (this.lp - this.lp2);
    this.base += (1 - Math.exp(-dt / 1.5)) * (this.lp2 - this.base); // média lenta (~1,5 s)
    const d = this.lp2 - this.base;
    if (this.high) this.peak = Math.max(this.peak, d); else this.trough = Math.min(this.trough, d);
    if (!this.high && d > this.th && tMs - this.last > this.minInt) {
      this.high = true; this.last = tMs; this.peak = d; this.count++; return true;
    }
    if (this.high && d < this.th * 0.25) {   // fim da fase alta: aprender a amplitude deste ciclo
      this.high = false;
      this.amp += (clamp(this.peak, 0.5, 8) - this.amp) * 0.35;
      this.range += (clamp(this.peak - this.trough, 0.8, 14) - this.range) * 0.5;
      this.trough = d;
    }
    // sem passos há algum tempo: o limiar volta a baixar devagar (para apanhar o próximo andar suave)
    if (tMs - this.last > 1500) this.amp += (1.1 - this.amp) * (1 - Math.exp(-dt / 2));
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
    // modelo: u = tx + d·x − c·y,  v = ty + d·y + c·x  (c = rotação no plano da imagem, ex.: telemóvel a inclinar
    // de lado — estimada à parte para não contaminar a expansão nem a translação)
    let num = 0, numc = 0, den = 0;
    for (const p of vecs) {
      const X = p.x - mx, Y = p.y - my, U = p.u - mu, V = p.v - mv;
      num += X * U + Y * V; numc += X * V - Y * U; den += X * X + Y * Y;
    }
    const d = den > 0 ? num / den : 0, cr = den > 0 ? numc / den : 0;
    let err = 0;
    const tx = mu - d * mx + cr * my, ty = mv - d * my - cr * mx;
    for (const p of vecs) err += (p.u - tx - d * p.x + cr * p.y) ** 2 + (p.v - ty - d * p.y - cr * p.x) ** 2;
    const rms = Math.sqrt(err / n);
    return { n, conf: clamp(n / 20, 0, 1) * clamp(1.5 / (rms + 0.3), 0, 1), tx, ty, div: d, curl: cr };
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
// Classificação de um passo a partir de TODAS as estimativas de fluxo desde o passo anterior.
// Frente/trás usa a expansão/contracção da imagem (sinal robusto: não depende da rotação nem do balanço da mão);
// lateral exige evidência muito mais forte (o deslize lateral é facilmente contaminado pela rotação residual).
export function classifyStep(win) {
  const good = win.filter((r) => r.conf >= 0.2);
  const w = good.reduce((s, r) => s + r.conf, 0);
  if (w < 0.6) return { raw: null, conf: good.length ? w / good.length : 0 };
  const div = good.reduce((s, r) => s + r.div * r.conf, 0) / w;
  const tx = good.reduce((s, r) => s + r.tx * r.conf, 0) / w;
  const fwd = div * 28, lat = -tx;
  let raw = null;
  if (Math.abs(lat) > 1.2 && Math.abs(lat) > 2.2 * Math.abs(fwd)) raw = lat > 0 ? 'right' : 'left';
  else if (Math.abs(fwd) > 0.35) raw = fwd > 0 ? 'fwd' : 'back';
  return { raw, conf: w / good.length, fwd, lat };
}

// Sentido do andar com inércia: passos ambíguos continuam o sentido actual (andar para trás não vira "frente"
// num passo com pouca imagem); mudar de sentido exige 2 passos a confirmar (até lá, o passo não move).
export class DirectionTracker {
  constructor() { this.cur = null; this.t = -1e9; this.cand = null; this.miss = 0; }
  decide(raw, tMs) {
    if (tMs - this.t > 1800) { this.cur = null; this.cand = null; this.miss = 0; } // parou: recomeça
    this.t = tMs;
    const cur = this.cur || 'fwd';
    if (!raw) {
      if (this.cand && ++this.miss < 2) return null;          // à espera de confirmar uma mudança
      this.cand = null; this.miss = 0; this.cur = cur; return cur;
    }
    if (raw === cur) { this.cur = cur; this.cand = null; this.miss = 0; return cur; }
    if (this.cand === raw) { this.cur = raw; this.cand = null; this.miss = 0; return raw; }
    this.cand = raw; this.miss = 0; return null;
  }
}
