import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

// Sistema de coordenadas da planta: x = 0..12 (esquerda→direita), y = 0..14 (fundo→rua).
// Mundo Three.js: X = x - 6, Z = y - 7, Y = altura.
export const H = 2.8;       // pé-direito
export const CUT = 1.25;    // altura do corte (cutaway)
export const toW = (x, y) => [x - 6, y - 7];

export const ROOMS = [
  { id: 'fachada', name: 'Fachada principal', ext: true, spawn: [6.6, 18.4], look: [6, 9] },
  { id: 'jardim', name: 'Jardim', ext: true, spawn: [11.8, 16.0], look: [5.5, 12.5] },
  { id: 'garagem', name: 'Garagem', rect: [0, 9.8, 4.5, 14], spawn: [3.85, 13.4], look: [2.2, 10.4] },
  { id: 'hall', name: 'Hall de entrada', rect: [4.5, 9.8, 5.7, 11.5], spawn: [5.25, 11.1], look: [5.2, 4] },
  { id: 'corredor', name: 'Corredor', rect: [4.5, 3.8, 5.7, 9.8], spawn: [5.25, 9.2], look: [5.2, 4.2] },
  { id: 'sala', name: 'Sala de estar', rect: [5.7, 8.0, 12, 11.5], spawn: [11.2, 10.9], look: [6.0, 8.8] },
  { id: 'jantar', name: 'Sala de jantar', rect: [5.7, 6.0, 12, 8.0], spawn: [10.7, 7.1], look: [7.4, 7.1] },
  { id: 'cozinha', name: 'Cozinha', rect: [7.7, 2.5, 12, 6.0], spawn: [10.9, 6.6], look: [9.6, 3.0] },
  { id: 'varanda', name: 'Varanda / Lavandaria', rect: [7.7, 0, 12, 2.5], spawn: [8.5, 1.5], look: [11.5, 0.6] },
  { id: 'q1', name: 'Quarto 1 (suíte)', rect: [0, 0, 5.7, 3.8], spawn: [5.1, 1.2], look: [0.5, 2.1] },
  { id: 'bsuite', name: 'Banho da suíte', rect: [5.7, 0, 7.7, 2.5], spawn: [6.15, 1.1], look: [7.4, 1.0] },
  { id: 'q2', name: 'Quarto 2', rect: [0, 3.8, 4.5, 6.8], spawn: [3.9, 6.3], look: [1.4, 4.5] },
  { id: 'q3', name: 'Quarto 3', rect: [0, 6.8, 4.5, 9.8], spawn: [3.9, 7.3], look: [1.4, 9.2] },
  { id: 'bsocial', name: 'Banho social', rect: [5.7, 2.5, 7.7, 6.0], spawn: [6.15, 4.6], look: [7.3, 3.2] },
];

export const LOT = { x1: -1.5, y1: -2.5, x2: 13.5, y2: 17 };
// Colisões (círculo do corpo contra caixas). Um movimento só é recusado se AUMENTAR a sobreposição:
// assim, se a personagem ficar encostada (1 cm dentro de um móvel por arredondamentos ou correcções),
// continua a poder deslizar ao longo dele ou afastar-se — nunca fica presa.
export function penetration(colliders, x, z, r) {
  let p = 0;
  for (const c of colliders) {
    const cx = Math.max(c.minX, Math.min(x, c.maxX)), cz = Math.max(c.minZ, Math.min(z, c.maxZ));
    const d = r - Math.hypot(x - cx, z - cz);
    if (d > p) p = d;
  }
  return p;
}
export function moveBlocked(colliders, x0, z0, x1, z1, r) {
  const p1 = penetration(colliders, x1, z1, r);
  if (p1 <= 0) return false;
  return p1 > penetration(colliders, x0, z0, r) + 1e-6;
}

export function buildHouse(M) {
  const root = new THREE.Group();
  const buckets = {}; // grupo -> Map(material -> geometrias)
  const colliders = [];
  const lights = { interior: [], exterior: [] };
  const groups = {};
  for (const g of ['struct', 'upper', 'ceiling', 'roof', 'furn', 'ext']) {
    groups[g] = new THREE.Group(); groups[g].name = g; root.add(groups[g]);
  }

  const push = (geo, mat, group) => {
    const b = (buckets[group] ||= new Map());
    if (!b.has(mat)) b.set(mat, []);
    b.get(mat).push(geo);
  };

  // Caixa com UVs à escala real (tile = metros por repetição de textura)
  function scaledBox(w, h, d, tile) {
    const g = new THREE.BoxGeometry(w, h, d);
    const uv = g.attributes.uv;
    const dims = [[d, h], [d, h], [w, d], [w, d], [w, h], [w, h]];
    for (let f = 0; f < 6; f++) for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, uv.getX(k) * dims[f][0] / tile, uv.getY(k) * dims[f][1] / tile);
    }
    return g;
  }

  // Caixa definida em coordenadas da planta
  function box(x1, y1, x2, y2, z0, z1, mat, group = 'furn', { collide = false, tile = 1.2 } = {}) {
    if (group === 'furn' && z1 > 1.9 && z0 < CUT) { box(x1, y1, x2, y2, CUT, z1, mat, 'upper', { tile }); z1 = CUT; }
    const [ax, bx] = x1 < x2 ? [x1, x2] : [x2, x1];
    const [ay, by] = y1 < y2 ? [y1, y2] : [y2, y1];
    const w = bx - ax, d = by - ay, h = z1 - z0;
    if (w <= 0.001 || d <= 0.001 || h <= 0.001) return;
    const g = scaledBox(w, h, d, tile);
    g.translate((ax + bx) / 2 - 6, (z0 + z1) / 2, (ay + by) / 2 - 7);
    push(g, mat, group);
    if (collide) addCollider(ax, ay, bx, by);
  }
  function addCollider(ax, ay, bx, by) {
    colliders.push({ minX: ax - 6, maxX: bx - 6, minZ: ay - 7, maxZ: by - 7 });
  }
  // Caixa dividida no plano de corte (parte baixa fica sempre, parte alta desaparece no cutaway)
  function splitBox(x1, y1, x2, y2, z0, z1, mat) {
    if (z0 < CUT) box(x1, y1, x2, y2, z0, Math.min(z1, CUT), mat, 'struct');
    if (z1 > CUT) box(x1, y1, x2, y2, Math.max(z0, CUT), z1, mat, 'upper');
  }
  function cyl(x, y, z0, z1, r, mat, group = 'furn', { r2 = r, seg = 16, collide = false } = {}) {
    const g = new THREE.CylinderGeometry(r2, r, z1 - z0, seg);
    g.translate(x - 6, (z0 + z1) / 2, y - 7);
    push(g, mat, group);
    if (collide) addCollider(x - r, y - r, x + r, y + r);
  }
  function geo(g, mat, group, pos, rot = [0, 0, 0], scl = [1, 1, 1]) {
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(pos[0] - 6, pos[2], pos[1] - 7),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
      new THREE.Vector3(...scl));
    g.applyMatrix4(m);
    push(g, mat, group);
  }
  function floor(x1, y1, x2, y2, mat, z = 0.004, tile = 1.2, group = 'struct') {
    const w = x2 - x1, d = y2 - y1;
    const g = new THREE.PlaneGeometry(w, d);
    const uv = g.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w + x1) / tile, (uv.getY(i) * d - y2) / tile);
    g.rotateX(-Math.PI / 2);
    g.translate((x1 + x2) / 2 - 6, z, (y1 + y2) / 2 - 7);
    push(g, mat, group);
  }
  function ceilingPlane(x1, y1, x2, y2, z, mat = M.ceiling) {
    const g = new THREE.PlaneGeometry(x2 - x1, y2 - y1);
    g.rotateX(Math.PI / 2);
    g.translate((x1 + x2) / 2 - 6, z, (y1 + y2) / 2 - 7);
    push(g, mat, 'ceiling');
  }

  // ---------- PAREDES ----------
  // w: {a:[x,y], b:[x,y], t, inMat, outMat, outSide:+1/-1 (lado exterior em relação ao eixo), ops:[{s,e,sill,h,kind,swing}]}
  function wall(w) {
    const horiz = w.a[1] === w.b[1];
    const c = horiz ? w.a[1] : w.a[0];
    const s0 = Math.min(horiz ? w.a[0] : w.a[1], horiz ? w.b[0] : w.b[1]);
    const s1 = Math.max(horiz ? w.a[0] : w.a[1], horiz ? w.b[0] : w.b[1]);
    const t = w.t;
    const ops = (w.ops || []).slice().sort((p, q) => p.s - q.s);
    // retângulo ao longo do eixo [a,b] com espessura [o0,o1] relativa ao eixo
    const rect = (a, b, o0, o1, z0, z1, mat, split = true) => {
      const r = horiz ? [a, c + o0, b, c + o1] : [c + o0, a, c + o1, b];
      if (split) splitBox(r[0], r[1], r[2], r[3], z0, z1, mat);
      else box(r[0], r[1], r[2], r[3], z0, z1, mat, 'struct');
    };
    const slab = (a, b, z0, z1) => {
      if (w.outMat) {
        const sgn = w.outSide;
        rect(a, b, sgn > 0 ? 0 : -t / 2, sgn > 0 ? t / 2 : 0, z0, z1, w.outMat);
        rect(a, b, sgn > 0 ? -t / 2 : 0, sgn > 0 ? 0 : t / 2, z0, z1, w.inMat);
      } else rect(a, b, -t / 2, t / 2, z0, z1, w.inMat);
    };
    const collide = (a, b) => {
      if (horiz) addCollider(a, c - t / 2, b, c + t / 2); else addCollider(c - t / 2, a, c + t / 2, b);
    };
    const ext = t / 2; // prolongar nas pontas para fechar cantos
    let cur = s0 - ext;
    const top = w.top ?? H;
    for (const o of ops) {
      if (o.s > cur) { slab(cur, o.s, 0, top); collide(cur, o.s); }
      const sill = o.sill || 0, oh = o.h;
      if (sill > 0) slab(o.s, o.e, 0, sill);
      if (sill + oh < top) slab(o.s, o.e, sill + oh, top);
      const L = o.e - o.s;
      if (o.kind === 'window' || o.kind === 'glassdoor') {
        if (o.kind === 'window') collide(o.s, o.e);
        // caixilho em alumínio
        const fr = 0.05;
        rect(o.s, o.s + fr, -0.04, 0.04, sill, sill + oh, M.alu);
        rect(o.e - fr, o.e, -0.04, 0.04, sill, sill + oh, M.alu);
        rect(o.s, o.e, -0.04, 0.04, sill, sill + fr, M.alu);
        rect(o.s, o.e, -0.04, 0.04, sill + oh - fr, sill + oh, M.alu);
        if (o.kind === 'glassdoor') {
          const mid = o.s + L / 2;
          rect(mid - 0.03, mid + 0.03, -0.04, 0.04, sill, sill + oh, M.alu);
          rect(o.s + fr, mid, -0.012, 0.012, sill + fr, sill + oh - fr, M.glass);
          // folha deslizante aberta por trás da fixa
          rect(o.s + fr + 0.1, mid - 0.05, -0.07, -0.046, sill + fr, sill + oh - fr, M.glass);
          collide(o.s, mid);
        } else {
          if (L > 1.6) rect(o.s + L / 2 - 0.025, o.s + L / 2 + 0.025, -0.035, 0.035, sill, sill + oh, M.alu);
          rect(o.s + fr, o.e - fr, -0.01, 0.01, sill + fr, sill + oh - fr, M.glass);
          // peitoril
          if (sill > 0.05) rect(o.s - 0.05, o.e + 0.05, -t / 2 - 0.03, t / 2 + 0.03, sill - 0.03, sill, M.white, false);
        }
      } else if (o.kind === 'door') {
        const jamb = o.mat || M.white;
        rect(o.s, o.s + 0.04, -t / 2 - 0.01, t / 2 + 0.01, 0, oh, jamb);
        rect(o.e - 0.04, o.e, -t / 2 - 0.01, t / 2 + 0.01, 0, oh, jamb);
        rect(o.s, o.e, -t / 2 - 0.01, t / 2 + 0.01, oh - 0.04, oh, jamb);
        // folha aberta a 90º (perpendicular à parede)
        const sw = o.swing || 1, lw = L - 0.08;
        const hinge = o.hingeEnd ? o.e - 0.04 : o.s + 0.04;
        const leaf = o.hingeEnd ? [hinge - 0.045, hinge] : [hinge, hinge + 0.045];
        const off = [sw > 0 ? t / 2 : -t / 2 - lw, sw > 0 ? t / 2 + lw : -t / 2];
        if (horiz) box(leaf[0], c + off[0], leaf[1], c + off[1], 0.01, oh - 0.05, o.leafMat || M.door, 'upper');
        else box(c + off[0], leaf[0], c + off[1], leaf[1], 0.01, oh - 0.05, o.leafMat || M.door, 'upper');
        // puxador
        const hp = o.hingeEnd ? hinge - 0.03 : hinge + 0.06;
        const hz = sw > 0 ? t / 2 + lw - 0.1 : -t / 2 - lw + 0.1;
        if (horiz) box(hp - 0.04, c + hz - 0.01, hp + 0.04, c + hz + 0.01, 0.9, o.tall ? 1.9 : 1.08, M.chrome, 'upper');
        else box(c + hz - 0.01, hp - 0.04, c + hz + 0.01, hp + 0.04, 0.9, o.tall ? 1.9 : 1.08, M.chrome, 'upper');
      }
      cur = o.e;
    }
    if (s1 + ext > cur) { slab(cur, s1 + ext, 0, top); collide(cur, s1 + ext); }
  }

  const E = 0.2, I = 0.15;
  const D = (s, e, x = {}) => ({ s, e, h: 2.1, kind: 'door', ...x });
  const Wn = (s, e, sill, h) => ({ s, e, sill, h, kind: 'window' });

  // Exteriores
  wall({ a: [0, 0], b: [12, 0], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: -1,
    ops: [Wn(1.6, 3.4, 1.0, 1.3), Wn(6.2, 7.2, 1.7, 0.6), Wn(8.6, 11.0, 1.0, 1.3)] });
  wall({ a: [0, 0], b: [0, 9.8], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: -1,
    ops: [Wn(4.6, 6.0, 1.0, 1.3), Wn(7.6, 9.0, 1.0, 1.3)] });
  wall({ a: [0, 9.8], b: [0, 14], t: E, inMat: M.wallOut, outMat: M.wallOut, outSide: -1, top: 2.75 });
  wall({ a: [12, 0], b: [12, 11.5], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: 1,
    ops: [D(1.2, 2.1, { swing: -1 }), Wn(3.4, 5.0, 1.1, 1.0), Wn(7.0, 10.5, 0.4, 2.0)] });
  wall({ a: [5.7, 11.5], b: [12, 11.5], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: 1,
    ops: [{ s: 7.0, e: 10.0, sill: 0, h: 2.4, kind: 'glassdoor' }] });
  wall({ a: [4.5, 11.5], b: [5.7, 11.5], t: E, inMat: M.wallIn, outMat: M.stone, outSide: 1,
    ops: [D(4.6, 5.6, { h: 2.4, swing: -1, tall: true, leafMat: M.door, mat: M.walnut })] });
  wall({ a: [4.5, 9.8], b: [4.5, 11.5], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: -1,
    ops: [D(10.25, 11.05, { swing: -1, hingeEnd: true })] });
  wall({ a: [4.5, 11.5], b: [4.5, 14], t: E, inMat: M.wallOut, outMat: M.stone, outSide: 1, top: 2.75 });
  wall({ a: [0, 9.8], b: [4.5, 9.8], t: E, inMat: M.wallIn, outMat: M.wallOut, outSide: 1 });

  // Interiores
  wall({ a: [5.7, 0], b: [5.7, 3.8], t: I, inMat: M.wallIn, ops: [D(0.6, 1.4, { swing: 1 })] });
  wall({ a: [5.7, 3.8], b: [5.7, 11.5], t: I, inMat: M.wallIn,
    ops: [D(4.2, 5.0, { swing: 1 }), D(6.6, 7.6, { swing: 1 }), { s: 9.9, e: 11.3, h: 2.4, kind: 'opening' }] });
  wall({ a: [0, 3.8], b: [5.7, 3.8], t: I, inMat: M.wallIn, ops: [D(4.7, 5.5, { swing: -1, hingeEnd: true })] });
  wall({ a: [4.5, 3.8], b: [4.5, 9.8], t: I, inMat: M.wallIn, ops: [D(5.8, 6.6, { swing: -1 }), D(7.0, 7.8, { swing: -1, hingeEnd: true })] });
  wall({ a: [0, 6.8], b: [4.5, 6.8], t: I, inMat: M.wallIn });
  wall({ a: [5.7, 2.5], b: [7.7, 2.5], t: I, inMat: M.wallIn });
  wall({ a: [7.7, 2.5], b: [12, 2.5], t: I, inMat: M.wallIn, ops: [D(8.0, 8.9, { swing: -1 })] });
  wall({ a: [7.7, 0], b: [7.7, 6.0], t: I, inMat: M.wallIn });
  wall({ a: [5.7, 6.0], b: [7.7, 6.0], t: I, inMat: M.wallIn });

  // ---------- PAVIMENTOS ----------
  floor(4.5, 3.8, 5.7, 11.5, M.floor);
  floor(5.7, 6.0, 12, 11.5, M.floor);
  floor(7.7, 2.5, 12, 6.0, M.floor);
  floor(0, 0, 5.7, 3.8, M.floorWood, 0.004, 2.0);
  floor(0, 3.8, 4.5, 9.8, M.floorWood, 0.004, 2.0);
  floor(5.7, 0, 7.7, 6.0, M.floorWet);
  floor(7.7, 0, 12, 2.5, M.floorWet);
  floor(0, 9.8, 4.5, 14.6, M.floorGarage);
  // soleiras exteriores
  box(4.4, 11.6, 5.8, 12.0, 0, 0.02, M.counter, 'ext');

  // ---------- TECTOS ----------
  ceilingPlane(-0.1, -0.1, 12.1, 11.6, H);
  ceilingPlane(-0.1, 9.8, 4.6, 14.6, 2.73, M.ceiling);
  // sanca com LED na sala
  const sx1 = 5.78, sx2 = 11.9, sy1 = 6.08, sy2 = 11.4, bw = 0.45, cz = 2.6;
  box(sx1, sy1, sx2, sy1 + bw, cz, H, M.ceiling, 'ceiling');
  box(sx1, sy2 - bw, sx2, sy2, cz, H, M.ceiling, 'ceiling');
  box(sx1, sy1 + bw, sx1 + bw, sy2 - bw, cz, H, M.ceiling, 'ceiling');
  box(sx2 - bw, sy1 + bw, sx2, sy2 - bw, cz, H, M.ceiling, 'ceiling');
  box(sx1 + bw, sy1 + bw, sx2 - bw, sy1 + bw + 0.02, cz, cz + 0.03, M.ledStrip, 'ceiling');
  box(sx1 + bw, sy2 - bw - 0.02, sx2 - bw, sy2 - bw, cz, cz + 0.03, M.ledStrip, 'ceiling');
  box(sx1 + bw, sy1 + bw, sx1 + bw + 0.02, sy2 - bw, cz, cz + 0.03, M.ledStrip, 'ceiling');
  box(sx2 - bw - 0.02, sy1 + bw, sx2 - bw, sy2 - bw, cz, cz + 0.03, M.ledStrip, 'ceiling');
  // focos embutidos
  const spot = (x, y, z = H - 0.005) => {
    const g = new THREE.CircleGeometry(0.06, 16); g.rotateX(Math.PI / 2); g.translate(x - 6, z, y - 7);
    push(g, M.lampWarm, 'ceiling');
  };
  for (const [x, y] of [[1.5, 1.2], [4.2, 1.2], [1.5, 3.0], [4.2, 3.0], [1.5, 5.3], [3.3, 5.3], [1.5, 8.3], [3.3, 8.3],
    [5.1, 4.5], [5.1, 6.4], [5.1, 8.2], [5.1, 10.4], [6.7, 1.2], [6.7, 4.2], [8.6, 3.4], [10.2, 3.4], [11.2, 4.6],
    [8.6, 1.2], [10.8, 1.2], [1.2, 11], [3.3, 11], [1.2, 13.2], [3.3, 13.2]]) spot(x, y, y > 9.8 && x < 4.5 ? 2.725 : H - 0.005);
  for (const [x, y] of [[7.2, 9.3], [9.2, 9.3], [10.9, 9.3], [7.2, 10.8], [10.9, 10.8]]) spot(x, y, cz - 0.003);

  // ---------- COBERTURA ----------
  box(-0.1, -0.1, 12.1, 11.6, H, 3.05, M.roof, 'roof', { tile: 3 });
  // platibanda
  const pz0 = 3.05, pz1 = 3.5;
  box(-0.1, -0.1, 12.1, 0.05, pz0, pz1, M.wallOut, 'roof');
  box(-0.1, -0.1, 0.05, 9.8, pz0, pz1, M.wallOut, 'roof');
  box(11.95, -0.1, 12.1, 11.6, pz0, pz1, M.wallOut, 'roof');
  box(4.5, 11.45, 12.1, 11.6, pz0, pz1, M.wallOut, 'roof');
  // faixa escura (volume da sala, como na fachada)
  box(5.7, 11.6, 12.15, 11.66, 2.55, 3.5, M.accent, 'roof');
  box(12.1, 6.0, 12.16, 11.66, 2.55, 3.5, M.accent, 'roof');
  // volume de pedra na entrada
  box(4.35, 9.7, 5.85, 11.75, H, 4.1, M.stone, 'roof', { tile: 1.6 });
  // laje da garagem (mais baixa, cinza escuro)
  box(-0.15, 9.7, 4.6, 14.6, 2.73, 3.0, M.accent, 'roof');
  // pala sobre a porta principal
  box(4.6, 11.6, 7.0, 12.8, 2.72, 2.92, M.white, 'roof');

  // ---------- MOBILIÁRIO ----------
  furnish();
  // ---------- EXTERIOR ----------
  exterior();

  // ---------- Fundir geometrias por material (menos draw calls → rápido no telemóvel) ----------
  for (const [gname, map] of Object.entries(buckets)) {
    for (const [mat, list] of map) {
      const merged = mergeGeometries(list, false);
      list.forEach((g) => g.dispose());
      const mesh = new THREE.Mesh(merged, mat);
      const transparent = mat.transparent || mat.userData.lamp;
      mesh.castShadow = !transparent && gname !== 'ceiling';
      mesh.receiveShadow = !transparent;
      groups[gname].add(mesh);
    }
  }

  // ---------- LUZES ----------
  const pl = (x, y, z, color, dist, arr) => {
    const l = new THREE.PointLight(color, 0, dist, 2);
    const [wx, wz] = toW(x, y); l.position.set(wx, z, wz); root.add(l); arr.push(l);
  };
  pl(8.8, 9.6, 2.4, '#ffd7a8', 9, lights.interior);
  pl(8.7, 7.1, 2.2, '#ffd7a8', 7, lights.interior);
  pl(9.8, 4.2, 2.5, '#fff0dc', 7, lights.interior);
  pl(2.8, 1.9, 2.5, '#ffd7a8', 7, lights.interior);
  pl(5.1, 7.5, 2.5, '#ffe3c0', 8, lights.interior);
  pl(5.2, 13.0, 2.4, '#ffc98a', 9, lights.exterior);

  return { root, groups, colliders, lights };

  // =====================================================================
  function bed(x1, y1, x2, y2, headSide, w = 1.6) {
    // cama orientada pela cabeceira: 'n' (y1), 's' (y2), 'w' (x1)
    box(x1, y1, x2, y2, 0.08, 0.3, M.walnut, 'furn', { collide: true });
    const inset = 0.04;
    box(x1 + inset, y1 + inset, x2 - inset, y2 - inset, 0.3, 0.52, M.linen);
    // manta nos pés
    if (headSide === 'w') box(x2 - 0.6, y1 + 0.02, x2 - 0.02, y2 - 0.02, 0.52, 0.56, M.throw);
    if (headSide === 'n') box(x1 + 0.02, y2 - 0.6, x2 - 0.02, y2 - 0.02, 0.52, 0.56, M.throw);
    if (headSide === 's') box(x1 + 0.02, y1 + 0.02, x2 - 0.02, y1 + 0.6, 0.52, 0.56, M.throw);
    // almofadas
    const n = w > 1.5 ? 2 : 1;
    for (let i = 0; i < n; i++) {
      if (headSide === 'w') { const yy = y1 + (y2 - y1) * (i + 0.5) / n; box(x1 + 0.1, yy - 0.33, x1 + 0.45, yy + 0.33, 0.52, 0.66, M.white); }
      if (headSide === 'n') { const xx = x1 + (x2 - x1) * (i + 0.5) / n; box(xx - 0.33, y1 + 0.1, xx + 0.33, y1 + 0.45, 0.52, 0.66, M.white); }
      if (headSide === 's') { const xx = x1 + (x2 - x1) * (i + 0.5) / n; box(xx - 0.33, y2 - 0.45, xx + 0.33, y2 - 0.1, 0.52, 0.66, M.white); }
    }
  }
  function nightstand(x, y) {
    box(x - 0.22, y - 0.2, x + 0.22, y + 0.2, 0, 0.5, M.oak, 'furn', { collide: true });
    cyl(x, y, 0.5, 0.78, 0.03, M.gold);
    cyl(x, y, 0.78, 0.98, 0.14, M.lampWarm, 'furn', { r2: 0.1 });
  }
  function wardrobe(x1, y1, x2, y2) {
    box(x1, y1, x2, y2, 0, 2.4, M.oak, 'furn', { collide: true, tile: 2.4 });
    const horiz = (x2 - x1) > (y2 - y1);
    const n = Math.round((horiz ? x2 - x1 : y2 - y1) / 0.6);
    for (let i = 1; i < n; i++) {
      if (horiz) { const xx = x1 + (x2 - x1) * i / n; const yy = y1 < 5 && y2 - y1 < 1 && y1 > 3 ? y1 : y1; box(xx - 0.005, yy - 0.01, xx + 0.005, y2 + 0.01, 0.05, 2.35, M.black); }
      else { const yy = y1 + (y2 - y1) * i / n; box(x1 - 0.01, yy - 0.005, x2 + 0.01, yy + 0.005, 0.05, 2.35, M.black); }
    }
  }
  function plant(x, y, s = 1, big = false) {
    cyl(x, y, 0, 0.45 * s, 0.2 * s, M.pot, 'furn', { r2: 0.24 * s, collide: true });
    cyl(x, y, 0.44 * s, 0.46 * s, 0.22 * s, M.soil);
    const leaves = big ? 7 : 5;
    for (let i = 0; i < leaves; i++) {
      const a = (i / leaves) * Math.PI * 2;
      const g = new THREE.SphereGeometry(0.22 * s, 8, 6);
      geo(g, i % 2 ? M.leaf : M.leafDark, 'furn', [x + Math.cos(a) * 0.15 * s, y + Math.sin(a) * 0.15 * s, (0.75 + (i % 3) * 0.18) * s * (big ? 1.4 : 1)], [0, a, 0.3], [1, 1.5, 0.6]);
    }
  }
  function chair(x, y, face) {
    // face: direção para onde a pessoa olha ('n'=-y,'s'=+y)
    box(x - 0.22, y - 0.22, x + 0.22, y + 0.22, 0.44, 0.5, M.sofa);
    for (const [dx, dy] of [[-0.19, -0.19], [0.19, -0.19], [-0.19, 0.19], [0.19, 0.19]]) box(x + dx - 0.015, y + dy - 0.015, x + dx + 0.015, y + dy + 0.015, 0, 0.44, M.black);
    const by = face === 's' ? y - 0.22 : y + 0.18;
    box(x - 0.22, by, x + 0.22, by + 0.04, 0.5, 0.92, M.sofa);
    addCollider(x - 0.22, y - 0.22, x + 0.22, y + 0.22);
  }
  function toilet(x, y, face) {
    // encostada à parede; face = 'w' (olha para -x) ou 'n' (-y) ou 's'
    if (face === 'w') { box(x - 0.2, y - 0.19, x + 0.2, y + 0.19, 0, 0.4, M.ceramic, 'furn', { collide: true }); box(x + 0.1, y - 0.2, x + 0.25, y + 0.2, 0.4, 0.75, M.ceramic); }
    else { box(x - 0.19, y - 0.2, x + 0.19, y + 0.2, 0, 0.4, M.ceramic, 'furn', { collide: true }); box(x - 0.2, face === 'n' ? y + 0.1 : y - 0.25, x + 0.2, face === 'n' ? y + 0.25 : y - 0.1, 0.4, 0.75, M.ceramic); }
  }

  function furnish() {
    // ---- Quarto 1 (suíte)
    box(0.1, 0.55, 0.16, 3.25, 0, 1.25, M.walnut);                // painel cabeceira
    bed(0.16, 1.0, 2.25, 2.8, 'w', 1.8);
    nightstand(0.4, 0.75); nightstand(0.4, 3.05);
    box(1.0, 0.7, 3.3, 3.1, 0.004, 0.014, M.rug);
    wardrobe(2.6, 3.12, 4.5, 3.72);
    box(4.65, 2.0, 5.35, 2.7, 0.0, 0.42, M.sofa, 'furn', { collide: true });
    box(5.25, 2.0, 5.35, 2.7, 0.42, 0.85, M.sofa);
    plant(3.85, 0.4, 1.0, true);
    box(4.2, 0.1, 5.5, 0.55, 0, 0.75, M.oak, 'furn', { collide: true }); // cómoda/secretária
    box(4.5, 0.11, 5.2, 0.14, 1.1, 1.8, M.mirror);
    // ---- Quarto 2
    box(0.9, 3.88, 3.5, 3.94, 0, 1.15, M.walnut);
    bed(1.4, 3.94, 3.0, 5.95, 'n', 1.6);
    nightstand(1.1, 4.15); nightstand(3.3, 4.15);
    wardrobe(0.3, 6.15, 2.6, 6.72);
    box(0.12, 4.7, 0.62, 5.9, 0, 0.75, M.white, 'furn', { collide: true }); // secretária
    chair(0.95, 5.3, 'w');
    box(1.2, 4.6, 3.3, 6.05, 0.004, 0.014, M.rug);
    // ---- Quarto 3
    box(0.9, 9.66, 3.5, 9.72, 0, 1.15, M.walnut);
    bed(1.4, 7.7, 3.0, 9.72, 's', 1.6);
    nightstand(1.1, 9.45); nightstand(3.3, 9.45);
    wardrobe(0.3, 6.88, 2.6, 7.45);
    box(0.12, 7.9, 0.62, 9.0, 0, 0.75, M.white, 'furn', { collide: true });
    plant(3.95, 9.4, 0.8);
    // ---- Hall / corredor
    box(4.58, 8.5, 4.82, 9.6, 0.7, 0.9, M.walnut, 'furn', { collide: true });
    box(4.6, 8.55, 4.8, 9.55, 0.0, 0.05, M.black);
    { const g = new THREE.CylinderGeometry(0.42, 0.42, 0.02, 40); g.rotateZ(Math.PI / 2); geo(g, M.mirror, 'furn', [4.59, 9.05, 1.65]);
      const r = new THREE.TorusGeometry(0.43, 0.015, 8, 48); r.rotateY(Math.PI / 2); geo(r, M.gold, 'furn', [4.6, 9.05, 1.65]); }
    plant(5.35, 4.15, 0.75);
    // ---- Sala de estar
    box(5.775, 7.9, 5.83, 9.8, 0, 2.6, M.walnut);   // painel ripado
    for (let y = 7.95; y < 9.78; y += 0.09) box(5.83, y, 5.86, y + 0.045, 0, 2.6, M.walnut);
    box(5.86, 8.1, 6.3, 9.6, 0.15, 0.55, M.darkCab, 'furn', { collide: true });
    box(5.88, 8.25, 5.93, 9.45, 1.0, 1.85, M.screen);
    box(6.6, 8.3, 9.9, 10.6, 0.004, 0.016, M.rug);
    // sofá em L (costas para a janela lateral)
    box(9.0, 8.5, 9.9, 10.6, 0.1, 0.45, M.sofa, 'furn', { collide: true });
    box(9.65, 8.5, 9.9, 10.6, 0.45, 0.85, M.sofa);
    box(9.0, 8.5, 9.9, 8.75, 0.45, 0.65, M.sofa);
    box(7.7, 10.0, 9.0, 10.6, 0.1, 0.45, M.sofa, 'furn', { collide: true });
    box(7.7, 10.35, 9.0, 10.6, 0.45, 0.85, M.sofa);
    for (const y of [8.9, 9.5, 10.1]) box(9.1, y, 9.6, y + 0.45, 0.45, 0.6, M.linen);
    box(7.2, 8.9, 8.5, 9.7, 0.0, 0.38, M.walnut, 'furn', { collide: true });
    box(7.3, 9.0, 8.4, 9.6, 0.38, 0.4, M.counter);
    cyl(9.6, 10.95, 0, 0.02, 0.15, M.black); cyl(9.6, 10.95, 0, 1.55, 0.012, M.black); cyl(9.6, 10.95, 1.45, 1.7, 0.18, M.lampWarm, 'furn', { r2: 0.12 });
    plant(11.55, 11.0, 1.3, true);
    // ---- Sala de jantar
    box(7.6, 6.6, 9.8, 7.6, 0.72, 0.77, M.walnut, 'furn', { collide: true });
    box(7.8, 6.95, 9.6, 7.25, 0, 0.72, M.black);
    for (const x of [7.95, 8.7, 9.45]) { chair(x, 6.3, 's'); chair(x, 7.9, 'n'); }
    box(7.4, 6.3, 10.0, 7.9, 0.004, 0.014, M.rug);
    for (const x of [8.2, 8.7, 9.2]) { cyl(x, 7.1, 1.55, H, 0.004, M.black); cyl(x, 7.1, 1.35, 1.55, 0.13, M.black, 'furn', { r2: 0.02 }); cyl(x, 7.1, 1.34, 1.36, 0.1, M.lampWarm); }
    box(11.45, 6.15, 11.9, 6.95, 0, 0.8, M.walnut, 'furn', { collide: true }); // aparador
    // ---- Cozinha
    box(11.3, 2.6, 11.9, 5.95, 0, 0.88, M.darkCab, 'furn', { collide: true });
    box(11.28, 2.58, 11.92, 5.97, 0.88, 0.92, M.counter);
    box(9.0, 2.58, 11.3, 3.18, 0, 0.88, M.darkCab, 'furn', { collide: true });
    box(8.98, 2.58, 11.3, 3.2, 0.88, 0.92, M.counter);
    box(9.0, 2.58, 11.9, 2.92, 1.5, 2.3, M.white);           // armários superiores
    box(9.0, 2.575, 11.9, 2.59, 0.92, 1.5, M.tileWall);
    box(11.885, 2.6, 11.9, 5.95, 0.92, 1.1, M.tileWall);
    box(9.7, 2.7, 10.4, 3.1, 0.92, 0.935, M.black);            // placa
    box(9.65, 2.6, 10.45, 3.05, 1.45, 1.5, M.chrome);         // exaustor
    box(11.45, 3.9, 11.8, 4.5, 0.86, 0.925, M.chrome);        // lava-loiça
    box(7.78, 3.3, 8.45, 4.25, 0, 2.05, M.chrome, 'furn', { collide: true }); // frigorífico
    box(7.78, 4.25, 8.45, 5.0, 0, 2.3, M.darkCab, 'furn', { collide: true }); // coluna forno
    box(8.45, 4.45, 8.47, 4.8, 1.0, 1.45, M.black);
    box(8.8, 4.4, 10.6, 5.3, 0, 0.88, M.walnut, 'furn', { collide: true }); // ilha
    box(8.75, 4.35, 10.65, 5.42, 0.88, 0.93, M.counter);
    for (const x of [9.15, 9.7, 10.25]) { cyl(x, 5.62, 0, 0.65, 0.025, M.black); cyl(x, 5.62, 0.65, 0.7, 0.19, M.oak); addCollider(x - 0.18, 5.45, x + 0.18, 5.8); }
    for (const x of [9.2, 9.7, 10.2]) { cyl(x, 4.85, 1.65, H, 0.004, M.black); cyl(x, 4.85, 1.45, 1.65, 0.09, M.lampWarm, 'furn', { r2: 0.05 }); }
    // ---- Varanda / lavandaria
    box(11.15, 0.12, 11.85, 0.78, 0, 0.88, M.white, 'furn', { collide: true });
    cyl(11.5, 0.8, 0.35, 0.37, 0.2, M.glass);
    box(10.35, 0.12, 11.05, 0.7, 0.0, 0.85, M.white, 'furn', { collide: true });
    box(8.0, 0.12, 9.6, 0.45, 1.6, 1.63, M.oak);
    plant(9.9, 2.15, 0.7);
    // ---- Banho da suíte
    box(6.7, 0.1, 7.62, 1.2, 0, 0.04, M.white);
    box(6.68, 1.18, 7.62, 1.22, 0.04, 2.1, M.showerGlass, 'furn', { collide: true });
    box(6.66, 0.1, 6.7, 0.75, 0.04, 2.1, M.showerGlass);
    box(7.6, 0.1, 7.625, 1.2, 0, 2.4, M.tileWall); box(6.7, 0.1, 7.62, 0.125, 0, 2.4, M.tileWall);
    cyl(7.15, 0.65, 2.1, 2.12, 0.12, M.chrome);
    toilet(7.4, 1.85, 'w');
    box(5.9, 2.0, 6.9, 2.42, 0.5, 0.85, M.walnut, 'furn', { collide: true });
    box(5.88, 1.98, 6.92, 2.425, 0.85, 0.88, M.counter);
    cyl(6.4, 2.18, 0.88, 0.98, 0.18, M.ceramic, 'furn', { r2: 0.2 });
    box(5.95, 2.41, 6.85, 2.42, 1.1, 1.9, M.mirror);
    box(5.78, 2.42, 7.62, 2.425, 0, 2.4, M.tileWall);
    // ---- Banho social
    box(6.6, 2.58, 7.62, 3.7, 0, 0.04, M.white);
    box(6.58, 3.68, 7.62, 3.72, 0.04, 2.1, M.showerGlass, 'furn', { collide: true });
    box(7.6, 2.58, 7.625, 3.7, 0, 2.4, M.tileWall); box(6.6, 2.575, 7.62, 2.6, 0, 2.4, M.tileWall);
    cyl(7.1, 3.1, 2.1, 2.12, 0.12, M.chrome);
    toilet(7.4, 4.3, 'w');
    box(6.0, 5.5, 7.4, 5.92, 0.5, 0.85, M.walnut, 'furn', { collide: true });
    box(5.98, 5.48, 7.42, 5.925, 0.85, 0.88, M.counter);
    cyl(6.7, 5.7, 0.88, 0.98, 0.18, M.ceramic, 'furn', { r2: 0.2 });
    box(6.05, 5.91, 7.35, 5.92, 1.1, 1.9, M.mirror);
    box(5.78, 5.92, 7.62, 5.925, 0, 2.4, M.tileWall);
    plant(5.95, 3.0, 0.5);
    // ---- Garagem: automóvel
    car(2.25, 12.3);
    box(0.12, 10.2, 0.45, 12.0, 0, 2.0, M.darkCab, 'furn', { collide: true }); // armários garagem
  }

  function car(cx, cy) {
    const L = 4.5, W = 1.82;
    const y1 = cy - L / 2, y2 = cy + L / 2, x1 = cx - W / 2, x2 = cx + W / 2;
    box(x1, y1 + 0.1, x2, y2 - 0.05, 0.3, 0.78, M.carBody, 'furn', { collide: true });
    box(x1 + 0.03, y1, x2 - 0.03, y1 + 0.15, 0.35, 0.7, M.carBody);
    box(x1 + 0.12, y1 + 1.0, x2 - 0.12, y2 - 1.15, 0.78, 1.3, M.carGlass);
    box(x1 + 0.14, y1 + 1.15, x2 - 0.14, y2 - 1.3, 1.3, 1.36, M.carBody);
    box(x1 + 0.15, y2 - 0.07, x1 + 0.5, y2 - 0.03, 0.62, 0.7, M.lampWarm);
    box(x2 - 0.5, y2 - 0.07, x2 - 0.15, y2 - 0.03, 0.62, 0.7, M.lampWarm);
    for (const [x, y] of [[x1, y1 + 0.85], [x2, y1 + 0.85], [x1, y2 - 0.8], [x2, y2 - 0.8]]) {
      const g = new THREE.CylinderGeometry(0.33, 0.33, 0.24, 20); g.rotateZ(Math.PI / 2);
      geo(g, M.tire, 'furn', [x, y, 0.33]);
      const h = new THREE.CylinderGeometry(0.2, 0.2, 0.25, 12); h.rotateZ(Math.PI / 2);
      geo(h, M.chrome, 'furn', [x, y, 0.33]);
    }
  }

  function palm(x, y, h = 4.5) {
    cyl(x, y, 0, h, 0.13, M.trunk, 'ext', { r2: 0.09, seg: 8, collide: true });
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const g = new THREE.ConeGeometry(0.28, 2.2, 4);
      g.translate(0, 1.1, 0);
      g.scale(1, 1, 0.25);
      geo(g, i % 2 ? M.leaf : M.leafDark, 'ext', [x, y, h - 0.05], [0, -a, 1.05 + (i % 3) * 0.15], [1, 1, 1]);
    }
  }
  function shrub(x, y, s = 0.5) {
    const g = new THREE.SphereGeometry(s, 10, 8);
    geo(g, Math.random() > 0.5 ? M.leaf : M.leafDark, 'ext', [x, y, s * 0.7], [0, 0, 0], [1, 0.8, 1]);
  }
  function bollard(x, y) {
    box(x - 0.06, y - 0.06, x + 0.06, y + 0.06, 0, 0.55, M.alu, 'ext');
    box(x - 0.065, y - 0.065, x + 0.065, y + 0.065, 0.42, 0.52, M.lampWarm, 'ext');
  }
  function sconce(x1, y1, x2, y2, z) {
    box(x1, y1, x2, y2, z, z + 0.3, M.alu, 'ext');
    box(x1, y1, x2, y2, z - 0.02, z, M.lampWarm, 'ext');
    box(x1, y1, x2, y2, z + 0.3, z + 0.32, M.lampWarm, 'ext');
  }

  function exterior() {
    const L = LOT;
    // relva do lote e terreno envolvente
    floor(-30, -25, 42, 40, M.grass, -0.02, 3, 'ext');
    // passeio e rua
    floor(-30, 17.2, 42, 19.6, M.concrete, -0.005, 2, 'ext');
    floor(-30, 19.6, 42, 27, M.asphalt, -0.01, 4, 'ext');
    box(-30, 19.55, 42, 19.75, -0.02, 0.12, M.concrete, 'ext');
    // acesso automóvel (pavê)
    floor(0, 14.6, 4.5, 19.6, M.paver, 0.006, 1.4, 'ext');
    // caminho pedonal em placas
    for (let y = 16.6; y > 12.3; y -= 0.75) floor(4.7, y - 0.45, 5.7, y, M.counter, 0.012, 1.2, 'ext');
    floor(4.6, 11.6, 10.5, 12.5, M.paver, 0.008, 1.4, 'ext'); // alpendre
    for (let x = 6.0; x < 10.5; x += 0.0) { floor(x, 12.5, x + 1.0, 13.1, M.counter, 0.012, 1.2, 'ext'); x += 1.6; }
    // calçada perimetral
    floor(-1.5, -2.5, 13.5, -0.1, M.paver, 0.006, 1.4, 'ext');
    floor(12.1, -0.1, 13.5, 11.6, M.paver, 0.006, 1.4, 'ext');
    // muros do lote
    const mw = 0.15, mh = 2.0;
    const fence = (x1, y1, x2, y2, h = mh) => {
      box(x1, y1, x2, y2, 0, h, M.wallOut, 'ext', { collide: true, tile: 2 });
      box(x1 - 0.02, y1 - 0.02, x2 + 0.02, y2 + 0.02, h, h + 0.05, M.accent, 'ext');
    };
    fence(L.x1 - mw, L.y1 - mw, L.x2 + mw, L.y1);
    fence(L.x1 - mw, L.y1, L.x1, L.y2);
    fence(L.x2, L.y1, L.x2 + mw, L.y2);
    // frente: muro baixo + portões
    fence(L.x1 - mw, L.y2, 0, L.y2 + mw, 1.8);
    fence(5.8, L.y2, L.x2 + mw, L.y2 + mw, 1.1);
    box(4.5, L.y2, 4.62, L.y2 + mw, 0, 1.9, M.stone, 'ext', { collide: true });
    box(5.68, L.y2, 5.8, L.y2 + mw, 0, 1.9, M.stone, 'ext', { collide: true });
    // portão automóvel em ripado de alumínio (fechado)
    for (let x = 0.02; x < 4.45; x += 0.12) box(x, L.y2 + 0.04, x + 0.08, L.y2 + 0.1, 0.05, 1.8, M.alu, 'ext');
    box(0, L.y2 + 0.03, 4.5, L.y2 + 0.11, 1.78, 1.84, M.alu, 'ext');
    addCollider(0, L.y2, 4.5, L.y2 + mw);
    // portão pedonal (aberto para dentro)
    for (let y = L.y2 - 0.95; y < L.y2 - 0.05; y += 0.12) box(4.66, y, 4.72, y + 0.08, 0.05, 1.8, M.alu, 'ext');
    // vegetação
    palm(-0.8, 15.6, 5.2); palm(12.6, 15.8, 4.6); palm(12.8, -1.6, 5.5); palm(-0.8, -1.8, 4.8); palm(8.2, 15.9, 3.8);
    for (const [x, y, s] of [[6.3, 16.4, 0.45], [7.0, 16.5, 0.35], [10.5, 16.4, 0.5], [11.4, 16.5, 0.4], [12.9, 13.0, 0.5], [12.9, 12.0, 0.4],
      [11.2, 12.6, 0.45], [-1.0, 12.0, 0.45], [-1.0, 13.0, 0.4], [-1.0, 3.0, 0.4], [13.0, 5.0, 0.45],
      [13.0, 8.5, 0.4], [3.0, -2.0, 0.4], [9.0, -2.0, 0.45]]) shrub(x, y, s);
    // floreira junto à entrada (como na planta 2D)
    box(5.95, 13.3, 6.95, 14.1, 0, 0.35, M.stone, 'ext', { collide: true });
    shrub(6.25, 13.7, 0.3); shrub(6.65, 13.7, 0.28);
    // iluminação exterior
    for (const y of [16.2, 15.0, 12.9]) bollard(5.85, y);
    sconce(4.6, 12.4, 4.66, 12.55, 1.9);
    sconce(4.6, 13.6, 4.66, 13.75, 1.9);
    sconce(12.1, 11.62, 12.25, 11.68, 1.9);
    sconce(5.75, 11.62, 5.9, 11.68, 1.9);
    sconce(-0.16, 11.0, -0.1, 11.15, 1.9);
    // número da porta / caixa de correio no muro
    box(5.85, L.y2 - 0.02, 6.3, L.y2, 0.8, 1.05, M.alu, 'ext');
  }
}
