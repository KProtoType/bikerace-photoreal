// Photorealistic vehicles & riders: loads Blender GLBs via CORS from ASSET_BASE,
// applies automotive clearcoat paint, HDR chrome/visor reflections, self-shadowing,
// dynamic brake light flares, player headlight SpotLight beam, under-chassis contact shadows,
// and subtle suspension fork-dive / acceleration squat.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { PERF, ASSET_BASE } from './perf.js';

const loader = new GLTFLoader();
loader.setCrossOrigin('anonymous');

const BIKE_PAINT_GAIN = 1.9, TRAFFIC_PAINT_GAIN = 1.9;
export const assets = { bike: null, rider: null, traffic: {} };

export async function loadVehicleAssets(onProgress) {
  const kinds = ['sedan', 'pickup', 'wagon', 'boxtruck'];
  const names = ['bike-v4', 'rider-v1'].concat(kinds.map((k) => 'traffic-' + k));
  let n = 0;
  const res = await Promise.all(names.map((nm) => new Promise((ok, fail) =>
    loader.load(ASSET_BASE + 'assets/models/' + nm + '.glb', (g) => { n++; onProgress && onProgress(n / names.length); ok(g); }, undefined, fail)
  )));
  assets.bike = res[0].scene;
  prepareSuspension(assets.bike);
  assets.rider = res[1].scene;
  kinds.forEach((k, i) => (assets.traffic[k] = res[i + 2].scene));
}

// The source GLB has separate wheels but the fork sliders, front fender
// and swingarm are part of the frame. Build shared displacement weights
// once in model space so those pieces stay attached to each axle.
function prepareSuspension(bike) {
  bike.getObjectByName('body').traverse(node => {
    if (!node.isMesh) return;
    const g = node.geometry, pos = g.attributes.position;
    const front = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    const rear = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
    const smooth = THREE.MathUtils.smoothstep;
    let moving = false;
    for (let i = 0; i < pos.count; i++) {
      const z = pos.getZ(i), y = pos.getY(i);
      const slider = smooth(z, 0.44, 0.65) * (1 - smooth(y, 0.43, 0.84));
      const fender = node.material.name === 'Paint' && z > 0.52 && y < 0.84;
      const arm = smooth(-z, 0.23, 0.73) * (1 - smooth(y, 0.41, 0.69));
      const fork = fender ? 1 : slider;
      if (!fork && !arm) continue;
      moving = true;
      front.setXYZ(i, 0, fork, -0.36 * fork);
      rear.setXYZ(i, 0, arm, -0.17 * arm);
    }
    if (moving) {
      g.morphTargetsRelative = true;
      g.morphAttributes.position = [front, rear];
      node.updateMorphTargets();
    }
  });
}

// Shared soft directional contact shadow texture
let sharedBlobTex = null;
function getBlobTex() {
  if (sharedBlobTex) return sharedBlobTex;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const gr = g.createRadialGradient(64, 64, 6, 64, 64, 58);
  gr.addColorStop(0, 'rgba(0,0,0,0.88)');
  gr.addColorStop(0.55, 'rgba(0,0,0,0.46)');
  gr.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  sharedBlobTex = new THREE.CanvasTexture(c);
  return sharedBlobTex;
}

// Upgrade a cloned GLTF material to photorealistic car-show PBR while remembering baseline values for Original compare mode
function tuneMaterial(m, kind, isPhotoreal) {
  const nm = m.name || '';
  if (!m.userData._base) {
    m.userData._base = {
      clearcoat: m.clearcoat || 0,
      clearcoatRoughness: m.clearcoatRoughness != null ? m.clearcoatRoughness : 0.45,
      roughness: m.roughness != null ? m.roughness : 0.6,
      metalness: m.metalness != null ? m.metalness : 0,
      envMapIntensity: 1.0,
      emissiveIntensity: m.emissiveIntensity != null ? m.emissiveIntensity : 1.0
    };
  }
  const b = m.userData._base;
  if (!isPhotoreal) {
    if ('clearcoat' in m) { m.clearcoat = b.clearcoat; m.clearcoatRoughness = b.clearcoatRoughness; }
    m.roughness = b.roughness;
    m.metalness = b.metalness;
    m.envMapIntensity = 1.0;
    if (m.emissiveIntensity !== undefined) m.emissiveIntensity = b.emissiveIntensity;
    return;
  }
  if (nm === 'Paint' || nm === 'PaintAccent') {
    if ('clearcoat' in m) { m.clearcoat = kind === 'bike' ? 0.94 : 0.85; m.clearcoatRoughness = kind === 'bike' ? 0.075 : 0.14; }
    m.metalness = Math.max(b.metalness, kind === 'bike' ? 0.32 : 0.18);
    m.roughness = Math.min(b.roughness, kind === 'bike' ? 0.34 : 0.42);
    m.envMapIntensity = kind === 'bike' ? 1.85 : 1.55;
  } else if (/Chrome|MirrorGlass|ExhaustSteel|BrakeDisc|Aluminium|FinAlloy/.test(nm)) {
    m.envMapIntensity = nm === 'Chrome' || nm === 'MirrorGlass' ? 2.3 : 1.8;
    m.roughness = Math.min(b.roughness, nm === 'Chrome' || nm === 'MirrorGlass' ? 0.08 : 0.24);
  } else if (nm === 'HelmetPaint' || nm === 'Visor') {
    if ('clearcoat' in m) { m.clearcoat = 1.0; m.clearcoatRoughness = nm === 'Visor' ? 0.02 : 0.06; }
    m.envMapIntensity = nm === 'Visor' ? 2.5 : 1.85;
  } else if (/Suit|BootLeather|Leather|Glove/.test(nm)) {
    m.envMapIntensity = 1.25;
    m.roughness = Math.min(b.roughness, 0.56);
  } else if (/Glass|Window|Windshield/.test(nm)) {
    m.envMapIntensity = 2.2;
    m.roughness = Math.min(b.roughness, 0.06);
  } else if (nm === 'HeadlightBulb') {
    m.emissiveIntensity = 4.2;
    m.envMapIntensity = 1.4;
  } else if (nm === 'TailLight') {
    m.emissiveIntensity = 2.6;
    m.envMapIntensity = 1.3;
  } else {
    m.envMapIntensity = 1.2;
  }
}

function cloneBike(src, hex) {
  const root = src.clone(true), mats = [], allMats = [], tailMats = [], headMats = [], cache = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    if (!cache.has(old)) {
      const m = old.clone();
      if (old.name === 'Paint') {
        m.color.set(hex);
        const q = {}; m.color.getHSL(q);
        m.color.setHSL(q.h, Math.min(1, q.s * 0.82), q.l * 0.82);
        m.color.multiplyScalar(BIKE_PAINT_GAIN);
      }
      tuneMaterial(m, 'bike', PERF.photoreal);
      cache.set(old, m);
      allMats.push(m);
      if (old.name === 'TailLight') tailMats.push(m);
      else if (old.name === 'HeadlightBulb') headMats.push(m);
      if (!/TailLight|Amber|HeadlightBulb|HeadlightLens/.test(old.name)) mats.push(m);
    }
    o.material = cache.get(old);
    o.castShadow = true;
    o.receiveShadow = PERF.photoreal && PERF.selfShadows;
  });
  return { root, mats, allMats, tailMats, headMats };
}

function cloneTraffic(src, hex) {
  const root = src.clone(true), mats = [], tailMats = [], cache = new Map();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const old = o.material;
    if (!cache.has(old)) {
      const m = old.clone();
      if (old.name === 'Paint') m.color.set(hex).multiplyScalar(TRAFFIC_PAINT_GAIN);
      tuneMaterial(m, 'traffic', PERF.photoreal);
      cache.set(old, m);
      mats.push(m);
      if (/Tail|Brake|RearLight/i.test(old.name || '')) tailMats.push(m);
    }
    o.material = cache.get(old);
    o.castShadow = true;
    o.receiveShadow = PERF.photoreal && PERF.selfShadows;
  });
  return { root, mats, tailMats };
}

// ------------------------------------------------------------------ two-bone IK helper
const _d = new THREE.Vector3(), _p = new THREE.Vector3();
function ik2(root, tgt, l1, l2, pole, out) {
  _d.subVectors(tgt, root); let dist = _d.length(); _d.multiplyScalar(1 / Math.max(dist, 1e-5));
  if (dist > l1 + l2 - 0.002) {
    dist = l1 + l2 - 0.002;
    tgt.copy(root).addScaledVector(_d, dist);
  }
  dist = Math.max(dist, 0.08);
  const a = (l1 * l1 - l2 * l2 + dist * dist) / (2 * dist), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _p.copy(pole).addScaledVector(_d, -pole.dot(_d)); if (_p.lengthSq() < 1e-6) _p.set(0, 0, 1); _p.normalize();
  out.copy(root).addScaledVector(_d, a).addScaledVector(_p, h);
  return out;
}
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3(), _bm = new THREE.Matrix4();
function placePart(obj, a, b, front) {
  _by.subVectors(b, a).normalize();
  _bz.copy(front).addScaledVector(_by, -front.dot(_by));
  if (_bz.lengthSq() < 1e-6) _bz.set(0, 0, 1).addScaledVector(_by, -_by.z);
  _bz.normalize(); _bx.crossVectors(_by, _bz);
  _bm.makeBasis(_bx, _by, _bz); obj.quaternion.setFromRotationMatrix(_bm); obj.position.copy(a);
}

// ------------------------------------------------------------------ rider
function riderColours(suit, helmet) {
  const acc = new THREE.Color(suit), hsl = {}; acc.getHSL(hsl); acc.setHSL(hsl.h, hsl.s * 0.82, hsl.l * 0.8);
  const base = new THREE.Color(0.05, 0.045, 0.042).lerp(new THREE.Color(suit), 0.07);
  const hc = new THREE.Color(helmet); hc.getHSL(hsl); hc.setHSL(hsl.h, hsl.s * 0.88, hsl.l * 0.86);
  const cl = (c) => { c.r = Math.min(1, c.r); c.g = Math.min(1, c.g); c.b = Math.min(1, c.b); return c; };
  return { Suit: cl(base.multiplyScalar(3.2)), SuitAccent: cl(acc.multiplyScalar(2.6)), HelmetPaint: cl(hc.multiplyScalar(1.25)) };
}

function buildRider(suit, helmet) {
  const mats = [], cache = new Map(), col = riderColours(suit, helmet);
  const part = (name) => {
    const o = assets.rider.getObjectByName(name).clone(true);
    o.traverse((m) => {
      if (!m.isMesh) return;
      const old = m.material;
      if (!cache.has(old)) {
        const c = old.clone();
        if (col[old.name]) c.color.copy(col[old.name]);
        tuneMaterial(c, 'rider', PERF.photoreal);
        cache.set(old, c); mats.push(c);
      }
      m.material = cache.get(old);
      m.castShadow = true;
      m.receiveShadow = PERF.photoreal && PERF.selfShadows;
    });
    o.position.set(0, 0, 0); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1);
    return o;
  };
  const root = new THREE.Group(), torso = new THREE.Group(), neck = new THREE.Group();
  root.add(torso); torso.add(part('torso')); neck.position.set(0, 0.6, 0.03); torso.add(neck); neck.add(part('head'));
  const pelvis = part('pelvis'); root.add(pelvis);
  const side = (n) => ({ up: part('upperarm_' + n), fo: part('forearm_' + n), hand: part('hand_' + n) });
  const lside = (n) => ({ th: part('thigh_' + n), sh: part('shin_' + n), boot: part('boot_' + n) });
  const arms = [side('R'), side('L')], legs = [lside('R'), lside('L')];
  arms.forEach((a) => root.add(a.up, a.fo, a.hand)); legs.forEach((l) => root.add(l.th, l.sh, l.boot));
  return { root, torso, neck, legs, arms, pelvis, mats };
}

const limit = THREE.MathUtils.clamp, mix = THREE.MathUtils.lerp;
const HAND = [new THREE.Vector3(-0.375, 1.15, 0.345), new THREE.Vector3(0.375, 1.15, 0.345)];
const PEG = [new THREE.Vector3(-0.3, 0.41, -0.17), new THREE.Vector3(0.3, 0.41, -0.17)];
const LA1 = 0.30, LA2 = 0.285, LL1 = 0.43, LL2 = 0.42;
const PV = new THREE.Vector3(), _s = new THREE.Vector3(), _e = new THREE.Vector3(), _t = new THREE.Vector3(), _h = new THREE.Vector3(), _pole = new THREE.Vector3(), _k = new THREE.Vector3();
const _f = new THREE.Vector3(), _w = new THREE.Vector3(), _dir = new THREE.Vector3(), _yb = new THREE.Vector3();

function poseRider(R, o) {
  const p = o.pose;
  const tuck = p ? p.tuck : 0.7 * o.speedK, brace = p ? p.brace : 0;
  const hang = p ? p.hang : o.lean, gaze = p ? p.gaze : hang;
  const rise = p ? p.rise : 0, breath = p ? Math.sin(p.breath) * (1 - tuck) : 0;
  const fall = o.fall || 0;
  const T = R.torso;
  const shift = -hang * 0.105 * (1 - fall);
  const lift = 0.095 * rise + 0.004 * breath;
  const slide = 0.045 * brace - 0.026 * tuck;
  const tilt = mix(0.57 + 0.45 * tuck - 0.14 * brace + 0.08 * rise + 0.009 * breath, 0.44, fall);
  let twist = -gaze * 0.18, roll = hang * 0.2, kickSide = 0, kickE = 0, punchSide = 0, punchE = 0;
  if (o.atk) {
    const t = o.atk.p, e = Math.sin(Math.PI * 0.5 * (t < 0.4 ? t / 0.4 : (1 - t) / 0.6));
    if (o.atk.type === 'kick') { kickSide = o.atk.side; kickE = e; }
    else { punchSide = o.atk.side; punchE = e; }
    twist -= punchSide * 0.55 * punchE;
    roll += 0.19 * (punchSide * punchE - kickSide * kickE);
  }
  // Local +X points to the rider's left. Shift the pelvis first, then aim
  // the helmet into the bend while keeping the eyes closer to level.
  R.pelvis.position.set(shift, 0.89 + lift, -0.32 + slide);
  R.pelvis.rotation.set(0.07 * tuck, -0.11 * hang, 0.09 * hang);
  T.position.set(shift, 0.92 + lift, -0.30 + slide);
  T.rotation.set(tilt, twist, roll, 'ZXY');
  R.neck.rotation.set(-tilt + 0.12 + 0.25 * fall, -gaze * 0.36 - twist * 0.35,
    -0.46 * o.lean - roll * 0.55, 'XYZ');
  T.updateMatrix();

  for (let i = 0; i < 2; i++) {
    const sd = i === 0 ? 1 : -1;
    _s.set(-sd * 0.2, 0.47, 0).applyMatrix4(T.matrix);
    _t.set(HAND[i].x, HAND[i].y, HAND[i].z - 0.07);
    if (punchSide === sd) _t.lerp(_w.set(-sd * 1.01, 1.26, 0.28), punchE);
    if (fall) _t.lerp(_w.set(-sd * 0.15, 1.4, 0.14), fall);
    _pole.set(-sd * (0.9 + 0.22 * brace), -0.6 - 0.32 * tuck, -0.3);
    if (fall) _pole.lerp(_w.set(-sd * 0.11, -1, 0.2), fall);
    ik2(_s, _t, LA1, LA2, _pole, _e);
    _dir.subVectors(_t, _s).normalize(); _f.copy(_pole).addScaledVector(_dir, -_pole.dot(_dir)).normalize().negate();
    const A = R.arms[i]; placePart(A.up, _s, _e, _f); placePart(A.fo, _e, _t, _f);
    _w.subVectors(_t, _e).normalize(); _yb.copy(_t).addScaledVector(_w, 0.1); placePart(A.hand, _t, _yb, _f);

    _h.set(shift - sd * 0.11, 0.87 + lift, -0.34 + slide);
    _t.set(PEG[i].x, PEG[i].y + 0.1, PEG[i].z - 0.09);
    // Left boot supports the bike on the grid, then returns to the peg.
    const planted = i === 1 ? (1 - THREE.MathUtils.smoothstep(o.speedK, 0.005, 0.11)) * (1 - fall) : 0;
    if (planted) _t.lerp(_w.set(0.45, 0.117, -0.25), planted);
    if (kickSide === sd) _t.lerp(_w.set(-sd * 0.92, 0.94, 0.04), kickE);
    if (fall) _t.lerp(_w.set(-sd * 0.14, 0.33 + 0.08 * sd, -0.46), fall);
    const inside = Math.max(0, sd * hang);
    _pole.set(-sd * (0.35 + 0.99 * inside), 0.25, 1);
    if (fall) _pole.lerp(_w.set(-sd * 0.09, 0.25, 1), fall);
    ik2(_h, _t, LL1, LL2, _pole, _k);
    _dir.subVectors(_t, _h).normalize(); _f.copy(_pole).addScaledVector(_dir, -_pole.dot(_dir)).normalize();
    const L = R.legs[i]; placePart(L.th, _h, _k, _f); placePart(L.sh, _k, _t, _f);
    L.boot.position.copy(_t);
    if (kickE > 0 && kickSide === sd) {
      _yb.set(0, 1, 0).lerp(_w.subVectors(_k, _t).normalize(), kickE).normalize();
      _bz.set(0, 0, 1); placePart(L.boot, _t, _yb.add(_t), _bz);
    } else L.boot.rotation.set(0, -sd * inside * 0.23, 0);
  }
}

function sortParts(group, skip) {
  const small = [], v = new THREE.Vector3(); group.updateMatrixWorld(true);
  group.traverse((o) => {
    if (!o.isMesh || o === skip) return;
    if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    const r = o.geometry.boundingSphere.radius * o.getWorldScale(v).x;
    if (r < 0.3) small.push(o); if (r < 0.1) o.castShadow = false;
  });
  return small;
}
function setFar(rig, f) { if (rig.isFar === f) return; rig.isFar = f; for (const o of rig.small) { o.visible = f < 2; if (o.geometry.boundingSphere.radius >= 0.1) o.castShadow = f < 1; } }

// Bake a neutral pose from a fresh race rig once. The ghost costs one draw call
// and owns no lights, shadows, collision bodies, or copies of the bike textures.
export function makeGhostBike(rig) {
  poseRider(rig.rider, { lean: 0, speedK: 0.8 });
  rig.lean.updateWorldMatrix(true, true);
  const inverse = rig.lean.matrixWorld.clone().invert(), local = new THREE.Matrix4();
  const vertex = new THREE.Vector3(), vertices = [];
  rig.lean.traverse((node) => {
    if (!node.isMesh || node.geometry.boundingSphere.radius < 0.10) return;
    const geometry = node.geometry, points = geometry.getAttribute('position'), index = geometry.index;
    local.multiplyMatrices(inverse, node.matrixWorld);
    const count = index ? index.count : points.count;
    for (let i = 0; i < count; i++) {
      vertex.fromBufferAttribute(points, index ? index.getX(i) : i).applyMatrix4(local);
      vertices.push(vertex.x, vertex.y, vertex.z);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({
    color: '#96f1ff', emissive: '#38707b', transparent: true, opacity: 0.36, depthWrite: false
  }));
  mesh.name = 'Personal best ghost'; mesh.visible = false;
  return mesh;
}

// ------------------------------------------------------------------ RacerRig (bike + rider + dynamic lights + suspension)
export class RacerRig {
  constructor(look, isPlayer) {
    this.isPlayer = !!isPlayer;
    this.group = new THREE.Group();
    this.lean = new THREE.Group();
    this.group.add(this.lean);

    const b = cloneBike(assets.bike, look.body);
    this.bike = b.root;
    this.mats = b.mats.slice();
    this.allBikeMats = b.allMats;
    this.tailMats = b.tailMats;
    this.headMats = b.headMats;
    this.chassis = new THREE.Group();
    this.lean.add(this.chassis);
    this.chassis.add(this.bike);
    this.flex = [];
    this.bike.traverse(o => { if (o.morphTargetInfluences) this.flex.push(o); });

    this.wheelF = this.bike.getObjectByName('wheel-front');
    this.wheelB = this.bike.getObjectByName('wheel-back');
    this.lean.add(this.wheelF, this.wheelB);

    this.rider = buildRider(look.suit, look.helmet);
    this.chassis.add(this.rider.root);
    this.rider.mats.forEach((m) => this.mats.push(m));
    this.crashed = false; this.yaw = 0;
    this.floor = new THREE.Group();
    this.floor.visible = false;

    // Multi-layer soft contact shadow (tight dark core + wide soft penumbra)
    const bt = getBlobTex();
    this.blob = new THREE.Mesh(
      new THREE.PlaneGeometry(1.35, 2.9),
      new THREE.MeshBasicMaterial({ map: bt, transparent: true, depthWrite: false, opacity: 0.92, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
    );
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.03;
    this.group.add(this.blob);
    this.riderShadow = this.blob.clone();
    this.riderShadow.scale.set(0.85, 0.62, 1);
    this.floor.add(this.riderShadow);

    // Player dynamic headlight SpotLight (casts real warm beam on road & traffic, extra vivid in Golden Hour & Post-Rain!)
    this.headlight = null;
    if (this.isPlayer) {
      this.headlight = new THREE.SpotLight('#fff0d2', 0, 48, 0.56, 0.65, 1.35);
      this.headlight.position.set(0, 1.05, 0.85);
      this.headlight.target.position.set(0, 0.0, 22);
      this.chassis.add(this.headlight, this.headlight.target);
    }

    this.riderFrame = {};
    this.inverse = new THREE.Quaternion();
    this.floorAngles = new THREE.Euler();
    this.small = sortParts(this.group, this.blob);
    this.group.add(this.floor);
  }

  applyLookMode(photoreal) {
    for (const m of this.allBikeMats) tuneMaterial(m, 'bike', photoreal);
    for (const m of this.rider.mats) tuneMaterial(m, 'rider', photoreal);
    const recv = photoreal && PERF.selfShadows;
    this.group.traverse((o) => { if (o.isMesh && o !== this.blob) o.receiveShadow = recv; });
  }

  dispose() {
    for (const material of this.allBikeMats.concat(this.rider.mats)) material.dispose();
    this.blob.geometry.dispose(); this.blob.material.dispose();
    if (this.headlight) this.headlight.dispose();
  }

  far(f) { setFar(this, f); }
  setFlash(v) { const e = Math.min(1, v); for (const m of this.mats) m.emissive && m.emissive.setRGB(0.9 * e, 0.12 * e, 0.05 * e); }

  update(r, fr, dt) {
    const g = this.group, th = fr.th;
    g.position.set(fr.x, fr.y, fr.z);
    g.rotation.set(0, 0, 0); g.rotation.order = 'YXZ';
    g.rotation.y = Math.PI - th; g.rotation.x = -fr.pitch;
    const suspension = r.suspension;
    const distance = r.z * window.TB.C.S;
    const steer = r.crashT >= 0 ? 0 : ((r.steer || 0) - r.lean) * 0.09;
    this.wheelF.rotation.set(distance / 0.325, steer, 0, 'YXZ');
    this.wheelB.rotation.x = distance / 0.338;
    this.setFlash(r.flash > 0 ? r.flash / 0.3 : 0);
    g.visible = !(r.shield > 0 && r.crashT < 0 && Math.floor(r.shield * 10) % 2 === 0);

    // Dynamic brake light flare & player headlight intensity
    const braking = r.crashT < 0 && (r.brake || (suspension && suspension.accel < -5));
    const tailGlow = PERF.photoreal ? (braking ? 9.5 : (PERF.weather === 'rain' ? 3.8 : PERF.weather === 'golden' ? 3.2 : 2.3)) : 2.0;
    for (const m of this.tailMats) m.emissiveIntensity = tailGlow;
    if (this.headlight) {
      const hlOn = PERF.photoreal && PERF.headlightSpot && r.crashT < 0;
      const hlInt = PERF.weather === 'rain' ? 32 : PERF.weather === 'golden' ? 22 : 9;
      this.headlight.intensity = hlOn ? hlInt : 0;
    }

    if (r.crashT >= 0) {
      if (!this.crashed) this.beginCrash();
      this.stepCrash(r, fr);
      return;
    }
    if (this.crashed) this.endCrash();

    const wob = Math.sin(r.wobPh) * r.wob * 0.12;
    const lean = limit(r.lean, -1, 1);
    const yawT = suspension ? limit(Math.atan2(suspension.lateral, Math.max(4, r.speed * window.TB.C.S)), -0.29, 0.29) : 0;
    this.yaw = mix(this.yaw, yawT, 1 - Math.exp(-dt * 10));
    this.lean.rotation.set(0, -this.yaw, lean * 0.55 + fr.bank + wob, 'YXZ');
    this.lean.position.set(0, 0, 0);
    this.blob.rotation.set(-Math.PI / 2, 0, this.yaw);
    if (suspension) {
      if (suspension.roadPitch !== null) g.rotation.x = -suspension.roadPitch;
      this.suspend(suspension);
    }
    poseRider(this.rider, { pose: r.pose, lean, speedK: r.speed / Math.max(1, r.maxSp),
      atk: r.atkT > 0 ? { type: r.atkType, side: r.atkSide, p: 1 - r.atkT / r.atkDur } : null });
  }

  suspend(s) {
    const front = s ? s.front.travel : 0, rear = s ? s.rear.travel : 0;
    this.chassis.rotation.x = s ? s.pitch : 0;
    this.chassis.position.y = s ? s.heave : 0;
    this.wheelF.position.z = 0.82 - 0.36 * front + 0.325 * this.chassis.rotation.x;
    this.wheelB.position.z = -0.76 - 0.17 * rear + 0.338 * this.chassis.rotation.x;
    for (const mesh of this.flex) {
      mesh.morphTargetInfluences[0] = front;
      mesh.morphTargetInfluences[1] = rear;
    }
  }

  beginCrash() {
    this.crashed = true;
    this.floor.visible = true;
    this.floor.add(this.rider.root);
    this.suspend(null);
  }

  stepCrash(r, fr) {
    const f = r.fall, b = f.rider, t = f.time;
    const bounce = f.hard ? 0.15 * f.hit * Math.abs(Math.sin(t * 15)) * Math.exp(-3 * t) : 0;
    this.lean.rotation.set(0, f.yaw, f.roll + fr.bank, 'YXZ');
    // A tilted bike rests on a bar and a footpeg rather than its axle.
    this.lean.position.set(0, bounce + Math.max(0, 0.36 * Math.abs(Math.sin(f.roll)) - 0.55 * Math.cos(f.roll)), 0);
    this.blob.rotation.z = f.yaw;

    // Sample the rider's own patch of road, including its bank. The rider can
    // land on a different part of a bend from the sliding bike.
    const rf = window.TB.road.frame(b.z, b.x, this.riderFrame);
    const inv = this.inverse.copy(this.group.quaternion).invert();
    this.floor.position.set(rf.x - fr.x, rf.y - fr.y, rf.z - fr.z).applyQuaternion(inv);
    this.floor.quaternion.setFromEuler(this.floorAngles.set(-rf.pitch, Math.PI - rf.th, rf.bank, 'YXZ')).premultiply(inv);
    const R = this.rider, root = R.root;
    const fold = THREE.MathUtils.smoothstep(t, 0, 0.29);
    poseRider(R, { lean: f.lean * (1 - fold), speedK: 0.6, fall: fold });
    root.rotation.set(b.pitch, b.yaw, b.roll, 'YXZ');
    root.position.copy(R.pelvis.position).applyQuaternion(root.quaternion).negate();
    // Keep the helmet, elbows, knees and boots above the contact plane.
    let clearance = 0.14;
    const support = (point, radius) => {
      PV.copy(point).applyQuaternion(root.quaternion).add(root.position);
      clearance = Math.max(clearance, radius - PV.y);
    };
    _s.set(0, 0.69, 0.05).applyMatrix4(R.torso.matrix);
    support(_s, 0.15);
    for (let i = 0; i < 2; i++) {
      support(R.arms[i].up.position, 0.085); support(R.arms[i].fo.position, 0.07);
      support(R.arms[i].hand.position, 0.075); support(R.legs[i].sh.position, 0.10);
      support(R.legs[i].boot.position, 0.12);
    }
    root.position.y += Math.max(clearance, b.y);
    this.riderShadow.rotation.z = b.yaw;
  }

  endCrash() {
    this.crashed = false; this.yaw = 0;
    const root = this.rider.root;
    this.chassis.add(root);
    this.floor.visible = false;
    root.position.set(0, 0, 0); root.rotation.set(0, 0, 0);
  }
}

// ------------------------------------------------------------------ TrafficRig (with under-chassis contact shadow & self-shadowing)
const TRAFFIC_SHADOW = { sedan: [2.3, 5.2], wagon: [2.35, 5.5], pickup: [2.5, 5.9], boxtruck: [2.9, 7.6] };
export class TrafficRig {
  constructor(t) {
    const src = assets.traffic[t.kind] || assets.traffic.sedan, c = cloneTraffic(src, t.color);
    this.group = new THREE.Group(); this.car = c.root; this.group.add(this.car);
    this.wheels = []; this.car.traverse((o) => { if (o.name && o.name.startsWith('wheel')) this.wheels.push(o); });
    this.spin = 0; this.mats = c.mats; this.tailMats = c.tailMats;
    this.R = t.kind === 'boxtruck' ? 0.5 : t.kind === 'pickup' ? 0.405 : t.kind === 'wagon' ? 0.372 : 0.322;

    // Grounded soft under-chassis contact occlusion (prevents cars looking like they float!)
    const dims = TRAFFIC_SHADOW[t.kind] || TRAFFIC_SHADOW.sedan;
    this.blob = new THREE.Mesh(
      new THREE.PlaneGeometry(dims[0], dims[1]),
      new THREE.MeshBasicMaterial({ map: getBlobTex(), transparent: true, depthWrite: false, opacity: 0.84, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 })
    );
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.035;
    this.blob.visible = PERF.photoreal;
    this.group.add(this.blob);

    this.small = sortParts(this.group, this.blob);
  }

  applyLookMode(photoreal) {
    for (const m of this.mats) tuneMaterial(m, 'traffic', photoreal);
    const recv = photoreal && PERF.selfShadows;
    this.group.traverse((o) => { if (o.isMesh && o !== this.blob) o.receiveShadow = recv; });
    this.blob.visible = photoreal;
  }

  dispose() {
    for (const material of this.mats) material.dispose();
    this.blob.geometry.dispose(); this.blob.material.dispose();
  }

  far(f) { setFar(this, f); }
  update(t, fr, dt) {
    const g = this.group; g.position.set(fr.x, fr.y, fr.z); g.rotation.order = 'YXZ'; g.rotation.set(-fr.pitch, Math.PI - fr.th, fr.bank);
    this.spin += t.speed * 0.004 / this.R * dt; for (const w of this.wheels) w.rotation.x = this.spin;
  }
}
