import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { VRButton } from 'three/addons/webxr/VRButton.js';
import { createMaterials, setAnisotropy, FLOOR_OPTIONS, WALL_COLORS, ACCENT_COLORS } from './materials.js';
import { buildHouse, ROOMS, toW, LOT, moveBlocked } from './house.js';
import { remote, initRemote, drawQR, newCode, sendToPhone } from './remote.js';
import { rotY } from './motion.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const HAD_ROOM = location.hash.includes('sala='); // aberto pelo link do PC com a sala
const SHOT = params.has('shot');
const isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;
const ldp = $('ldp');
ldp.style.width = '25%';

// ---------------- Renderer ----------------
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: SHOT });
renderer.setPixelRatio(Math.min(devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.85;
renderer.xr.enabled = true;
$('app').appendChild(renderer.domElement);
setAnisotropy(Math.min(8, renderer.capabilities.getMaxAnisotropy()));

const scene = new THREE.Scene();
const { T, M } = createMaterials();
ldp.style.width = '55%';
const house = buildHouse(M);
scene.add(house.root);
ldp.style.width = '80%';

// ---------------- Céu, sol e ambiente ----------------
const sky = new Sky();
sky.scale.setScalar(1500);
scene.add(sky);
const envScene = new THREE.Scene();
const envSky = new Sky();
envSky.scale.setScalar(1000);
envScene.add(envSky);
for (const s of [sky, envSky]) {
  const u = s.material.uniforms;
  u.turbidity.value = 5; u.rayleigh.value = 1.4; u.mieCoefficient.value = 0.005; u.mieDirectionalG.value = 0.82;
}
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

const sun = new THREE.DirectionalLight('#fff4e5', 3);
sun.castShadow = true;
const sm = isTouch ? 1024 : 2048;
sun.shadow.mapSize.set(sm, sm);
Object.assign(sun.shadow.camera, { left: -17, right: 17, top: 17, bottom: -17, near: 1, far: 90 });
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(sun, sun.target);
const hemi = new THREE.HemisphereLight('#dfe9f5', '#6b6252', 0.6);
scene.add(hemi);

const state = {
  mode: 'landing', hour: 15, lightsIn: false, lightsOut: false,
  showWalls: true, showRoof: true, userWalls: null, userRoof: null,
};

function setHour(h) {
  state.hour = h;
  const t = (h - 6) / 13;                     // 6h → 19h
  const elev = Math.sin(Math.PI * Math.min(Math.max(t, -0.15), 1.15)) * 62 - (t > 1 ? (t - 1) * 60 : 0);
  const az = THREE.MathUtils.lerp(-105, 105, Math.min(Math.max(t, 0), 1));
  const e = THREE.MathUtils.degToRad(elev), a = THREE.MathUtils.degToRad(az);
  const dir = new THREE.Vector3(Math.cos(e) * Math.sin(a), Math.sin(e), Math.cos(e) * Math.cos(a));
  for (const s of [sky, envSky]) s.material.uniforms.sunPosition.value.copy(dir);
  const day = THREE.MathUtils.smoothstep(elev, -6, 10);
  sun.position.copy(dir).multiplyScalar(45);
  sun.intensity = 3.4 * day;
  sun.color.setHSL(0.09, 0.6 * (1 - day) + 0.2, 0.6 + 0.3 * day);
  hemi.intensity = 0.2 + 0.45 * day;
  if (day < 0.05) { sun.position.set(-18, 32, 22); sun.color.set('#a9bde0'); sun.intensity = 0.55; }
  scene.environmentIntensity = 0.2 + 0.3 * day;
  renderer.toneMappingExposure = 0.44 + 0.0 * day + 0.2 * (1 - day);
  scene.background = day < 0.02 ? new THREE.Color('#121a29') : null;
  sky.visible = day >= 0.02;
  $('hourOut').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;
  const night = day < 0.35;
  if (night !== state.wasNight) {
    state.wasNight = night;
    setLights('in', night); setLights('out', night);
  }
  scheduleEnv();
}
let envTimer = 0;
function scheduleEnv() { clearTimeout(envTimer); envTimer = setTimeout(updateEnv, 120); }
function updateEnv() {
  const old = envRT;
  envRT = pmrem.fromScene(envScene, 0, 0.1, 1000);
  scene.environment = envRT.texture;
  if (old) old.dispose();
}
function setLights(which, on) {
  if (which === 'in') { state.lightsIn = on; $('lightsIn').checked = on; house.lights.interior.forEach((l) => (l.intensity = on ? 28 : 0)); }
  else { state.lightsOut = on; $('lightsOut').checked = on; house.lights.exterior.forEach((l) => (l.intensity = on ? 40 : 0)); }
  const any = state.lightsIn || state.lightsOut;
  M.lampWarm.emissiveIntensity = any ? 2.2 : 0.05;
  M.ledStrip.emissiveIntensity = state.lightsIn ? 3 : 0;
}

// ---------------- Câmaras ----------------
const orbitCam = new THREE.PerspectiveCamera(45, innerWidth / innerHeight, 0.05, 3000);
const fpCam = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.04, 3000);
const rig = new THREE.Group();
rig.add(fpCam);
fpCam.position.y = 1.62;
fpCam.rotation.order = 'YXZ';
scene.add(rig);
const controls = new OrbitControls(orbitCam, renderer.domElement);
controls.enableDamping = true;
controls.dampingFactor = 0.07;
controls.screenSpacePanning = true;
orbitCam.position.set(16, 6.5, 24);
controls.target.set(0, 1.6, 2);

const W = (x, y, h = 0) => { const [wx, wz] = toW(x, y); return new THREE.Vector3(wx, h, wz); };
const CAMS = {
  'Fachada principal': [W(7.5, 27, 2.2), W(6, 9, 2.4)],
  'Perspectiva 3/4': [W(22, 26, 9), W(6, 8, 1)],
  'Lateral esquerda': [W(-14, 6, 3), W(6, 7, 2)],
  'Lateral direita': [W(27, 6, 3), W(6, 7, 2)],
  'Fachada posterior': [W(4, -16, 4), W(6, 6, 2)],
  'Aérea': [W(-8, 26, 22), W(6, 7, 0)],
};

let tween = null;
function flyTo(pos, target, dur = 1.3) {
  tween = { p0: orbitCam.position.clone(), t0: controls.target.clone(), p1: pos.clone(), t1: target.clone(), k: 0, dur };
}

// ---------------- Visibilidade ----------------
function applyVisibility() {
  const g = house.groups;
  g.upper.visible = state.showWalls;
  g.roof.visible = state.showRoof;
  g.ceiling.visible = state.showRoof;
  $('showWalls').checked = state.showWalls;
  $('showRoof').checked = state.showRoof;
}

// ---------------- Modos ----------------
function setMode(m) {
  const prev = state.mode;
  state.mode = m;
  tour.active = m === 'tour';
  document.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  const fp = m === 'walk' || m === 'tour';
  controls.enabled = !fp;
  controls.autoRotate = m === 'landing';
  controls.autoRotateSpeed = 0.6;
  $('landing').classList.toggle('hidden', m !== 'landing');
  $('panel').classList.toggle('hidden', m === 'landing' || SHOT);
  $('menuBtn').classList.toggle('hidden', m === 'landing' || SHOT);
  $('touchUI').classList.toggle('hidden', !(fp && isTouch));
  $('cross').classList.toggle('hidden', !(fp && !isTouch));
  $('minimap').classList.toggle('hidden', m === 'landing' || !$('showMap').checked || SHOT);
  $('roomTag').classList.toggle('hidden', !fp);
  $('help').classList.toggle('hidden', !(fp && !isTouch));
  $('panel').classList.remove('open');
  if (m !== 'walk' && document.pointerLockElement) document.exitPointerLock();

  if (m === 'exterior' || m === 'landing') {
    state.showWalls = true; state.showRoof = true;
    controls.minDistance = 5; controls.maxDistance = 70; controls.maxPolarAngle = Math.PI * 0.49;
    if (prev !== 'exterior') flyTo(m === 'landing' ? W(20, 27, 6) : CAMS['Perspectiva 3/4'][0], m === 'landing' ? W(6, 8, 1.5) : CAMS['Perspectiva 3/4'][1]);
  } else if (m === 'interior') {
    state.showWalls = false; state.showRoof = false;
    controls.minDistance = 3; controls.maxDistance = 50; controls.maxPolarAngle = Math.PI * 0.47;
    flyTo(W(6, 19.5, 15), W(6, 6.5, 0));
  } else if (m === 'top') {
    state.showWalls = true; state.showRoof = false;
    controls.minDistance = 5; controls.maxDistance = 60; controls.maxPolarAngle = Math.PI * 0.47;
    flyTo(W(6, 7.05, 27), W(6, 7, 0));
  } else if (fp) {
    state.showWalls = true; state.showRoof = true;
    if (prev !== 'walk' && prev !== 'tour' && m === 'walk') teleport(ROOMS.find((r) => r.id === 'hall'));
    if (m === 'tour') startTour();
    else if (!isTouch) showHelp();
  }
  applyVisibility();
}

function showHelp() {
  $('help').innerHTML = document.pointerLockElement
    ? '<b>WASD</b> mover · <b>Rato</b> olhar · <b>Shift</b> correr · <b>Espaço</b> saltar · <b>R</b> início · <b>Esc</b> soltar'
    : '<b>Clique</b> no ecrã para controlar · ou arraste para olhar · <b>WASD</b> / setas para andar';
}

// ---------------- Primeira pessoa ----------------
const player = { pos: new THREE.Vector3(), yaw: 0, pitch: 0, vy: 0, bob: 0, radius: 0.24 };
const keys = new Set();
const joy = { x: 0, y: 0 };
const yawTo = (dx, dy) => Math.atan2(-dx, -dy);

const blockedAt = (x, z) => moveBlocked(house.colliders, player.pos.x, player.pos.z, x, z, player.radius);
function collides(x, z) {
  const r = player.radius;
  for (const c of house.colliders) {
    const cx = Math.max(c.minX, Math.min(x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - cx, dz = z - cz;
    if (dx * dx + dz * dz < r * r) return true;
  }
  return false;
}
function teleport(room) {
  const [sx, sy] = room.spawn, [lx, ly] = room.look;
  const p = W(sx, sy);
  player.pos.copy(p); player.vy = 0;
  player.yaw = yawTo(lx - sx, ly - sy);
  player.pitch = room.ext ? 0.02 : -0.06;
  gyro.calYaw = player.yaw; gyro.needCal = true;
  remote.needAlign = true; remote.pending = [0, 0]; remote.alignYaw = remote.target ? remote.target.yaw : null;
  syncPhone();
  flash(room.name);
}
function currentRoom(p) {
  const x = p.x + 6, y = p.z + 7;
  for (const r of ROOMS) if (r.rect && x >= r.rect[0] && x <= r.rect[2] && y >= r.rect[1] && y <= r.rect[3]) return r.name;
  return x > LOT.x1 && x < LOT.x2 && y > LOT.y1 && y < LOT.y2 ? 'Jardim / exterior' : 'Rua';
}

// Giroscópio (DeviceOrientation)
const gyro = { on: false, has: false, alpha: 0, beta: 0, gamma: 0, offset: 0, needCal: false, calYaw: 0 };
const zee = new THREE.Vector3(0, 0, 1), q0 = new THREE.Quaternion(), q1 = new THREE.Quaternion(-Math.sqrt(0.5), 0, 0, Math.sqrt(0.5));
const gq = new THREE.Quaternion(), geul = new THREE.Euler();
addEventListener('deviceorientation', (e) => {
  if (e.alpha == null) return;
  gyro.has = true; gyro.alpha = e.alpha; gyro.beta = e.beta; gyro.gamma = e.gamma;
});
function gyroQuat() {
  const d = THREE.MathUtils.degToRad;
  const orient = d((screen.orientation && screen.orientation.angle) || window.orientation || 0);
  geul.set(d(gyro.beta), d(gyro.alpha), -d(gyro.gamma), 'YXZ');
  gq.setFromEuler(geul); gq.multiply(q1); gq.multiply(q0.setFromAxisAngle(zee, -orient));
  return gq;
}
async function toggleGyro() {
  if (gyro.on) { gyro.on = false; $('tGyro').classList.remove('on'); player.yaw = rigYaw(); player.pitch = 0; toast('Giroscópio desligado'); return; }
  try {
    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== 'granted') { toast('Permissão de sensores recusada'); return; }
    }
  } catch (e) { toast('Não foi possível pedir permissão aos sensores'); return; }
  gyro.on = true; gyro.needCal = true; gyro.calYaw = player.yaw;
  $('tGyro').classList.add('on');
  setTimeout(() => { if (!gyro.has) { gyro.on = false; $('tGyro').classList.remove('on'); toast('Este dispositivo não envia dados do giroscópio'); } }, 1200);
  toast('Giroscópio ligado — vire o telemóvel para olhar');
}
const tmpV = new THREE.Vector3();
function rigYaw() { fpCam.getWorldDirection(tmpV); return Math.atan2(-tmpV.x, -tmpV.z); }

function updatePlayer(dt) {
  const xr = renderer.xr.isPresenting;
  // orientação
  const remoteOn = remoteActive();
  const mirror = remoteOn && !!remote.cp;            // telemóvel é a referência: o PC espelha a pose dele
  if (remoteOn && !mirror) applyRemoteLook(dt);
  if (gyro.on && gyro.has && !xr && !remoteOn) {
    const q = gyroQuat();
    if (gyro.needCal) { geul.setFromQuaternion(q, 'YXZ'); gyro.offset = gyro.calYaw - geul.y; gyro.needCal = false; }
    rig.rotation.y = gyro.offset;
    fpCam.quaternion.copy(q);
  } else if (!xr) {
    rig.rotation.y = player.yaw;
    fpCam.rotation.set(player.pitch, 0, 0);
  }
  // entrada
  let f = 0, s = 0;
  if (keys.has('KeyW') || keys.has('ArrowUp')) f += 1;
  if (keys.has('KeyS') || keys.has('ArrowDown')) f -= 1;
  if (keys.has('KeyD') || keys.has('ArrowRight')) s += 1;
  if (keys.has('KeyA') || keys.has('ArrowLeft')) s -= 1;
  f += joy.y; s += joy.x;
  if (xr) {
    for (const src of renderer.xr.getSession().inputSources) {
      const gp = src.gamepad; if (!gp || gp.axes.length < 4) continue;
      if (src.handedness === 'right') {
        const ax = gp.axes[2];
        if (Math.abs(ax) > 0.7 && !xrTurn.lock) { rig.rotation.y -= Math.sign(ax) * Math.PI / 6; xrTurn.lock = true; }
        if (Math.abs(ax) < 0.3) xrTurn.lock = false;
      } else { f -= gp.axes[3]; s += gp.axes[2]; }
    }
  }
  const len = Math.hypot(f, s);
  if (len > 1) { f /= len; s /= len; }
  const speed = (keys.has('ShiftLeft') || keys.has('ShiftRight') ? 2.8 : 1.45);
  if (len > 0.05) {
    fpCam.getWorldDirection(tmpV); tmpV.y = 0; tmpV.normalize();
    const dx = (tmpV.x * f - tmpV.z * s) * speed * dt;
    const dz = (tmpV.z * f + tmpV.x * s) * speed * dt;
    if (!blockedAt(player.pos.x + dx, player.pos.z)) player.pos.x += dx;
    if (!blockedAt(player.pos.x, player.pos.z + dz)) player.pos.z += dz;
    player.bob += dt * speed * 6;
    if (state.mode === 'tour') setMode('walk');
    if (remoteOn) { pcMovedAt = performance.now(); if (pcMovedAt - lastSyncT > 120) { lastSyncT = pcMovedAt; syncPhone(); } } // teclado no PC com o telemóvel ligado
  }
  if (mirror) applyRemoteMirror(dt); else if (remoteOn) applyRemoteMove(dt);
  player.pos.x = THREE.MathUtils.clamp(player.pos.x, -30, 40);
  player.pos.z = THREE.MathUtils.clamp(player.pos.z, -25, 22);
  // salto e gravidade
  player.vy -= 9.8 * dt;
  player.pos.y = Math.max(0, player.pos.y + player.vy * dt);
  if (player.pos.y === 0) player.vy = Math.max(0, player.vy);
  rig.position.set(player.pos.x, player.pos.y, player.pos.z);
  if (!xr) fpCam.position.y = 1.62 + (remoteOn && remote.target.m === 'xr' ? THREE.MathUtils.clamp(remote.target.y, -0.7, 0.25) : 0) + (len > 0.05 && player.pos.y === 0 ? Math.sin(player.bob) * 0.025 : 0);
}
const xrTurn = { lock: false };
function jump() { if (player.pos.y < 0.01) player.vy = 3.6; }

// ---------------- Comando por movimento (telemóvel) ----------------
// o telemóvel também mostra a casa: mantê-lo na mesma posição quando o PC muda de divisão
function syncPhone() { sendToPhone(['tp', { x: player.pos.x, z: player.pos.z, yaw: player.yaw }]); }
// O PC espelha a personagem do telemóvel (que já aplicou colisões). Não depende de o PC estar visível nem do seu ritmo:
// se a janela do PC ficar em segundo plano, ao voltar salta para a posição actual — e nunca puxa o telemóvel para trás.
let pcMovedAt = 0, lastSyncT = 0;
function applyRemoteMirror(dt) {
  if (performance.now() - pcMovedAt < 400) return;            // o utilizador do PC está a mexer com o teclado
  const c = remote.cp, dx = c[0] - player.pos.x, dz = c[1] - player.pos.z, d = Math.hypot(dx, dz);
  if (d > 3) { player.pos.x = c[0]; player.pos.z = c[1]; }
  else { const k = 1 - Math.exp(-dt / 0.05); player.pos.x += dx * k; player.pos.z += dz * k; player.bob += d * k * 40; }
  const ky = 1 - Math.exp(-dt / 0.03);
  player.yaw = angLerp(player.yaw, c[2], ky);
  player.pitch += (THREE.MathUtils.clamp(c[3], -1.3, 1.3) - player.pitch) * ky;
}
function remoteActive() {
  return remote.linked && remote.enabled && remote.target && performance.now() - remote.lastMsgT < 1500 && !renderer.xr.isPresenting;
}
function applyRemoteLook(dt) {
  const t = remote.target;
  // alinhar pela amostra da calibração (não pela mais recente — podem chegar várias de rajada após uma falha de rede)
  if (remote.needAlign) { remote.baseYaw = player.yaw - (remote.alignYaw ?? t.yaw); remote.needAlign = false; }
  // Previsão: compensa a latência da rede + o tempo desde a última amostra (máx. 80 ms), amortecida para não ultrapassar
  const oneWay = remote.direct ? 0.004 : Math.min(0.06, (remote.rtt || 80) / 2000);
  const since = (performance.now() - remote.arrivedAt) / 1000;
  if (since > 0.1) { remote.yawRate *= 0.7; remote.pitchRate *= 0.7; }      // sem amostras novas: deixar de prever
  const h = Math.min(0.08, oneWay + Math.min(since, 0.05)) * 0.85;
  const k = 1 - Math.exp(-dt / 0.018);                       // estabilização leve (~18 ms): suave sem atraso perceptível
  player.yaw = angLerp(player.yaw, remote.baseYaw + t.yaw + remote.yawRate * h, k);
  player.pitch += (THREE.MathUtils.clamp(t.pitch + remote.pitchRate * h, -1.3, 1.3) - player.pitch) * k;
}
let bumpT = 0;
function applyRemoteMove(dt) {
  const [px, pz] = remote.pending;
  if (!px && !pz) return;
  // deslocamento físico detectado → referencial da casa (alinhado com a rotação actual)
  const [wx, wz] = rotY(px, pz, remote.baseYaw);
  const L = Math.hypot(wx, wz);
  const maxStep = (remote.target.m === 'xr' ? 8.0 : 3.0) * dt;  // só trava saltos anómalos; andar normal passa directo
  const k = L > maxStep ? maxStep / L : 1;
  const mx = wx * k, mz = wz * k;
  remote.pending = [px * (1 - k), pz * (1 - k)];
  let bx = false, bz = false;
  if (!blockedAt(player.pos.x + mx, player.pos.z)) player.pos.x += mx; else bx = true;
  if (!blockedAt(player.pos.x, player.pos.z + mz)) player.pos.z += mz; else bz = true;
  if (bx || bz) {
    // não acumular movimento contra a parede: descartar só a componente bloqueada (desliza ao longo da parede)
    const [rx, rz] = rotY(remote.pending[0], remote.pending[1], remote.baseYaw);
    remote.pending = rotY(bx ? 0 : rx, bz ? 0 : rz, -remote.baseYaw);
    const now = performance.now();
    if (now - bumpT > 400) { bumpT = now; sendToPhone(['bump']); }
  }
  player.bob += dt * L * 40;
}
function buildRemoteUI() {
  const modal = $('pairModal');
  const openPair = () => { modal.classList.remove('hidden'); $('panel').classList.remove('open'); if (remote.info) showSession(remote.info); };
  $('pairBtn').onclick = openPair;
  $('pairLanding').onclick = openPair;
  $('pairClose').onclick = () => modal.classList.add('hidden');
  $('pairNew').onclick = () => { if (confirm('Gerar um QR novo? O QR antigo deixa de funcionar.')) newCode(); };
  $('pairSave').onclick = () => { const a = document.createElement('a'); a.href = $('pairQR').toDataURL('image/png'); a.download = 'QR-comando-casa-3d.png'; a.click(); };
  $('remoteOn').onchange = (e) => { remote.enabled = e.target.checked; remote.needAlign = true; remote.pending = [0, 0]; remote.alignYaw = remote.target ? remote.target.yaw : null; };
  let lastUrl = '';
  function showSession(s) {
    const qurl = s.permanentUrl || s.url;
    if (qurl && qurl !== lastUrl) { lastUrl = qurl; drawQR($('pairQR'), qurl); }
    $('pairCode').textContent = s.code ? s.code.replace(/(\d{3})(\d{3})/, '$1 $2') : '—';
    $('pairUrl').textContent = s.permanentUrl ? 'QR permanente — pode imprimir; serve sempre' : (s.url || 'Sem rede — ligue o PC ao Wi-Fi');
    $('pairNet').textContent = s.online ? (s.brokers ? `Ligação online cifrada (${s.brokers}/2 servidores) — funciona em qualquer PC e telemóvel` : 'A ligar à Internet…')
      : s.tunnel ? 'Ligação segura HTTPS (túnel) — funciona em Android e iPhone' : 'Rede local (aceite o aviso de certificado no telemóvel)';
    $('pairNew').classList.toggle('hidden', !s.online); $('pairSave').classList.toggle('hidden', !s.online);
    if (s.online) $('pairUrl').textContent = 'QR desta casa — guarde-o ou imprima-o: serve sempre neste PC';
    state.codeExp = s.exp;
  }
  setInterval(() => {
    if (state.codeExp) { const left = Math.max(0, Math.round((state.codeExp - Date.now()) / 1000)); $('pairExp').textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`; }
    const t = remote.target, on = remote.linked;
    $('remoteStatus').innerHTML = !remote.hub && !remote.online ? 'A preparar…'
      : on ? `<b class="ok">Telemóvel ligado</b> · ${t ? (t.m === 'xr' ? '6DoF ARCore' : 'visual-inercial') : 'a aguardar sensores'}` : 'Nenhum telemóvel ligado';
    const st = remote.stat && performance.now() - remote.stat.at < 6000 ? remote.stat : null;
    $('remoteStats').textContent = on && t ? (st && st.m === 'vio' ? `passos ${st.steps} · sensores ${st.sensorHz} Hz · ` : '') + `${remote.direct ? 'Wi-Fi directo' : 'Internet'} · ${remote.rtt ?? '—'} ms · ${remote.hz} Hz · X ${t.x.toFixed(2)} Z ${(-t.z).toFixed(2)} · ${t.v.toFixed(1)} m/s` : '';
    const ban = $('trackBanner');
    const stale = on && remote.enabled && t && performance.now() - remote.lastMsgT > 1500;
    const msg = !on || !remote.enabled || !t ? '' : stale ? 'Sem dados do telemóvel — a aguardar ligação…'
      : st && st.sensorHz === 0 ? 'O telemóvel não está a enviar dados dos sensores — confirme a autorização de movimento'
      : t.q === 'lost' ? 'Rastreamento perdido no telemóvel — aponte a câmara para o ambiente (luz e objectos) para recalibrar'
      : t.q === 'low' ? 'Precisão reduzida — a câmara do telemóvel vê pouca textura' : '';
    ban.textContent = msg; ban.classList.toggle('hidden', !msg || (state.mode !== 'walk' && state.mode !== 'tour'));
  }, 250);
  initRemote({
    onHub(ok) {
      $('pairBtn').disabled = !ok; $('remoteOn').disabled = !ok;
      $('pairLanding').classList.toggle('hidden', !ok);
      $('remoteHelp').classList.toggle('hidden', ok);
      if (ok && (params.has('comando') || HAD_ROOM) && !SHOT && !remote.linked) openPair();
    },
    onSession(s) { showSession(s); },
    onPeer(on) {
      if (on) {
        modal.classList.add('hidden');
        if (state.mode !== 'walk') setMode('walk'); else syncPhone();
        setTimeout(syncPhone, 800);
        toast('Telemóvel ligado — caminhe para explorar a casa');
      } else toast('Telemóvel desligado');
    },
  });
}

// ---------------- Visita guiada ----------------
const P = (x, y, o = {}) => ({ p: [x, y], ...o });
const TOUR = [
  P(5.15, 18.6, { look: [6, 10], wait: 2.5, label: 'Fachada principal' }),
  P(5.15, 15.6), P(5.15, 12.6, { look: [5.15, 10], wait: 0.8, label: 'Entrada' }),
  P(5.15, 10.6, { look: [5.15, 4], wait: 1.2, label: 'Hall de entrada' }),
  P(6.6, 10.6), P(7.0, 10.9, { look: [5.9, 8.8], wait: 2.2, label: 'Sala de estar' }),
  P(10.6, 10.9), P(10.6, 7.1, { look: [7.4, 7.1], wait: 2.0, label: 'Sala de jantar' }),
  P(10.6, 6.0), P(8.4, 5.7, { look: [11.5, 3.0], wait: 2.2, label: 'Cozinha' }),
  P(8.45, 3.6), P(8.45, 1.6, { look: [11.5, 0.6], wait: 1.8, label: 'Varanda / Lavandaria' }),
  P(8.45, 3.6), P(8.4, 5.7), P(6.9, 6.9), P(6.4, 7.1), P(5.15, 7.1, { look: [5.15, 4.3], wait: 0.8, label: 'Corredor' }),
  P(5.15, 6.2), P(3.8, 6.25, { look: [1.4, 4.6], wait: 2.0, label: 'Quarto 2' }),
  P(5.15, 6.25), P(5.15, 7.4), P(3.8, 7.35, { look: [1.4, 9.2], wait: 2.0, label: 'Quarto 3' }),
  P(5.15, 7.4), P(5.15, 4.6), P(6.15, 4.6, { look: [7.3, 3.2], wait: 1.8, label: 'Banho social' }),
  P(5.15, 4.6), P(5.1, 3.5), P(4.9, 3.1, { look: [0.8, 1.6], wait: 2.4, label: 'Quarto 1 (suíte)' }),
  P(5.2, 1.0), P(6.15, 1.05, { look: [7.4, 1.0], wait: 2.0, label: 'Banho da suíte' }),
  P(5.2, 1.0), P(4.9, 2.9, { look: [2, 2], wait: 1.5, label: 'Fim da visita — explore livremente' }),
];
const tour = { active: false, i: 0, wait: 0, turning: false };
function startTour() {
  tour.i = 0; tour.wait = 0;
  const w0 = TOUR[0];
  player.pos.copy(W(...w0.p)); player.pitch = -0.02;
  player.yaw = yawTo(w0.look[0] - w0.p[0], w0.look[1] - w0.p[1]);
  gyro.on = false; $('tGyro').classList.remove('on');
  flash('Visita virtual guiada');
}
function angLerp(a, b, k) { let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI; if (d < -Math.PI) d += Math.PI * 2; return a + d * k; }
function updateTour(dt) {
  const w = TOUR[tour.i];
  if (!w) { setMode('walk'); return; }
  const target = W(...w.p);
  const dx = target.x - player.pos.x, dz = target.z - player.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist > 0.05) {
    const step = Math.min(dist, 1.15 * dt);
    player.pos.x += (dx / dist) * step; player.pos.z += (dz / dist) * step;
    player.yaw = angLerp(player.yaw, Math.atan2(-dx, -dz), Math.min(1, dt * 3.2));
    player.bob += dt * 7;
    tour.wait = 0;
  } else {
    if (w.look) player.yaw = angLerp(player.yaw, yawTo(w.look[0] - w.p[0], w.look[1] - w.p[1]), Math.min(1, dt * 2.5));
    if (tour.wait === 0 && w.label) flash(w.label);
    tour.wait += dt;
    if (tour.wait >= (w.wait || 0)) { tour.i++; tour.wait = 0; if (tour.i >= TOUR.length) { setMode('walk'); toast('Visita concluída — pode caminhar livremente'); } }
  }
  rig.position.copy(player.pos);
  rig.rotation.y = player.yaw;
  fpCam.rotation.set(player.pitch, 0, 0);
  fpCam.position.y = 1.62 + Math.sin(player.bob) * 0.02;
}

// ---------------- Mini-mapa ----------------
const mm = $('minimap'), mctx = mm.getContext('2d');
const MAPB = { x1: -2, y1: -3, x2: 14, y2: 18.5 };
const mmScale = () => Math.min(mm.width / (MAPB.x2 - MAPB.x1), mm.height / (MAPB.y2 - MAPB.y1));
const mapBase = document.createElement('canvas');
function drawMapBase() {
  mapBase.width = mm.width; mapBase.height = mm.height;
  const c = mapBase.getContext('2d'), s = mmScale();
  const X = (x) => (x - MAPB.x1) * s, Y = (y) => (y - MAPB.y1) * s;
  c.fillStyle = '#2f4425'; c.fillRect(X(LOT.x1), Y(LOT.y1), (LOT.x2 - LOT.x1) * s, (LOT.y2 - LOT.y1) * s);
  c.fillStyle = '#6b6862'; c.fillRect(X(0), Y(14), 4.5 * s, 3 * s); c.fillRect(X(4.7), Y(11.6), 1 * s, 5.4 * s);
  for (const r of ROOMS) {
    if (!r.rect || r.id === 'jantar') continue;
    const [x1, y1, x2, y2] = r.id === 'sala' ? [5.7, 6.0, 12, 11.5] : r.rect;
    c.fillStyle = r.id === 'garagem' ? '#4a4a48' : '#d9d3c8';
    c.fillRect(X(x1), Y(y1), (x2 - x1) * s, (y2 - y1) * s);
    c.strokeStyle = '#2a2b2c'; c.lineWidth = Math.max(1.5, s * 0.15);
    c.strokeRect(X(x1), Y(y1), (x2 - x1) * s, (y2 - y1) * s);
  }
  c.fillStyle = '#3d3a35'; c.font = `600 ${Math.round(s * 0.62)}px Segoe UI, sans-serif`; c.textAlign = 'center';
  const lbl = { q1: 'Q1', q2: 'Q2', q3: 'Q3', bsuite: 'WC', bsocial: 'WC', cozinha: 'Cozinha', varanda: 'Varanda', sala: 'Sala', garagem: 'Garagem' };
  for (const r of ROOMS) if (lbl[r.id]) {
    const [x1, y1, x2, y2] = r.id === 'sala' ? [5.7, 6.0, 12, 11.5] : r.rect;
    c.fillStyle = r.id === 'garagem' ? '#ddd' : '#3d3a35';
    c.fillText(lbl[r.id], X((x1 + x2) / 2), Y((y1 + y2) / 2) + s * 0.2);
  }
}
let mmT = 0;
function drawMap(dt) {
  mmT += dt; if (mmT < 0.08) return; mmT = 0;
  if (mm.classList.contains('hidden')) return;
  mctx.clearRect(0, 0, mm.width, mm.height);
  mctx.drawImage(mapBase, 0, 0);
  const s = mmScale();
  const fp = state.mode === 'walk' || state.mode === 'tour';
  let px, py, ang;
  if (fp) { px = player.pos.x + 6; py = player.pos.z + 7; ang = rigYaw(); }
  else { px = controls.target.x + 6; py = controls.target.z + 7; ang = Math.atan2(-(controls.target.x - orbitCam.position.x), -(controls.target.z - orbitCam.position.z)) + Math.PI; ang = Math.atan2(orbitCam.position.x - controls.target.x, orbitCam.position.z - controls.target.z) + Math.PI; }
  const X = (px - MAPB.x1) * s, Y = (py - MAPB.y1) * s;
  mctx.save(); mctx.translate(X, Y); mctx.rotate(-ang);
  mctx.fillStyle = 'rgba(201,164,106,.35)';
  mctx.beginPath(); mctx.moveTo(0, 0); mctx.arc(0, 0, s * 3, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55); mctx.closePath(); mctx.fill();
  mctx.restore();
  mctx.fillStyle = '#c9a46a'; mctx.strokeStyle = '#fff'; mctx.lineWidth = 2;
  mctx.beginPath(); mctx.arc(X, Y, Math.max(4, s * 0.35), 0, Math.PI * 2); mctx.fill(); mctx.stroke();
}
mm.addEventListener('pointerdown', (e) => {
  e.stopPropagation();
  const r = mm.getBoundingClientRect(), s = mmScale();
  const x = ((e.clientX - r.left) / r.width) * mm.width / s + MAPB.x1;
  const y = ((e.clientY - r.top) / r.height) * mm.height / s + MAPB.y1;
  const room = ROOMS.find((q) => q.rect && x >= q.rect[0] && x <= q.rect[2] && y >= q.rect[1] && y <= q.rect[3] && q.id !== 'hall')
    || ROOMS.find((q) => q.rect && x >= q.rect[0] && x <= q.rect[2] && y >= q.rect[1] && y <= q.rect[3]);
  goRoom(room || ROOMS.find((q) => q.id === (y > 14 ? 'fachada' : 'jardim')));
});

// ---------------- Interface ----------------
let toastT = 0;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2400); }
function flash(name) { $('roomTag').innerHTML = `<b>${name}</b>`; state.lastRoom = name; state.flashT = 2.5; }

function goRoom(room) {
  if (!room) return;
  if (state.mode === 'interior' || state.mode === 'top') {
    if (room.rect) {
      const [x1, y1, x2, y2] = room.rect, cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      flyTo(W(cx + 1.5, cy + 6.5, 8.5), W(cx, cy, 0.3));
      toast(room.name);
      return;
    }
  }
  if (state.mode !== 'walk') setMode('walk');
  teleport(room);
}

function buildUI() {
  const cams = $('cams');
  for (const [name, [p, t]] of Object.entries(CAMS)) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = name;
    b.onclick = () => { if (state.mode !== 'exterior') setMode('exterior'); flyTo(p, t, 1.6); $('panel').classList.remove('open'); };
    cams.appendChild(b);
  }
  const rooms = $('rooms');
  for (const r of ROOMS) {
    const b = document.createElement('button'); b.className = 'chip'; b.textContent = r.name;
    b.onclick = () => goRoom(r);
    rooms.appendChild(b);
  }
  document.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => setMode(b.dataset.go)));
  $('hour').oninput = (e) => setHour(parseFloat(e.target.value));
  $('lightsIn').onchange = (e) => setLights('in', e.target.checked);
  $('lightsOut').onchange = (e) => setLights('out', e.target.checked);
  $('showWalls').onchange = (e) => { state.showWalls = e.target.checked; applyVisibility(); };
  $('showRoof').onchange = (e) => { state.showRoof = e.target.checked; applyVisibility(); };
  $('showMap').onchange = (e) => $('minimap').classList.toggle('hidden', !e.target.checked);
  const fs = $('floorSel');
  for (const k of Object.keys(FLOOR_OPTIONS)) { const o = document.createElement('option'); o.textContent = k; fs.appendChild(o); }
  fs.onchange = () => { M.floor.map = FLOOR_OPTIONS[fs.value](T); M.floor.roughness = fs.value.startsWith('Madeira') ? 0.5 : 0.2; M.floor.needsUpdate = true; };
  const sw = (box, opts, apply) => {
    Object.entries(opts).forEach(([name, col], i) => {
      const b = document.createElement('button'); b.className = 'sw' + (i === 0 ? ' on' : ''); b.style.background = col; b.title = name; b.setAttribute('aria-label', name);
      b.onclick = () => { box.querySelectorAll('.sw').forEach((x) => x.classList.remove('on')); b.classList.add('on'); apply(col); };
      box.appendChild(b);
    });
  };
  sw($('wallSw'), WALL_COLORS, (c) => M.wallIn.color.set(c));
  sw($('accSw'), ACCENT_COLORS, (c) => M.accent.color.set(c));
  $('menuBtn').onclick = () => $('panel').classList.add('open');
  $('closePanel').onclick = () => $('panel').classList.remove('open');
  $('shot').onclick = saveImage;
  // tácteis
  $('tGyro').onclick = toggleGyro;
  $('tJump').onclick = jump;
  $('tHome').onclick = () => teleport(ROOMS.find((r) => r.id === 'hall'));
  $('tExit').onclick = () => setMode('exterior');
  $('lnHint').textContent = isTouch
    ? 'Dica: use o joystick para andar, arraste o ecrã para olhar ou ligue o giroscópio.'
    : 'Dica: no passeio use WASD + rato. Escolha divisões no menu ou no mini-mapa.';
}

function saveImage() {
  renderer.render(scene, activeCam());
  const a = document.createElement('a');
  a.href = renderer.domElement.toDataURL('image/png');
  a.download = 'residencia-3d.png';
  a.click();
}

// teclado
addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  keys.add(e.code);
  if (state.mode !== 'walk' && state.mode !== 'tour') return;
  if (e.code === 'Space') { jump(); e.preventDefault(); }
  if (e.code === 'KeyR') teleport(ROOMS.find((r) => r.id === 'hall'));
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => keys.clear());

// rato: pointer lock ou arrastar
const cvs = renderer.domElement;
let drag = null;
cvs.addEventListener('mousedown', (e) => {
  if (state.mode !== 'walk' && state.mode !== 'tour') return;
  drag = { x: e.clientX, y: e.clientY, moved: 0 };
});
addEventListener('mouseup', () => {
  if (drag && drag.moved < 4 && state.mode === 'walk' && !document.pointerLockElement && !isTouch) {
    cvs.requestPointerLock?.();
  }
  drag = null;
});
addEventListener('mousemove', (e) => {
  if (state.mode !== 'walk' && state.mode !== 'tour') return;
  if (document.pointerLockElement === cvs) { look(e.movementX, e.movementY, 0.0022); return; }
  if (drag) { const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag.x = e.clientX; drag.y = e.clientY; drag.moved += Math.abs(dx) + Math.abs(dy); look(dx, dy, 0.004); }
});
document.addEventListener('pointerlockchange', () => { if (state.mode === 'walk') showHelp(); });
function look(dx, dy, k) {
  if (state.mode === 'tour') setMode('walk');
  if (remoteActive()) { remote.baseYaw -= dx * k; return; }
  if (gyro.on) { gyro.offset -= dx * k; return; }
  player.yaw -= dx * k;
  player.pitch = THREE.MathUtils.clamp(player.pitch - dy * k, -1.35, 1.35);
}

// toque: joystick + olhar
const joyEl = $('joy'), knob = $('knob');
let joyId = null, lookId = null, lookLast = null;
joyEl.addEventListener('touchstart', (e) => { e.preventDefault(); const t = e.changedTouches[0]; joyId = t.identifier; moveJoy(t); }, { passive: false });
function moveJoy(t) {
  const r = joyEl.getBoundingClientRect();
  let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
  const max = r.width / 2 - 14, l = Math.hypot(dx, dy);
  if (l > max) { dx *= max / l; dy *= max / l; }
  knob.style.transform = `translate(${dx}px,${dy}px)`;
  joy.x = dx / max; joy.y = -dy / max;
}
cvs.addEventListener('touchstart', (e) => {
  if (state.mode !== 'walk' && state.mode !== 'tour') return;
  const t = e.changedTouches[0]; if (lookId === null) { lookId = t.identifier; lookLast = { x: t.clientX, y: t.clientY }; }
}, { passive: true });
addEventListener('touchmove', (e) => {
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) moveJoy(t);
    else if (t.identifier === lookId) { look(t.clientX - lookLast.x, t.clientY - lookLast.y, 0.005); lookLast = { x: t.clientX, y: t.clientY }; }
  }
}, { passive: true });
const endTouch = (e) => {
  for (const t of e.changedTouches) {
    if (t.identifier === joyId) { joyId = null; joy.x = joy.y = 0; knob.style.transform = ''; }
    if (t.identifier === lookId) lookId = null;
  }
};
addEventListener('touchend', endTouch); addEventListener('touchcancel', endTouch);

// ---------------- WebXR ----------------
if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported('immersive-vr').then((ok) => {
    if (!ok) return;
    const b = VRButton.createButton(renderer);
    $('vrSlot').appendChild(b);
    renderer.xr.addEventListener('sessionstart', () => { setMode('walk'); fpCam.position.y = 0; rig.rotation.y = player.yaw; });
    renderer.xr.addEventListener('sessionend', () => { fpCam.position.y = 1.62; });
  }).catch(() => {});
}
renderer.xr.setReferenceSpaceType('local-floor');

// ---------------- Ciclo ----------------
const activeCam = () => (state.mode === 'walk' || state.mode === 'tour' || renderer.xr.isPresenting ? fpCam : orbitCam);
function fitCams() {
  const asp = innerWidth / innerHeight;
  orbitCam.fov = asp < 1 ? Math.min(75, 45 / Math.pow(asp, 0.6)) : 45;
  fpCam.fov = asp < 1 ? 80 : 72;
  for (const c of [orbitCam, fpCam]) { c.aspect = asp; c.updateProjectionMatrix(); }
}
fitCams();
addEventListener('resize', () => {
  fitCams();
  renderer.setSize(innerWidth, innerHeight);
});
let lastT = performance.now();
let roomT = 0;
function tick() {
  const now = performance.now(); const dt = Math.min((now - lastT) / 1000, 0.05); lastT = now;
  if (tween) {
    tween.k = Math.min(1, tween.k + dt / tween.dur);
    const e = tween.k < 0.5 ? 4 * tween.k ** 3 : 1 - (-2 * tween.k + 2) ** 3 / 2;
    orbitCam.position.lerpVectors(tween.p0, tween.p1, e);
    controls.target.lerpVectors(tween.t0, tween.t1, e);
    if (tween.k >= 1) tween = null;
  }
  const fp = state.mode === 'walk' || state.mode === 'tour' || renderer.xr.isPresenting;
  if (state.mode === 'tour' && !renderer.xr.isPresenting) updateTour(dt);
  else if (fp) updatePlayer(dt);
  else controls.update();
  if (fp) {
    roomT += dt;
    if (state.flashT > 0) state.flashT -= dt;
    else if (roomT > 0.3) { roomT = 0; const n = currentRoom(player.pos); if (n !== state.lastRoom) { state.lastRoom = n; $('roomTag').innerHTML = `<b>${n}</b>`; sendToPhone(['room', n]); } }
  }
  drawMap(dt);
  renderer.render(scene, activeCam());
}

// ---------------- Arranque ----------------
buildUI();
buildRemoteUI();
drawMapBase();
setHour(parseFloat(params.get('hora') || 15));
updateEnv();
setMode('landing');
const start = params.get('modo');
if (SHOT) {
  document.body.classList.add('shot');
  setMode('exterior'); tween = null;
  const [p, t] = CAMS[params.get('cam') || 'Fachada principal'];
  orbitCam.position.copy(p); controls.target.copy(t); controls.update();
} else if (['walk', 'exterior', 'tour', 'interior', 'top'].includes(start)) setMode(start);
renderer.setAnimationLoop(tick);
ldp.style.width = '100%';
setTimeout(() => { $('loader').classList.add('out'); setTimeout(() => $('loader').remove(), 700); }, 300);
window.app = { THREE, scene, renderer, state, remote, setMode, setHour, goRoom, ROOMS, player, house, orbitCam, controls, collides, tour,
  simulate(sec) { for (let t = 0; t < sec; t += 0.05) { if (state.mode === 'tour') updateTour(0.05); else updatePlayer(0.05); } renderer.render(scene, activeCam()); return { mode: state.mode, i: tour.i, x: +(player.pos.x + 6).toFixed(2), y: +(player.pos.z + 7).toFixed(2), room: currentRoom(player.pos) }; } };
