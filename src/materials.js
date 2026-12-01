import * as THREE from 'three';

// Texturas procedimentais (canvas) — sem ficheiros externos, carregamento rápido.
let maxAniso = 4;
export function setAnisotropy(a) { maxAniso = a; }

function rand(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function canvasTex(size, draw, { srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d');
  draw(g, size);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function noise(g, size, alpha, r, n = 9000, dark = true) {
  for (let i = 0; i < n; i++) {
    const v = Math.floor(r() * 255);
    g.fillStyle = dark ? `rgba(${v},${v},${v},${alpha})` : `rgba(255,255,255,${alpha * r()})`;
    g.fillRect(r() * size, r() * size, 1 + r() * 2, 1 + r() * 2);
  }
}

// Porcelanato 120x60 (imagem cobre 1,2 m x 1,2 m)
export function tileTexture(base = '#ddd4c6', grout = '#b9ae9e', seed = 3) {
  return canvasTex(1024, (g, s) => {
    const r = rand(seed);
    g.fillStyle = base; g.fillRect(0, 0, s, s);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 1; col++) {
        const x = col * s, y = row * s / 2;
        const l = 0.96 + r() * 0.08;
        g.fillStyle = `rgba(${l > 1 ? 255 : 0},${l > 1 ? 255 : 0},${l > 1 ? 255 : 0},${Math.abs(l - 1) * 0.6})`;
        g.fillRect(x, y, s, s / 2);
      }
    }
    // veios suaves
    g.globalAlpha = 0.07;
    for (let i = 0; i < 14; i++) {
      g.strokeStyle = r() > 0.5 ? '#9b8f7f' : '#ffffff';
      g.lineWidth = 1 + r() * 3;
      g.beginPath();
      let x = r() * s, y = r() * s;
      g.moveTo(x, y);
      for (let k = 0; k < 6; k++) { x += (r() - 0.3) * 200; y += (r() - 0.5) * 120; g.lineTo(x, y); }
      g.stroke();
    }
    g.globalAlpha = 1;
    noise(g, s, 0.035, r, 14000);
    g.fillStyle = grout;
    g.fillRect(0, 0, s, 3); g.fillRect(0, s / 2 - 1, s, 3); g.fillRect(0, 0, 3, s);
  });
}

export function marbleTexture(seed = 7) {
  return canvasTex(1024, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#f1efec'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 26; i++) {
      g.strokeStyle = `rgba(120,118,115,${0.08 + r() * 0.18})`;
      g.lineWidth = 0.6 + r() * 2.5;
      g.beginPath();
      let x = r() * s, y = 0;
      g.moveTo(x, y);
      while (y < s) { x += (r() - 0.5) * 70; y += 30 + r() * 50; g.lineTo(x, y); }
      g.stroke();
    }
    noise(g, s, 0.025, r, 9000);
    g.fillStyle = 'rgba(190,185,178,0.8)';
    g.fillRect(0, 0, s, 2); g.fillRect(0, 0, 2, s);
  });
}

export function woodTexture(base = [150, 108, 72], seed = 11, planks = 8) {
  return canvasTex(1024, (g, s) => {
    const r = rand(seed);
    const h = s / planks;
    for (let p = 0; p < planks; p++) {
      const k = 0.85 + r() * 0.3;
      const col = base.map((c) => Math.min(255, Math.floor(c * k)));
      g.fillStyle = `rgb(${col})`;
      g.fillRect(0, p * h, s, h);
      for (let i = 0; i < 40; i++) {
        g.strokeStyle = `rgba(60,35,20,${0.05 + r() * 0.12})`;
        g.lineWidth = 0.5 + r() * 1.5;
        g.beginPath();
        const y = p * h + r() * h;
        g.moveTo(0, y);
        for (let x = 0; x <= s; x += 64) g.lineTo(x, y + Math.sin(x * 0.01 + i) * 2 * r());
        g.stroke();
      }
      g.fillStyle = 'rgba(40,25,15,0.55)';
      g.fillRect(0, p * h, s, 2);
      const off = r() * s;
      g.fillRect(off, p * h, 2, h);
    }
    noise(g, s, 0.03, r, 6000);
  });
}

export function stoneTexture(seed = 5) {
  return canvasTex(1024, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#8a7c6a'; g.fillRect(0, 0, s, s);
    let y = 0;
    while (y < s) {
      const h = 40 + r() * 60;
      let x = -r() * 100;
      while (x < s) {
        const w = 120 + r() * 220;
        const t = 150 + r() * 70;
        g.fillStyle = `rgb(${t + 20},${t + 5},${t - 25})`;
        g.fillRect(x + 3, y + 3, w - 6, h - 6);
        g.fillStyle = `rgba(255,255,255,${r() * 0.12})`;
        g.fillRect(x + 3, y + 3, w - 6, 4);
        x += w;
      }
      y += h;
    }
    noise(g, s, 0.06, r, 20000);
  });
}

export function grassTexture(seed = 9) {
  return canvasTex(512, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#4f7a32'; g.fillRect(0, 0, s, s);
    for (let i = 0; i < 26000; i++) {
      const v = r();
      g.fillStyle = v > 0.5 ? `rgba(110,160,60,${0.35 * r()})` : `rgba(30,60,20,${0.35 * r()})`;
      g.fillRect(r() * s, r() * s, 1, 2 + r() * 3);
    }
  });
}

export function paverTexture(seed = 13) {
  return canvasTex(512, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#6e6a64'; g.fillRect(0, 0, s, s);
    const n = 4, w = s / n;
    for (let i = 0; i < n; i++) for (let j = 0; j < n * 2; j++) {
      const t = 150 + r() * 35;
      g.fillStyle = `rgb(${t},${t - 4},${t - 10})`;
      g.fillRect(i * w + ((j % 2) * w) / 2 + 2, j * (w / 2) + 2, w - 4, w / 2 - 4);
    }
    noise(g, s, 0.05, r, 9000);
  });
}

export function asphaltTexture(seed = 17) {
  return canvasTex(512, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#3a3b3d'; g.fillRect(0, 0, s, s);
    noise(g, s, 0.25, r, 30000);
  });
}

export function fabricTexture(color = '#cfc6b8', seed = 21) {
  return canvasTex(256, (g, s) => {
    const r = rand(seed);
    g.fillStyle = color; g.fillRect(0, 0, s, s);
    for (let i = 0; i < s; i += 2) {
      g.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.03})`; g.fillRect(0, i, s, 1);
      g.fillStyle = `rgba(255,255,255,${0.03 * r()})`; g.fillRect(i, 0, 1, s);
    }
  });
}

export function rugTexture(seed = 23) {
  return canvasTex(512, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#8f8172'; g.fillRect(0, 0, s, s);
    g.strokeStyle = 'rgba(90,80,70,0.35)'; g.lineWidth = 10;
    g.strokeRect(30, 30, s - 60, s - 60);
    noise(g, s, 0.08, r, 30000);
  });
}

export function plasterTexture(seed = 29) {
  return canvasTex(256, (g, s) => {
    const r = rand(seed);
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, s, s);
    noise(g, s, 0.03, r, 5000);
  });
}

export function createMaterials() {
  const T = {
    tile: tileTexture(),
    marble: marbleTexture(),
    oak: woodTexture([176, 132, 92], 11),
    walnut: woodTexture([112, 76, 50], 31, 10),
    stone: stoneTexture(),
    grass: grassTexture(),
    paver: paverTexture(),
    asphalt: asphaltTexture(),
    plaster: plasterTexture(),
    rug: rugTexture(),
    sofa: fabricTexture('#a89f92', 41),
    linen: fabricTexture('#f3f0ea', 43),
    throw: fabricTexture('#8c7b68', 47),
  };
  const std = (o) => new THREE.MeshStandardMaterial(o);
  const M = {
    floor: std({ map: T.tile, roughness: 0.22, metalness: 0.0 }),
    floorWood: std({ map: T.oak, roughness: 0.55 }),
    floorWet: std({ map: T.marble, roughness: 0.25 }),
    floorGarage: std({ color: '#9a9690', roughness: 0.8 }),
    wallIn: std({ color: '#f2efe9', map: T.plaster, roughness: 0.92 }),
    wallOut: std({ color: '#eeebe5', map: T.plaster, roughness: 0.9 }),
    accent: std({ color: '#4a4d50', roughness: 0.75 }),
    stone: std({ map: T.stone, roughness: 0.85 }),
    ceiling: std({ color: '#ffffff', roughness: 0.95 }),
    roof: std({ color: '#cfcac2', roughness: 0.95 }),
    tileWall: std({ map: T.marble, roughness: 0.2 }),
    glass: std({ color: '#a9c4cc', metalness: 0.9, roughness: 0.04, transparent: true, opacity: 0.28, envMapIntensity: 1.6, depthWrite: false }),
    showerGlass: std({ color: '#dfeef2', metalness: 0.6, roughness: 0.05, transparent: true, opacity: 0.18, depthWrite: false }),
    alu: std({ color: '#2d2f31', metalness: 0.7, roughness: 0.35 }),
    chrome: std({ color: '#d9dcdf', metalness: 1, roughness: 0.12 }),
    oak: std({ map: T.oak, roughness: 0.5 }),
    walnut: std({ map: T.walnut, roughness: 0.45 }),
    door: std({ map: T.walnut, roughness: 0.4 }),
    white: std({ color: '#f7f6f3', roughness: 0.35 }),
    whiteGloss: std({ color: '#fbfbfa', roughness: 0.12 }),
    ceramic: std({ color: '#ffffff', roughness: 0.08, metalness: 0.05 }),
    darkCab: std({ color: '#3b3a38', roughness: 0.4 }),
    counter: std({ map: T.marble, roughness: 0.15 }),
    sofa: std({ map: T.sofa, roughness: 0.95 }),
    linen: std({ map: T.linen, roughness: 0.95 }),
    throw: std({ map: T.throw, roughness: 0.95 }),
    rug: std({ map: T.rug, roughness: 1 }),
    black: std({ color: '#141516', roughness: 0.3, metalness: 0.2 }),
    screen: std({ color: '#050607', roughness: 0.05, metalness: 0.5 }),
    mirror: std({ color: '#ffffff', metalness: 1, roughness: 0.02 }),
    grass: std({ map: T.grass, roughness: 1 }),
    paver: std({ map: T.paver, roughness: 0.85 }),
    asphalt: std({ map: T.asphalt, roughness: 0.9 }),
    concrete: std({ color: '#b9b5ae', roughness: 0.9 }),
    leaf: std({ color: '#3f6e2c', roughness: 0.8 }),
    leafDark: std({ color: '#2d5420', roughness: 0.8 }),
    trunk: std({ color: '#7a6450', roughness: 0.9 }),
    pot: std({ color: '#d6d0c6', roughness: 0.7 }),
    soil: std({ color: '#3b2c20', roughness: 1 }),
    carBody: std({ color: '#b9bcc0', metalness: 0.85, roughness: 0.25 }),
    carGlass: std({ color: '#1b2328', metalness: 0.8, roughness: 0.05 }),
    tire: std({ color: '#1a1a1a', roughness: 0.85 }),
    lampWarm: new THREE.MeshStandardMaterial({ color: '#fff3dd', emissive: '#ffd9a0', emissiveIntensity: 0 }),
    ledStrip: new THREE.MeshStandardMaterial({ color: '#fff6e8', emissive: '#ffcf8a', emissiveIntensity: 0 }),
    gold: std({ color: '#c9a46a', metalness: 1, roughness: 0.3 }),
    water: std({ color: '#6fb6d3', roughness: 0.05, metalness: 0.3 }),
  };
  M.lampWarm.userData.lamp = true;
  M.ledStrip.userData.lamp = true;
  return { T, M };
}

// Opções de materiais para o painel
export const FLOOR_OPTIONS = {
  'Porcelanato areia': (T) => T.tile,
  'Mármore branco': (T) => T.marble,
  'Madeira carvalho': (T) => T.oak,
};
export const WALL_COLORS = { 'Branco gelo': '#f2efe9', Areia: '#e6dccb', 'Cinza pérola': '#d9d9d6', 'Verde sálvia': '#cdd5c4' };
export const ACCENT_COLORS = { Grafite: '#4a4d50', 'Castanho café': '#6b5444', 'Branco': '#e4e1db' };
