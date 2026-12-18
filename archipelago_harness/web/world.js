// An optional 3D background: one island per bot, around a hub island for the first bot.
//   import { mountWorld } from '/harness/world.js';
//   const world = mountWorld({ canvas, labels, bots, onPick: id => chat.open(id), getInsets });
//   world?.setActive('planner');      // null when WebGL isn't available
// getInsets() says how much of the canvas the page covers ({ left, right, top, bottom } in px),
// so the camera centres islands in the part you can see.
import * as THREE from './vendor/three/three.module.js';

const C = {
  skyTop: 0x3f8fe0, skyMid: 0xa6d6f4, skyLow: 0xd3ebf8,
  deep: 0x2a7fd0, shallow: 0x6fd2e6,
  stone: 0xeee2c9, stoneDark: 0xcbb893, grass: [0x92cf5c, 0x8ccb57, 0x97d260, 0x88c654], hubGrass: 0x9ad566,
  plaza: 0xf6f0e4, deck: 0xf5ecdc, white: 0xffffff, roof: 0xdfe5ec, red: 0xe0283c, navy: 0x1d2b64,
  trunk: 0xa9744f, leaves: [0x4f9d4a, 0x5aa850, 0x3f8f45, 0x6bb35a], blossom: [0xf7b6c8, 0xf4a3bb, 0xfbc8d6],
  glass: 0x86bfea,
};
const TOP = 1.05;          // height of the island ground
const WATER_Y = -0.2;
const HUB_R = 10.5, ISLAND_R = 7.5;

function seeded(text) {
  let a = 2166136261;
  for (const ch of String(text)) a = Math.imul(a ^ ch.charCodeAt(0), 16777619);
  return () => {               // mulberry32
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mountWorld({ canvas, labels, bots, onPick = () => {}, getInsets = () => ({}) }) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  } catch {
    return null;
  }
  if (!bots.length) return null;
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 1, 0.5, 1400);
  const mats = new Map();
  const mat = (color, opts = {}) => {
    const key = color + JSON.stringify(opts);
    if (!mats.has(key)) mats.set(key, new THREE.MeshStandardMaterial({ color, roughness: 0.85, ...opts }));
    return mats.get(key);
  };

  // ---- where the islands go ----------------------------------------------------------
  const ring = bots.length > 1 ? Math.max(27, ((bots.length - 1) * 19) / (2 * Math.PI)) : 0;
  const extent = ring ? ring + ISLAND_R + 4 : HUB_R + 4;
  const islands = bots.map((bot, i) => {
    // spread so that, seen from the front, no island hides behind the hub
    const angle = i === 0 ? 0 : Math.PI / 2 + (i - 0.5) / (bots.length - 1) * Math.PI * 2;
    const pos = i === 0 ? new THREE.Vector3() : new THREE.Vector3(Math.cos(angle) * ring, 0, Math.sin(angle) * ring);
    return { bot, pos, r: i === 0 ? HUB_R : ISLAND_R, hub: i === 0, angle, rand: seeded(bot.id), height: 0 };
  });

  // ---- sky, fog and light --------------------------------------------------------------
  scene.fog = new THREE.Fog(C.skyLow, extent * 3.2 + 60, extent * 8 + 200);
  scene.add(new THREE.Mesh(new THREE.SphereGeometry(700, 32, 16), new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(C.skyTop) }, mid: { value: new THREE.Color(C.skyMid) }, low: { value: new THREE.Color(C.skyLow) } },
    vertexShader: `varying vec3 vDir;
      void main() { vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform vec3 top, mid, low; varying vec3 vDir;
      void main() {
        vec3 c = mix(mid, top, smoothstep(0.03, 0.6, vDir.y));
        gl_FragColor = vec4(mix(low, c, smoothstep(-0.02, 0.14, vDir.y)), 1.0);
        #include <colorspace_fragment>
      }`,
  })));
  scene.add(new THREE.HemisphereLight(0xeaf6ff, 0x6a8f5c, 0.85));
  const sun = new THREE.DirectionalLight(0xfff1dc, 2.4);
  sun.position.set(-0.45, 0.8, 0.45).multiplyScalar(extent * 2 + 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -extent, right: extent, top: extent, bottom: -extent, near: 1, far: extent * 6 + 120 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);

  // ---- building blocks -----------------------------------------------------------------
  const box = (w, h, d, material) => new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  const cyl = (rt, rb, h, material, seg = 16) => new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), material);
  function lumpy(rTop, rBottom, h, shape) {        // a cylinder with a wobbly outline
    const g = new THREE.CylinderGeometry(rTop, rBottom, h, 24, 1);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const k = shape(Math.atan2(p.getZ(i), p.getX(i)));
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
    g.computeVertexNormals();
    return g;
  }
  function facade(rand, wall, window, lit) {
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const x = c.getContext('2d');
    x.fillStyle = wall;
    x.fillRect(0, 0, 128, 128);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
      x.fillStyle = rand() < 0.3 ? lit : window;
      x.fillRect(16 + i * 64, 18 + j * 64, 32, 36);
      x.fillStyle = 'rgba(255,255,255,.45)';
      x.fillRect(16 + i * 64, 18 + j * 64, 32, 6);
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = 4;
    return t;
  }
  const worldRand = seeded(bots.map(b => b.id).join());
  const FACADES = [['#fbf7ef', '#86bfeb', '#ffdf96'], ['#eef2f8', '#6ea6da', '#ffd27a'], ['#fff8f0', '#9dd0f4', '#ffeab8']]
    .map(c => facade(worldRand, ...c));

  function building(rand, w, d, h) {
    const tex = FACADES[Math.floor(rand() * FACADES.length)].clone();
    tex.repeat.set(Math.max(1, Math.round(w / 2)), Math.max(1, Math.round(h / 2)));
    tex.needsUpdate = true;
    const wall = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.8 });
    const roof = mat(rand() < 0.5 ? C.roof : 0xe7dccb, { roughness: 0.7 });
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [wall, wall, roof, roof, wall, wall]);
    body.position.y = h / 2;
    const cap = box(w + 0.3, 0.25, d + 0.3, mat(C.white, { roughness: 0.55 }));
    cap.position.y = h + 0.12;
    g.add(body, cap);
    if (rand() < 0.5) {
      const unit = box(w * 0.3, 0.5, d * 0.3, mat(C.roof));
      unit.position.set(w * 0.15, h + 0.5, -d * 0.1);
      g.add(unit);
    }
    return g;
  }
  function tower(rand, w, h) {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(new THREE.BoxGeometry(w, h, w),
      mat(C.glass, { roughness: 0.12, metalness: 0.15, emissive: 0x1d4f7a, emissiveIntensity: 0.12 }));
    glass.position.y = h / 2;
    g.add(glass);
    for (let y = 1.4; y < h; y += 1.4) {
      const band = box(w + 0.08, 0.12, w + 0.08, mat(C.white, { roughness: 0.55 }));
      band.position.y = y;
      g.add(band);
    }
    const cap = box(w + 0.3, 0.35, w + 0.3, mat(C.white, { roughness: 0.55 }));
    cap.position.y = h + 0.17;
    g.add(cap);
    if (rand() < 0.6) {
      const mast = cyl(0.06, 0.06, 2.2, mat(C.white), 6);
      mast.position.y = h + 1.4;
      const tip = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), mat(C.red, { emissive: C.red, emissiveIntensity: 0.8 }));
      tip.position.y = h + 2.5;
      g.add(mast, tip);
    }
    return g;
  }
  const pennants = [];
  function pavilion() {          // the hub's centrepiece: a round hall with a pennant
    const g = new THREE.Group();
    const hall = cyl(2.6, 2.8, 2.6, mat(C.white, { roughness: 0.55 }), 24);
    hall.position.y = 1.3;
    const band = cyl(2.66, 2.66, 0.35, mat(C.navy, { roughness: 0.5 }), 24);
    band.position.y = 2.2;
    const roof = new THREE.Mesh(new THREE.ConeGeometry(3.2, 1.8, 24), mat(C.navy, { roughness: 0.5 }));
    roof.position.y = 3.5;
    const mast = cyl(0.07, 0.07, 3.4, mat(C.white), 6);
    mast.position.y = 5.8;
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.7, 6, 1), mat(C.red, { side: THREE.DoubleSide, roughness: 0.6 }));
    flag.geometry.translate(0.8, 0, 0);
    flag.position.y = 7.1;
    pennants.push(flag);
    g.add(hall, band, roof, mast, flag);
    return g;
  }

  // ---- islands ----------------------------------------------------------------------------
  const trees = [];              // { x, y, z, s, blossom, color }
  const pickables = [];
  const stone = mat(C.stone, { flatShading: true }), stoneDark = mat(C.stoneDark, { flatShading: true });
  for (const isl of islands) {
    const { rand, r, pos } = isl;
    const s1 = rand() * 6, s2 = rand() * 6;
    const shape = a => 1 + 0.07 * Math.sin(3 * a + s1) + 0.05 * Math.sin(5 * a + s2);
    const g = new THREE.Group();
    g.position.copy(pos);
    g.userData.botId = isl.bot.id;
    const cliff = new THREE.Mesh(lumpy(r, r * 0.88, 3.3, shape), stone);
    cliff.position.y = TOP - 0.12 - 1.65;
    const footing = new THREE.Mesh(lumpy(r * 1.1, r * 1.04, 1.2, shape), stoneDark);
    footing.position.y = -0.55;
    const turf = new THREE.Mesh(lumpy(r * 0.95, r * 0.95, 0.36, shape),
      mat(isl.hub ? C.hubGrass : C.grass[Math.floor(rand() * C.grass.length)], { flatShading: true }));
    turf.position.y = TOP - 0.18;
    const plaza = cyl(r * 0.46, r * 0.46, 0.06, mat(C.plaza, { roughness: 0.95 }), 48);
    plaza.position.y = TOP + 0.03;
    g.add(cliff, footing, turf, plaza);

    const keep = [];             // spots trees stay away from: [x, z, radius]
    const bridgeAngles = isl.hub ? islands.slice(1).map(o => o.angle) : (ring ? [isl.angle + Math.PI] : []);
    for (const a of bridgeAngles) {
      const len = r * 0.94 * shape(a) - r * 0.44, mid = r * 0.44 + len / 2;
      const path = box(1.5, 0.05, len, mat(0xefe4d0, { roughness: 0.95 }));
      path.position.set(Math.cos(a) * mid, TOP + 0.03, Math.sin(a) * mid);
      path.rotation.y = Math.PI / 2 - a;
      g.add(path);
    }
    if (isl.hub) {
      g.add(pavilion());
      keep.push([0, 0, 3.6]);
      isl.height = 8;
    }
    const count = isl.hub ? 4 : 2 + Math.floor(rand() * 2);
    const offset = rand() * Math.PI * 2;
    for (let k = 0; k < count; k++) {
      let a = offset + (k / count) * Math.PI * 2;
      if (bridgeAngles.some(b => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.45)) a += 0.6;
      const dist = isl.hub ? r * 0.58 : r * (0.22 + rand() * 0.12);
      const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
      const tall = !isl.hub && k === 0 && rand() < 0.65;
      const w = 2.4 + rand() * 1.4, d = 2.2 + rand() * 1.2, h = tall ? 7 + rand() * 4 : 2.6 + rand() * 2.6;
      const b = tall ? tower(rand, 2.4, h) : building(rand, w, d, h);
      b.position.set(x, TOP + 0.05, z);
      b.rotation.y = -a + Math.PI / 2;
      g.add(b);
      keep.push([x, z, Math.max(w, d) * 0.75 + 0.6]);
      isl.height = Math.max(isl.height, h + 1);
    }
    for (let placed = 0, tries = 0; placed < (isl.hub ? 22 : 12) && tries < 300; tries++) {
      const a = rand() * Math.PI * 2, dist = r * (0.5 + rand() * 0.36) * shape(a);
      const x = Math.cos(a) * dist, z = Math.sin(a) * dist;
      if (bridgeAngles.some(b => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) < 0.3)) continue;
      if (keep.some(([kx, kz, kr]) => Math.hypot(x - kx, z - kz) < kr)) continue;
      keep.push([x, z, 1.3]);
      placed++;
      const blossom = rand() < 0.35, list = blossom ? C.blossom : C.leaves;
      trees.push({ x: pos.x + x, z: pos.z + z, s: 0.8 + rand() * 0.35, color: list[Math.floor(rand() * list.length)] });
    }
    scene.add(g);
    pickables.push(g);
    isl.group = g;
  }

  // trees: two instanced meshes for all of them
  const trunkGeo = new THREE.CylinderGeometry(0.12, 0.17, 1, 6);
  trunkGeo.translate(0, 0.5, 0);
  const crownGeo = new THREE.IcosahedronGeometry(1, 0);
  const trunks = new THREE.InstancedMesh(trunkGeo, mat(C.trunk), trees.length);
  const crowns = new THREE.InstancedMesh(crownGeo, mat(C.white, { flatShading: true }), trees.length);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
  trees.forEach((t, i) => {
    m4.compose(v.set(t.x, TOP, t.z), q.identity(), sc.set(t.s, t.s * 1.1, t.s));
    trunks.setMatrixAt(i, m4);
    q.setFromAxisAngle(v.set(0, 1, 0), t.x * 3.1 + t.z);
    m4.compose(v.set(t.x, TOP + 1.35 * t.s, t.z), q, sc.set(0.95 * t.s, 1.15 * t.s, 0.95 * t.s));
    crowns.setMatrixAt(i, m4);
    crowns.setColorAt(i, new THREE.Color(t.color));
  });
  scene.add(trunks, crowns);

  // bridges from the hub to each island
  for (const isl of islands.slice(1)) {
    const a = isl.angle, from = HUB_R * 0.92, to = ring - ISLAND_R * 0.92, len = to - from, mid = (from + to) / 2;
    const g = new THREE.Group();
    g.position.set(Math.cos(a) * mid, TOP - 0.05, Math.sin(a) * mid);
    g.rotation.y = Math.PI / 2 - a;
    const deck = box(1.8, 0.22, len, mat(C.deck));
    g.add(deck);
    for (const side of [-1, 1]) {
      const rail = box(0.1, 0.1, len, mat(C.white, { roughness: 0.55 }));
      rail.position.set(side * 0.85, 0.75, 0);
      g.add(rail);
      for (let z = -len / 2 + 0.6; z < len / 2; z += 1.6) {
        const post = box(0.1, 0.75, 0.1, mat(C.white, { roughness: 0.55 }));
        post.position.set(side * 0.85, 0.4, z);
        g.add(post);
      }
    }
    for (let z = -len / 2 + 3; z < len / 2 - 2; z += 7) {
      const pier = box(0.6, 2.2, 0.6, stoneDark);
      pier.position.set(0, -1.1, z);
      g.add(pier);
    }
    scene.add(g);
  }

  // ---- water ------------------------------------------------------------------------------
  const water = new THREE.Mesh(new THREE.PlaneGeometry(1000, 1000, 200, 200), new THREE.ShaderMaterial({
    fog: true,
    defines: { ISLANDS: islands.length },
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      uTime: { value: 0 }, uDeep: { value: new THREE.Color(C.deep) }, uShallow: { value: new THREE.Color(C.shallow) },
      uIslands: { value: islands.map(i => new THREE.Vector3(i.pos.x, i.pos.z, i.r * 1.08)) },
    }]),
    vertexShader: `uniform float uTime; varying vec3 vWorld; varying float vWave;
      #include <fog_pars_vertex>
      void main() {
        vec4 p = modelMatrix * vec4(position, 1.0);
        vWave = sin(p.x * 0.15 + uTime * 1.1) * 0.22 + cos(p.z * 0.18 + uTime * 0.9) * 0.22 + sin((p.x + p.z) * 0.45 + uTime * 2.0) * 0.07;
        p.y += vWave;
        vWorld = p.xyz;
        vec4 mvPosition = viewMatrix * p;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform float uTime; uniform vec3 uDeep, uShallow; uniform vec3 uIslands[ISLANDS];
      varying vec3 vWorld; varying float vWave;
      #include <fog_pars_fragment>
      void main() {
        float near = 0.0, foam = 0.0;
        for (int i = 0; i < ISLANDS; i++) {
          float d = length(vWorld.xz - uIslands[i].xy) - uIslands[i].z;
          near = max(near, 1.0 - smoothstep(0.0, 10.0, d));
          foam = max(foam, 1.0 - smoothstep(0.0, 1.1 + 0.35 * sin(uTime * 1.8 + vWorld.x * 0.7 + vWorld.z * 0.5), d));
        }
        vec3 c = mix(uDeep, uShallow, near * near * 0.8) + vWave * 0.12;
        c = mix(c, uShallow * 1.15, smoothstep(140.0, 420.0, length(vWorld.xz)) * 0.35);
        gl_FragColor = vec4(mix(c, vec3(1.0), foam * 0.75), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  }));
  water.rotation.x = -Math.PI / 2;
  water.position.y = WATER_Y;
  scene.add(water);

  // ---- boats and clouds ----------------------------------------------------------------------
  const boats = [0, 1, 2].map(i => {
    const g = new THREE.Group();
    const hull = box(2.6, 0.55, 1, mat(C.white, { roughness: 0.55 }));
    hull.position.y = 0.2;
    const stripe = box(2.62, 0.12, 1.02, mat(i === 1 ? C.navy : C.red, { roughness: 0.5 }));
    stripe.position.y = 0.32;
    const mast = cyl(0.05, 0.05, 3.2, mat(C.white), 6);
    mast.position.set(0.2, 2, 0);
    const sailGeo = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0.25, 0.6, 0, 0.25, 3.4, 0, -1.3, 0.6, 0], 3));
    sailGeo.computeVertexNormals();
    const sail = new THREE.Mesh(sailGeo, mat(C.white, { side: THREE.DoubleSide, roughness: 0.6 }));
    g.add(hull, stripe, mast, sail);
    scene.add(g);
    return { g, radius: extent + 10 + i * 9, phase: i * 2.3, speed: (i % 2 ? -1 : 1) * (0.035 - i * 0.006) };
  });
  const clouds = [0, 1, 2, 3, 4, 5].map(i => {
    const g = new THREE.Group();
    const puff = mat(C.white, { roughness: 1, emissive: 0xffffff, emissiveIntensity: 0.25 });
    for (let k = 0; k < 5; k++) {
      const s = new THREE.Mesh(new THREE.SphereGeometry(1, 10, 8), puff);
      s.scale.set(3 + worldRand() * 3, 1.6 + worldRand(), 2.5 + worldRand() * 2);
      s.position.set((k - 2) * 3 + worldRand() * 2, worldRand() * 1.2, worldRand() * 2);
      g.add(s);
    }
    g.position.set(-200 + i * 70 + worldRand() * 30, 38 + worldRand() * 16, -120 + worldRand() * 200);
    scene.add(g);
    return g;
  });

  // ---- what makes it lively: halos, pins, pop-up details, people, petals ---------------------------
  const red = new THREE.MeshStandardMaterial({ color: C.red, roughness: 0.35, emissive: 0x5a0010, emissiveIntensity: 0.4 });
  function pin() {               // a map pin that floats over an island
    const g = new THREE.Group();
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.75, 24, 16), red);
    const tip = new THREE.Mesh(new THREE.ConeGeometry(0.6, 1.3, 24), red);
    tip.rotation.x = Math.PI;
    tip.position.y = -0.9;
    const dot = new THREE.Mesh(new THREE.CircleGeometry(0.3, 24), new THREE.MeshBasicMaterial({ color: C.white }));
    dot.position.z = 0.76;
    g.add(head, tip, dot);
    return g;
  }
  const SKIN = [0xf1c9a5, 0xe0ac80, 0xc68b5e, 0x8d5a3b];
  const CLOTH = [0x1d2b64, 0xe0283c, 0xffffff, 0x3b82f6, 0x334155, 0xf59e0b, 0x10b981, 0x64748b, 0xf472b6];
  const people = [];             // { p, cloth, skin, s, walk? }
  const pickOf = (rand, list) => list[Math.floor(rand() * list.length)];
  const person = (rand, x, z, walk = null) =>
    people.push({ p: new THREE.Vector3(x, TOP, z), cloth: pickOf(rand, CLOTH), skin: pickOf(rand, SKIN), s: 0.9 + rand() * 0.15, walk });
  function figure(rand) {        // one person as plain meshes, for the pop-up crowds
    const g = new THREE.Group();
    const body = cyl(0.16, 0.22, 0.75, mat(pickOf(rand, CLOTH), { roughness: 0.7 }), 8);
    body.position.y = 0.38;
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.16, 10, 8), mat(pickOf(rand, SKIN), { roughness: 0.7 }));
    head.position.y = 0.92;
    g.add(body, head);
    return g;
  }
  for (const isl of islands) {
    const { rand, r, pos } = isl;
    isl.halo = new THREE.Mesh(new THREE.TorusGeometry(r * 1.22, 0.24, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0xff3b50, transparent: true, opacity: 0, toneMapped: false, depthWrite: false }));
    isl.halo.rotation.x = -Math.PI / 2;
    isl.halo.position.set(pos.x, WATER_Y + 0.35, pos.z);
    isl.halo.userData.noShadow = true;
    scene.add(isl.halo);
    isl.glow = 0;

    isl.pin = pin();
    isl.pin.position.set(pos.x, TOP + isl.height + 1.4, pos.z);
    isl.pin.userData = { baseY: isl.pin.position.y, phase: rand() * 6 };
    scene.add(isl.pin);

    // pops up on the plaza while the island's bot is open: a pulsing ring, two stalls, a crowd
    const d = new THREE.Group();
    d.position.set(pos.x, TOP + 0.06, pos.z);
    const ringMesh = new THREE.Mesh(new THREE.RingGeometry(r * 0.3, r * 0.34, 48),
      new THREE.MeshBasicMaterial({ color: C.red, transparent: true, opacity: 0.8, side: THREE.DoubleSide, depthWrite: false }));
    ringMesh.rotation.x = -Math.PI / 2;
    ringMesh.userData.noShadow = true;
    d.add(ringMesh);
    for (const [i, color] of [[0, C.red], [1, C.navy]]) {
      const a = isl.angle + Math.PI / 2 + i * Math.PI, at = r * 0.2;
      const pole = cyl(0.05, 0.05, 1.8, mat(C.white), 6);
      pole.position.set(Math.cos(a) * at, 0.9, Math.sin(a) * at);
      const shade = new THREE.Mesh(new THREE.ConeGeometry(0.95, 0.5, 12), mat(color, { roughness: 0.5 }));
      shade.position.set(Math.cos(a) * at, 1.9, Math.sin(a) * at);
      d.add(pole, shade);
    }
    for (let k = 0; k < 7; k++) {
      const a = rand() * Math.PI * 2, at = r * (0.08 + rand() * 0.28);
      const f = figure(rand);
      f.position.set(Math.cos(a) * at, 0, Math.sin(a) * at);
      d.add(f);
    }
    d.scale.setScalar(0.001);
    d.visible = false;
    scene.add(d);
    isl.details = d;
    isl.pop = 0;

    // a few people on the plaza all the time
    for (let k = 0; k < (isl.hub ? 6 : 3); k++) {
      const a = rand() * Math.PI * 2, at = r * (0.36 + rand() * 0.06);
      person(rand, pos.x + Math.cos(a) * at, pos.z + Math.sin(a) * at);
    }
  }
  // people walking the bridges, back and forth
  for (const isl of islands.slice(1)) {
    const from = new THREE.Vector3(Math.cos(isl.angle), 0, Math.sin(isl.angle)).multiplyScalar(HUB_R * 0.8);
    const to = new THREE.Vector3(Math.cos(isl.angle), 0, Math.sin(isl.angle)).multiplyScalar(ring - ISLAND_R * 0.8);
    const side = new THREE.Vector3(-Math.sin(isl.angle), 0, Math.cos(isl.angle));
    for (let k = 0; k < 2; k++) {
      const len = from.distanceTo(to);
      person(isl.rand, 0, 0, { from, to, side, off: (k ? 1 : -1) * (0.25 + isl.rand() * 0.3), t: isl.rand(),
        v: ((0.6 + isl.rand() * 0.3) / len) * (k ? 1 : -1), phase: isl.rand() * 6 });
    }
  }
  const bodyGeo = new THREE.CylinderGeometry(0.16, 0.22, 0.75, 8);
  bodyGeo.translate(0, 0.38, 0);
  const headGeo = new THREE.SphereGeometry(0.16, 10, 8);
  headGeo.translate(0, 0.92, 0);
  const bodies = new THREE.InstancedMesh(bodyGeo, mat(C.white, { roughness: 0.7 }), people.length);
  const heads = new THREE.InstancedMesh(headGeo, mat(C.white, { roughness: 0.7 }), people.length);
  people.forEach((pp, i) => { bodies.setColorAt(i, new THREE.Color(pp.cloth)); heads.setColorAt(i, new THREE.Color(pp.skin)); });
  bodies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  heads.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(bodies, heads);

  // pink petals drifting down over the islands
  const PETALS = 160, spread = extent + 6;
  const petalPos = new Float32Array(PETALS * 3);
  for (let i = 0; i < PETALS; i++) petalPos.set([(worldRand() * 2 - 1) * spread, 1 + worldRand() * 17, (worldRand() * 2 - 1) * spread], i * 3);
  const petalTex = (() => {
    const c = document.createElement('canvas');
    c.width = c.height = 32;
    const x = c.getContext('2d');
    x.fillStyle = '#ff9ec0';
    x.beginPath(); x.ellipse(16, 16, 13, 8, 0.6, 0, Math.PI * 2); x.fill();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const petals = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(petalPos, 3)),
    new THREE.PointsMaterial({ size: 0.35, map: petalTex, transparent: true, depthWrite: false, alphaTest: 0.1 }));
  petals.userData.noShadow = true;
  scene.add(petals);

  scene.traverse(o => {
    if (o.isMesh && o !== water && !o.userData.noShadow && !clouds.includes(o.parent)) { o.castShadow = true; o.receiveShadow = true; }
  });

  // ---- labels -------------------------------------------------------------------------------
  let hovered = null;
  for (const isl of islands) {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'hx-label';
    el.innerHTML = '<span class="hx-label-badge" aria-hidden="true"></span><span><b></b><small></small></span>';
    el.querySelector('.hx-label-badge').textContent = (isl.bot.name || isl.bot.id).trim().charAt(0).toUpperCase();
    el.querySelector('b').textContent = isl.bot.name;
    el.querySelector('small').textContent = isl.bot.description;
    el.addEventListener('click', () => onPick(isl.bot.id));
    el.addEventListener('pointerenter', () => { hovered = isl.bot.id; });
    el.addEventListener('pointerleave', () => { if (hovered === isl.bot.id) hovered = null; });
    labels.append(el);
    isl.label = el;
    isl.anchor = isl.pos.clone().setY(TOP + isl.height + 3.2);
  }
  const hint = document.createElement('div');
  hint.className = 'hx-hint';
  hint.textContent = 'Drag to look around · click an island to open its assistant, the sea to see them all';
  labels.append(hint);
  const dismissHint = () => hint.classList.add('gone');
  setTimeout(dismissHint, 9000);

  // ---- camera: eased flights, orbit and zoom ---------------------------------------------------
  // The camera circles a target: distance, turn (theta) and tilt from straight down (phi).
  const KEYS = ['x', 'y', 'z', 'dist', 'theta', 'phi'];
  const overview = { x: 0, y: 0, z: 0, dist: extent * 1.9 + 18, theta: 0, phi: 0.95 };
  const cur = { ...overview, dist: overview.dist * 2.4, phi: 0.3 };      // the intro starts high above
  const limits = { minDist: 16, maxDist: overview.dist * 1.7 };
  const ease = t => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  let flight = null, active = null, atOverview = true;

  function flyTo(pose, ms = 1400) {
    const to = { ...cur, ...pose };
    to.theta = cur.theta + Math.atan2(Math.sin(to.theta - cur.theta), Math.cos(to.theta - cur.theta));   // the short way round
    if (still) { Object.assign(cur, to); flight = null; return; }
    flight = { from: { ...cur }, to, start: performance.now(), ms, id: pose.id };
  }
  const showsAll = id => { const isl = islands.find(i => i.bot.id === id); return !isl || (isl.hub && islands.length > 1); };
  function focusOn(id, ms) {
    const isl = islands.find(i => i.bot.id === id);
    if (showsAll(id)) {
      atOverview = true;
      return flyTo({ ...overview }, ms);
    }
    atOverview = false;
    if (flight?.id === id) return;           // already on its way there
    flyTo({ id, x: isl.pos.x, y: 2, z: isl.pos.z, dist: 40, phi: 0.92, theta: Math.atan2(isl.pos.x, isl.pos.z) }, ms);
  }

  // The panel and chat cover parts of the canvas: shift the picture so the target sits in the middle
  // of what's left. The shift glides, so opening a panel doesn't make the picture jump.
  const shift = { x: 0, y: 0 }, shiftTo = { x: 0, y: 0 };
  let insets = { left: 0, right: 0, top: 0, bottom: 0 };
  function resize() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false);
    insets = { left: 0, right: 0, top: 0, bottom: 0, ...getInsets() };
    camera.aspect = w / h;
    shiftTo.x = (insets.left - insets.right) / 2;
    shiftTo.y = (insets.top - insets.bottom) / 2;
    if (still) Object.assign(shift, shiftTo);
    applyShift();
    // back off far enough that every island fits across the part you can see (phones are narrow)
    const seen = Math.max(0.2, (w - insets.left - insets.right) / h);   // the vertical field of view spans the whole canvas
    const halfWidth = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * seen);
    const dist = Math.max(extent * 1.9 + 18, (extent * 1.35) / Math.tan(halfWidth));   // 1.35: room for the labels too
    const changed = Math.abs(dist - overview.dist) > 0.5;
    overview.dist = dist;
    limits.maxDist = dist * 1.7;
    if (changed && atOverview && started) flyTo({ ...overview }, 700);
    // where there isn't much room, labels show just the name
    labels.classList.toggle('hx-compact', w - insets.left - insets.right < 900);
    // the hint sits in the middle of the part you can see
    const seenWidth = w - insets.left - insets.right;
    hint.style.left = `${insets.left + seenWidth / 2}px`;
    hint.style.top = `${insets.top + 16}px`;
    hint.style.maxWidth = `${Math.max(160, seenWidth - 24)}px`;
    hint.classList.toggle('cramped', seenWidth < 280);            // no room for it between the panel and chat
    for (const isl of islands) isl.size = [isl.label.offsetWidth, isl.label.offsetHeight];
  }
  function applyShift() {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    camera.setViewOffset(w, h, -shift.x, -shift.y, w, h);
    camera.updateProjectionMatrix();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);

  const pointers = new Map();
  let dragged = 0, pinch = 0;
  const takeOver = () => { flight = null; atOverview = false; dismissHint(); };   // the visitor moves the camera
  function onDown(e) {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged = 0;
  }
  function onMove(e) {
    const p = pointers.get(e.pointerId);
    if (!p) return hover(e);
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    dragged += Math.abs(dx) + Math.abs(dy);
    if (dragged < 6) return;
    takeOver();
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()], d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinch) zoom(pinch / d);
      pinch = d;
      return;
    }
    cur.theta -= dx * 0.005;
    cur.phi = Math.min(1.25, Math.max(0.35, cur.phi - dy * 0.004));
  }
  function onUp(e) {
    pointers.delete(e.pointerId);
    pinch = 0;
    if (dragged < 6 && pointers.size === 0) {
      const id = pick(e);
      if (id) onPick(id);
      else focusOn(null);             // the sea or the sky: back to every island
    }
  }
  function zoom(factor) {
    takeOver();
    cur.dist = Math.min(limits.maxDist, Math.max(limits.minDist, cur.dist * factor));
  }
  const onWheel = e => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); };

  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  function pick(e) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    for (const hit of ray.intersectObjects(pickables, true)) {
      for (let o = hit.object; o; o = o.parent) if (o.userData.botId) return o.userData.botId;
    }
    return null;
  }
  function hover(e) {
    const id = pick(e);
    if (id === hovered) return;
    hovered = id;
    canvas.style.cursor = id ? 'pointer' : '';
  }
  const onLeave = () => { hovered = null; canvas.style.cursor = ''; };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  canvas.addEventListener('wheel', onWheel, { passive: false });

  // ---- the frame loop -----------------------------------------------------------------------------
  const clock = new THREE.Clock();
  const proj = new THREE.Vector3(), tmp = new THREE.Vector3(), one = new THREE.Vector3(1, 1, 1);
  const flat = new THREE.Quaternion(), m = new THREE.Matrix4();
  let frame = 0, time = 0, started = false;
  function render() {
    frame = requestAnimationFrame(render);
    const raw = clock.getDelta(), dt = Math.min(raw, 0.05);
    if (!still) time += dt;

    if (flight) {
      const k = Math.min(1, (performance.now() - flight.start) / flight.ms), e = ease(k);
      for (const key of KEYS) cur[key] = flight.from[key] + (flight.to[key] - flight.from[key]) * e;
      if (k >= 1) flight = null;
    }
    if (Math.abs(shift.x - shiftTo.x) > 0.2 || Math.abs(shift.y - shiftTo.y) > 0.2) {
      const k = 1 - Math.exp(-raw * 5);
      shift.x += (shiftTo.x - shift.x) * k;
      shift.y += (shiftTo.y - shift.y) * k;
      applyShift();
    }
    camera.position.set(
      cur.x + cur.dist * Math.sin(cur.phi) * Math.sin(cur.theta),
      cur.y + cur.dist * Math.cos(cur.phi),
      cur.z + cur.dist * Math.sin(cur.phi) * Math.cos(cur.theta));
    camera.lookAt(cur.x, cur.y, cur.z);
    water.material.uniforms.uTime.value = time;

    for (const isl of islands) {
      const id = isl.bot.id;
      // the halo glows on the open island, a little on the hovered one
      const on = active === id && !(isl.hub && islands.length > 1) ? 1 : hovered === id ? 0.7 : 0;
      isl.glow += (on - isl.glow) * Math.min(1, dt * 6);
      isl.halo.material.opacity = isl.glow * 0.85;
      isl.halo.scale.setScalar(1 + isl.glow * 0.03 + Math.sin(time * 2) * 0.01 * isl.glow);
      isl.label.classList.toggle('hover', hovered === id);
      // the pin bobs, faces the camera and grows when its island is lit
      isl.pin.position.y = isl.pin.userData.baseY + Math.sin(time * 2 + isl.pin.userData.phase) * 0.25;
      isl.pin.rotation.y = Math.atan2(camera.position.x - isl.pin.position.x, camera.position.z - isl.pin.position.z);
      isl.pin.scale.lerp(tmp.setScalar(1 + isl.glow * 0.3), Math.min(1, dt * 8));
      // details pop up while the island is open (in real time, so slow frames don't stall them)
      const want = active === id ? 1 : 0;
      isl.pop += (want - isl.pop) * Math.min(1, Math.min(raw, 0.3) * (still ? 60 : 3));
      if (Math.abs(want - isl.pop) < 0.002) isl.pop = want;
      const e = isl.pop * isl.pop * (3 - 2 * isl.pop);
      isl.details.visible = isl.pop > 0.002;
      isl.details.scale.setScalar(Math.max(0.001, e));
      isl.details.children[0].scale.setScalar(1 + 0.35 * Math.sin(time * 3));
    }
    for (const b of boats) {
      const a = b.phase + time * b.speed;
      b.g.position.set(Math.cos(a) * b.radius, WATER_Y + Math.sin(time * 1.3 + b.phase) * 0.12, Math.sin(a) * b.radius);
      b.g.rotation.y = -a - Math.PI / 2 + (b.speed > 0 ? 0 : Math.PI);   // bow along the way it goes
      b.g.rotation.z = Math.sin(time * 1.1 + b.phase) * 0.04;
    }
    for (const c of clouds) {
      c.position.x += dt * 1.2;
      if (c.position.x > 260) c.position.x = -260;
    }
    for (const f of pennants) {
      const p = f.geometry.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 3 - time * 5) * 0.12 * p.getX(i));
      p.needsUpdate = true;
      f.geometry.computeVertexNormals();
    }
    if (!still) {
      const pp = petals.geometry.attributes.position;
      for (let i = 0; i < PETALS; i++) {
        let y = pp.getY(i) - dt * 0.9, x = pp.getX(i) + Math.sin(time + i) * dt * 0.6 + dt * 0.4;
        if (y < 1) y = 18;
        if (x > spread) x = -spread;
        pp.setXYZ(i, x, y, pp.getZ(i));
      }
      pp.needsUpdate = true;
    }
    people.forEach((pp, i) => {
      if (pp.walk && !still) {
        const w = pp.walk;
        w.t += w.v * dt;
        if (w.t > 1 || w.t < 0) { w.v = -w.v; w.t = Math.min(1, Math.max(0, w.t)); }
        pp.p.lerpVectors(w.from, w.to, w.t).addScaledVector(w.side, w.off);
        pp.p.y = TOP + 0.06 + Math.abs(Math.sin(time * 9 + w.phase)) * 0.05;
      }
      m.compose(pp.p, flat, tmp.copy(one).multiplyScalar(pp.s));
      bodies.setMatrixAt(i, m);
      heads.setMatrixAt(i, m);
    });
    bodies.instanceMatrix.needsUpdate = true;
    heads.instanceMatrix.needsUpdate = true;

    renderer.render(scene, camera);
    // labels follow their islands
    const w = canvas.clientWidth, h = canvas.clientHeight;
    for (const isl of islands) {
      proj.copy(isl.anchor).project(camera);
      const show = proj.z < 1 && Math.abs(proj.x) < 1.3 && Math.abs(proj.y) < 1.3;
      isl.label.style.visibility = show ? '' : 'hidden';
      if (!show) continue;
      const [lw, lh] = isl.size || [0, 0];
      isl.label.style.transform = `translate3d(${((proj.x + 1) / 2) * w - lw / 2}px, ${((1 - proj.y) / 2) * h - lh}px, 0)`;
    }
  }
  resize();
  render();
  // the intro: glide down from high above
  const intro = setTimeout(() => { started = true; if (!flight) focusOn(active, 2600); }, 350);

  return {
    setActive(id) {
      if (id === active) return;
      active = id;
      for (const isl of islands) isl.label.classList.toggle('selected', isl.bot.id === active);
      if (started) focusOn(id);       // before then, the intro flies there
    },
    /** Fly out to see every island (the active one stays marked). */
    overview() { if (started) focusOn(null); },
    /** Fly back to the active bot's island. */
    refocus() { if (started) focusOn(active); },
    relayout: resize,
    dispose() {
      cancelAnimationFrame(frame);
      clearTimeout(intro);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('wheel', onWheel);
      for (const isl of islands) isl.label.remove();
      hint.remove();
      scene.traverse(o => { if (o.isMesh) o.geometry.dispose(); });
      renderer.dispose();
    },
  };
}
