// Vista da casa no próprio telemóvel ("janela mágica"): a pose rastreada move a câmara em primeira pessoa,
// com as mesmas paredes e colisões do PC. Versão leve para telemóvel (sombras simples, resolução moderada).
import * as THREE from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { createMaterials, setAnisotropy } from './materials.js';
import { buildHouse, ROOMS, toW, LOT, moveBlocked } from './house.js';
import { rotY, wrap } from './motion.js';

export function createPhoneView(container) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.6));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.44;
  container.appendChild(renderer.domElement);
  setAnisotropy(Math.min(4, renderer.capabilities.getMaxAnisotropy()));

  const scene = new THREE.Scene();
  const { M } = createMaterials();
  const house = buildHouse(M);
  scene.add(house.root);

  // céu e sol da tarde (15h)
  const sky = new Sky(); sky.scale.setScalar(1500); scene.add(sky);
  const u = sky.material.uniforms;
  u.turbidity.value = 5; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.82;
  const t = 9 / 13, el = Math.sin(Math.PI * t) * 62 * Math.PI / 180, az = (-105 + 210 * t) * Math.PI / 180;
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az));
  u.sunPosition.value.copy(dir);
  const sun = new THREE.DirectionalLight('#fff4e5', 3.3);
  sun.position.copy(dir).multiplyScalar(45); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 90 });
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target, new THREE.HemisphereLight('#dfe9f5', '#6b6252', 0.65));
  const pm = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene(); const s2 = new Sky(); s2.scale.setScalar(1000); envScene.add(s2);
  Object.assign(s2.material.uniforms, {}); for (const k of ['turbidity', 'rayleigh', 'mieCoefficient', 'mieDirectionalG']) s2.material.uniforms[k].value = u[k].value;
  s2.material.uniforms.sunPosition.value.copy(dir);
  scene.environment = pm.fromScene(envScene, 0, 0.1, 1000).texture;
  scene.environmentIntensity = 0.5;
  M.lampWarm.emissiveIntensity = 0.05;

  const cam = new THREE.PerspectiveCamera(70, innerWidth / innerHeight, 0.04, 3000);
  cam.rotation.order = 'YXZ';
  addEventListener('resize', () => { cam.aspect = innerWidth / innerHeight; cam.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

  // ---- personagem (mesma lógica do PC) ----
  const hall = ROOMS.find((r) => r.id === 'hall');
  const [sx, sz] = toW(...hall.spawn);
  const P = { x: sx, z: sz, yaw: 0, pitch: 0, eye: 1.62, bob: 0 };
  const st = { cal: null, baseYaw: 0, last: null, pending: [0, 0], bumped: 0, lastMoveT: 0, corr: null };
  const R = 0.24;
  const collides = (x, z) => {
    for (const c of house.colliders) {
      const cx = Math.max(c.minX, Math.min(x, c.maxX)), cz = Math.max(c.minZ, Math.min(z, c.maxZ));
      if ((x - cx) ** 2 + (z - cz) ** 2 < R * R) return true;
    }
    return false;
  };
  const room = () => {
    const x = P.x + 6, y = P.z + 7;
    for (const r of ROOMS) if (r.rect && x >= r.rect[0] && x <= r.rect[2] && y >= r.rect[1] && y <= r.rect[3]) return r.name;
    return x > LOT.x1 && x < LOT.x2 && y > LOT.y1 && y < LOT.y2 ? 'Jardim / exterior' : 'Rua';
  };

  // aplicar a pose rastreada (track: {x,z,y,yaw,pitch,q,cal,calYaw,mode})
  function apply(track, dt) {
    if (track.cal !== st.cal) {             // (re)calibração: alinhar sem saltos
      st.cal = track.cal; st.baseYaw = P.yaw - (track.calYaw ?? track.yaw); st.last = { x: track.x, z: track.z }; st.pending = [0, 0];
    }
    if (track.q !== 'lost') { st.pending[0] += track.x - st.last.x; st.pending[1] += track.z - st.last.z; }
    st.last = { x: track.x, z: track.z };
    P.yaw = st.baseYaw + track.yaw;           // localmente não há latência: sem suavização extra
    P.pitch = THREE.MathUtils.clamp(track.pitch, -1.3, 1.3);
    const [wx, wz] = rotY(st.pending[0], st.pending[1], st.baseYaw);
    const L = Math.hypot(wx, wz);
    if (L > 0) {
      const max = (track.mode === 'xr' ? 8 : 3) * dt, k = L > max ? max / L : 1;
      const mx = wx * k, mz = wz * k;
      st.pending = [st.pending[0] * (1 - k), st.pending[1] * (1 - k)];
      let bx = false, bz = false;
      if (!moveBlocked(house.colliders, P.x, P.z, P.x + mx, P.z, R)) P.x += mx; else bx = true;
      if (!moveBlocked(house.colliders, P.x, P.z, P.x, P.z + mz, R)) P.z += mz; else bz = true;
      if (bx || bz) {
        const [rx, rz] = rotY(st.pending[0], st.pending[1], st.baseYaw);
        st.pending = rotY(bx ? 0 : rx, bz ? 0 : rz, -st.baseYaw);
        const now = performance.now(); if (now - st.bumped > 500) { st.bumped = now; navigator.vibrate?.(30); }
      }
      P.bob += L * 9;
      if (L > 0.002) { st.lastMoveT = performance.now(); st.corr = null; }
    }
    // correcção suave para a posição oficial do PC (só com a pessoa parada → sem puxões a andar)
    if (st.corr) {
      const k = 1 - Math.exp(-dt / 0.25);
      P.x += (st.corr.x - P.x) * k; P.z += (st.corr.z - P.z) * k;
      if (Math.hypot(st.corr.x - P.x, st.corr.z - P.z) < 0.02) st.corr = null;
    }
    P.eye = 1.62 + (track.mode === 'xr' ? THREE.MathUtils.clamp(track.y, -0.7, 0.25) : 0);
  }

  let lastT = performance.now();
  function render(track) {
    const now = performance.now(), dt = Math.min(0.05, (now - lastT) / 1000); lastT = now;
    if (track) apply(track, dt);
    cam.position.set(P.x, P.eye + Math.sin(P.bob) * 0.02, P.z);
    cam.rotation.set(P.pitch, P.yaw, 0);
    renderer.render(scene, cam);
    return room();
  }
  // o PC pode mudar de divisão (menu/mini-mapa): o telemóvel acompanha
  function teleport(x, z, yaw, track) {
    P.x = x; P.z = z; P.yaw = yaw; st.pending = [0, 0];
    if (track) st.baseYaw = yaw - track.yaw;
  }
  // Posição oficial do PC (5×/s): o telemóvel nunca fica dessincronizado.
  //  > 1,5 m → salta (ex.: PC mudou de divisão); 0,25–1,5 m → corrige suavemente quando a pessoa pára;
  //  rotação > 15° → realinha (a andar só se for > 45°, para não lutar com a latência).
  function correct(x, z, yaw) {
    const d = Math.hypot(x - P.x, z - P.z), dy = wrap(yaw - P.yaw);
    const still = performance.now() - st.lastMoveT > 500;
    if (d > 1.5) { P.x = x; P.z = z; st.pending = [0, 0]; st.corr = null; }
    else if (d > 0.25 && still) st.corr = { x, z };
    if (Math.abs(dy) > 0.26 && (still || Math.abs(dy) > 0.8)) { st.baseYaw += dy; P.yaw += dy; }
    return d;
  }
  return { render, teleport, correct, el: renderer.domElement, P };
}
