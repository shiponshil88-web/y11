import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas } from './math';

/**
 * Left-hand-drive interior, built in the player car's local space (x = right, y = up, +z = back, the car faces -z).
 *   driver's eye ......... (-0.40, 1.19, 0.38)   (front-left seat)
 *   steering wheel ....... centred on x = -0.38, tilted 25 degrees, spins with the steering input
 *   windshield ........... raked from (y .92, z -.80) up to (y 1.31, z -.20), framed by the A-pillars and a header rail
 * Only shown while the cockpit camera is active.
 */

export const COCKPIT_EYE = new THREE.Vector3(-0.4, 1.19, 0.38);
export const WHEEL_X = -0.38;

export interface CockpitState {
  kmh: number; rpm: number; gear: string; steerN: number; glow: number; phase: string; loc: string; heading: number;
}
export interface Cockpit {
  group: THREE.Group;
  /** meshes of the exterior that must be hidden while sitting inside (roof panel) */
  update: (dt: number, s: CockpitState) => void;
}

const SRGB = THREE.SRGBColorSpace;

function carbonTexture() {
  const c = makeCanvas(64, 64), g = c.getContext('2d')!;
  g.fillStyle = '#090a0d'; g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const a = (x + y) % 2 === 0;
      const gr = g.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
      gr.addColorStop(0, a ? '#2a2e38' : '#0b0c10');
      gr.addColorStop(1, a ? '#0b0c10' : '#2a2e38');
      g.fillStyle = gr; g.fillRect(x * 8 + 0.5, y * 8 + 0.5, 7, 7);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = SRGB; t.anisotropy = 4;
  return t;
}
function leatherTexture(stitch: boolean) {
  const c = makeCanvas(128, 128), g = c.getContext('2d')!;
  g.fillStyle = '#15171d'; g.fillRect(0, 0, 128, 128);
  const img = g.getImageData(0, 0, 128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 16;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 1.1;
  }
  g.putImageData(img, 0, 0);
  if (stitch) {
    g.strokeStyle = 'rgba(210,215,225,.8)'; g.lineWidth = 1.6; g.setLineDash([6, 4]);
    g.beginPath(); g.moveTo(0, 16); g.lineTo(128, 16); g.moveTo(0, 112); g.lineTo(128, 112); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = SRGB; t.anisotropy = 4;
  return t;
}
function tintTexture() {
  const c = makeCanvas(4, 64), g = c.getContext('2d')!;
  const gr = g.createLinearGradient(0, 0, 0, 64);
  gr.addColorStop(0, 'rgba(6,16,30,.78)'); gr.addColorStop(0.22, 'rgba(6,16,30,.32)'); gr.addColorStop(0.4, 'rgba(10,30,50,.06)'); gr.addColorStop(1, 'rgba(10,30,50,.05)');
  g.fillStyle = gr; g.fillRect(0, 0, 4, 64);
  const t = new THREE.CanvasTexture(c); t.colorSpace = SRGB;
  return t;
}

/** an oriented capsule/box between two points */
const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
function span(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a);
  m.position.copy(a).addScaledVector(_d, 0.5);
  m.quaternion.setFromUnitVectors(_up, _d.clone().normalize());
  return _d.length();
}

export function buildCockpit(): Cockpit {
  const group = new THREE.Group();
  group.visible = false;
  const lit: THREE.MeshStandardMaterial[] = []; // interior materials that get a faint self-glow at night

  const std = (o: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial(o);
    m.emissive = new THREE.Color((o.color as THREE.ColorRepresentation | undefined) ?? 0x111111);
    m.emissiveIntensity = 0.1;
    lit.push(m);
    return m;
  };
  const carbonT = carbonTexture(); carbonT.repeat.set(5, 2);
  const carbon = std({ color: 0xffffff, map: carbonT, roughness: 0.35, metalness: 0.5 });
  const carbonEm = carbon.emissive; carbonEm.set(0x222831);
  const leatherT = leatherTexture(true); leatherT.repeat.set(3, 1);
  const leatherT2 = leatherTexture(true); leatherT2.repeat.set(2, 1);
  const leather = std({ color: 0xffffff, map: leatherT, roughness: 0.6, metalness: 0.02 }); leather.emissive.set(0x1c1f27);
  const doorLeather = std({ color: 0xffffff, map: leatherT2, roughness: 0.6 }); doorLeather.emissive.set(0x1c1f27);
  const alcantara = new THREE.MeshStandardMaterial({ color: 0x4a505c, emissive: 0x4a505c, emissiveIntensity: 0.55, roughness: 0.95 }); // roof lining (kept readable in daylight)
  const trim = std({ color: 0x9aa3b2, roughness: 0.25, metalness: 0.9 }); trim.emissive.set(0x20242b);
  const plastic = std({ color: 0x0b0d12, roughness: 0.5, metalness: 0.2 });
  const carpet = std({ color: 0x07080b, roughness: 1 });
  const cyanLed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x22e8ff).multiplyScalar(1.6), fog: false });
  const amberLed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb020).multiplyScalar(1.6), fog: false });
  const paint = new THREE.MeshStandardMaterial({ color: 0xc0134f, roughness: 0.28, metalness: 0.5 });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x1a2634, roughness: 0.05, metalness: 1 });
  const sleeve = std({ color: 0x0a4a5c, roughness: 0.7 });
  const glove = std({ color: 0x0b0d12, roughness: 0.55 });

  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z, parent);
  const rbox = (w: number, h: number, d: number, r: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => add(new RoundedBoxGeometry(w, h, d, 2, r), m, x, y, z, parent);

  /* ------------------------------------------------------------ shell: floor, headliner, pillars */
  box(1.62, 0.02, 2.0, carpet, 0, 0.4, 0.2);
  box(1.6, 0.02, 2.05, carpet, 0, 0.885, 0.45); // footwell / seat-level floor: hides the paint of the body slab that runs through the cabin
  box(1.6, 0.025, 1.5, alcantara, 0, 1.337, 0.55); // headliner
  const hdr = box(1.62, 0.06, 0.14, alcantara, 0, 1.315, -0.17); // windshield header rail
  hdr.rotation.x = 0.1;
  box(0.9, 0.012, 0.05, trim, 0, 1.285, -0.21); // thin chrome line on the header

  const pB = new THREE.Vector3(0, 0.92, -0.8), pT = new THREE.Vector3(0, 1.31, -0.2);
  for (const s of [-1, 1]) { // A-pillars (sloped like the glass)
    const a = pB.clone(); a.x = s * 0.8;
    const b = pT.clone(); b.x = s * 0.77;
    const m = new THREE.Mesh(new RoundedBoxGeometry(0.075, 1, 0.06, 2, 0.02), alcantara);
    const len = span(m, a, b);
    m.scale.y = len;
    group.add(m);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(0.012, 1, 0.01), trim); // chrome keyline
    const a2 = a.clone(); a2.x -= s * 0.04; a2.z += 0.02; const b2 = b.clone(); b2.x -= s * 0.04; b2.z += 0.02;
    inner.scale.y = span(inner, a2, b2);
    group.add(inner);
  }

  // windshield: faint tint + dark sun-band across the top
  const tint = new THREE.Mesh(
    new THREE.PlaneGeometry(1.56, 0.72),
    new THREE.MeshBasicMaterial({ map: tintTexture(), transparent: true, depthWrite: false, fog: false })
  );
  tint.position.set(0, 1.115, -0.5);
  tint.rotation.x = 0.996;
  tint.renderOrder = 20;
  group.add(tint);

  // rear-view mirror
  rbox(0.3, 0.075, 0.035, 0.015, plastic, 0.02, 1.225, -0.28);
  box(0.27, 0.05, 0.004, mirrorGlass, 0.02, 1.225, -0.261);
  box(0.02, 0.07, 0.02, plastic, 0.02, 1.27, -0.29).rotation.x = -0.2;
  // sun visors
  for (const s of [-1, 1]) rbox(0.36, 0.012, 0.2, 0.005, alcantara, s * 0.38 + (s < 0 ? -0.02 : 0.02), 1.31, -0.04);

  /* ------------------------------------------------------------ dashboard */
  box(1.64, 0.1, 0.56, carbon, 0, 0.92, -0.52); // top slab (carbon), y 0.87 .. 0.97
  box(1.64, 0.34, 0.05, leather, 0, 0.78, -0.25); // driver-facing leather fascia
  box(1.6, 0.01, 0.012, cyanLed, 0, 0.955, -0.222); // ambient LED line across the dash
  box(1.62, 0.02, 0.05, trim, 0, 0.62, -0.235); // lower chrome accent
  rbox(1.64, 0.12, 0.3, 0.04, plastic, 0, 0.54, -0.28); // knee bolster

  // air vents
  const vent = (x: number) => {
    rbox(0.17, 0.055, 0.04, 0.01, plastic, x, 0.885, -0.215);
    for (let i = 0; i < 4; i++) box(0.15, 0.004, 0.012, trim, x, 0.87 + i * 0.012, -0.19);
  };
  vent(-0.72); vent(0.18); vent(0.7);

  // instrument binnacle: hood + cheeks around the cluster in front of the driver
  // (the eye sits above the dash, so the cluster is a free-standing digital display with a slim carbon bezel + pedestal)
  for (const s of [-1, 1]) rbox(0.012, 0.17, 0.03, 0.005, carbon, WHEEL_X + s * 0.236, 1.065, -0.335).rotation.x = -0.3;
  rbox(0.49, 0.014, 0.03, 0.005, carbon, WHEEL_X, 1.148, -0.375).rotation.x = -0.3;
  rbox(0.49, 0.014, 0.03, 0.005, carbon, WHEEL_X, 0.985, -0.295).rotation.x = -0.3;

  /* ------------------------------------------------------------ digital instrument cluster (canvas) */
  const cv = makeCanvas(512, 176), cg = cv.getContext('2d')!;
  const clusterTex = new THREE.CanvasTexture(cv); clusterTex.colorSpace = SRGB; clusterTex.anisotropy = 4;
  const clusterMat = new THREE.MeshBasicMaterial({ map: clusterTex, color: new THREE.Color(1.5, 1.5, 1.5), fog: false });
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.46, 0.158), clusterMat);
  cluster.position.set(WHEEL_X, 1.065, -0.34);
  cluster.rotation.x = -0.3;
  group.add(cluster);

  const SEG = 36;
  let lastKey = '';
  function drawCluster(kmh: number, rpm: number, gear: string, phase: string) {
    const key = `${kmh}|${Math.round(rpm * SEG)}|${gear}|${phase}`;
    if (key === lastKey) return;
    lastKey = key;
    cg.clearRect(0, 0, 512, 176);
    const bg = cg.createLinearGradient(0, 0, 0, 176);
    bg.addColorStop(0, '#03070d'); bg.addColorStop(1, '#07121a');
    cg.fillStyle = bg;
    cg.beginPath(); cg.roundRect(2, 2, 508, 172, 16); cg.fill();
    cg.strokeStyle = 'rgba(34,232,255,.35)'; cg.lineWidth = 2; cg.stroke();
    // RPM bar
    for (let i = 0; i < SEG; i++) {
      const on = (i + 0.5) / SEG <= rpm;
      const col = i < 24 ? '#22e8ff' : i < 31 ? '#ffb020' : '#ff3b4e';
      cg.fillStyle = on ? col : '#0c1c26';
      if (on) { cg.shadowColor = col; cg.shadowBlur = 10; } else cg.shadowBlur = 0;
      cg.fillRect(26 + i * 12.8, 18, 9.5, 28);
    }
    cg.shadowBlur = 0;
    cg.fillStyle = '#ffb020'; cg.font = '700 13px Orbitron, monospace'; cg.textAlign = 'left'; cg.textBaseline = 'middle';
    cg.fillText('RPM x1000', 26, 62);
    cg.textAlign = 'right'; cg.fillStyle = '#ff6a78'; cg.fillText('REDLINE', 486, 62);
    // speed
    cg.shadowColor = '#22e8ff'; cg.shadowBlur = 18;
    cg.fillStyle = '#6ff3ff'; cg.font = '900 92px Orbitron, monospace'; cg.textAlign = 'right'; cg.textBaseline = 'alphabetic';
    cg.fillText(String(kmh), 316, 150);
    cg.shadowBlur = 0;
    cg.fillStyle = '#ffb020'; cg.font = '700 20px Orbitron, monospace'; cg.textAlign = 'left';
    cg.fillText('KM/H', 328, 150);
    // gear
    cg.strokeStyle = 'rgba(255,176,32,.5)'; cg.lineWidth = 2;
    cg.beginPath(); cg.roundRect(410, 84, 76, 76, 10); cg.stroke();
    cg.shadowColor = '#ffb020'; cg.shadowBlur = 14;
    cg.fillStyle = '#ffc94d'; cg.font = '900 58px Orbitron, monospace'; cg.textAlign = 'center'; cg.textBaseline = 'middle';
    cg.fillText(gear, 448, 124);
    cg.shadowBlur = 0;
    cg.fillStyle = '#22e8ff'; cg.font = '700 11px Orbitron, monospace'; cg.textBaseline = 'alphabetic';
    cg.fillText('GEAR', 448, 78);
    cg.textAlign = 'left'; cg.fillStyle = 'rgba(160,230,255,.7)'; cg.fillText(phase, 26, 168);
    clusterTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ centre infotainment screen */
  const nv = makeCanvas(256, 160), ng = nv.getContext('2d')!;
  const navTex = new THREE.CanvasTexture(nv); navTex.colorSpace = SRGB; navTex.anisotropy = 4;
  const navMat = new THREE.MeshBasicMaterial({ map: navTex, color: new THREE.Color(1.35, 1.35, 1.35), fog: false });
  const nav = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.1875), navMat);
  nav.position.set(0.2, 1.0, -0.33);
  nav.lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
  group.add(nav);
  rbox(0.33, 0.215, 0.03, 0.012, plastic, 0.2, 1.0, -0.345).lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
  let navKey = '';
  function drawNav(loc: string, heading: number, phase: string) {
    const key = `${loc}|${Math.round(heading * 20)}|${phase}`;
    if (key === navKey) return;
    navKey = key;
    ng.fillStyle = '#04101a'; ng.fillRect(0, 0, 256, 160);
    ng.strokeStyle = 'rgba(34,232,255,.25)'; ng.lineWidth = 1;
    for (let i = 0; i < 9; i++) { ng.beginPath(); ng.moveTo(i * 32, 0); ng.lineTo(i * 32, 160); ng.stroke(); }
    for (let i = 0; i < 6; i++) { ng.beginPath(); ng.moveTo(0, i * 32); ng.lineTo(256, i * 32); ng.stroke(); }
    ng.save(); ng.translate(190, 80); ng.rotate(heading);
    ng.fillStyle = '#ff2bd6'; ng.shadowColor = '#ff2bd6'; ng.shadowBlur = 10;
    ng.beginPath(); ng.moveTo(0, -34); ng.lineTo(18, 24); ng.lineTo(0, 12); ng.lineTo(-18, 24); ng.closePath(); ng.fill();
    ng.restore();
    ng.shadowBlur = 0;
    ng.fillStyle = '#6ff3ff'; ng.font = '700 14px Orbitron, monospace'; ng.textAlign = 'left'; ng.textBaseline = 'middle';
    ng.fillText('NAV', 14, 20);
    ng.fillStyle = '#ffffff'; ng.font = '900 19px Orbitron, monospace';
    ng.fillText(loc.length > 11 ? loc.slice(0, 11) : loc, 14, 66);
    ng.fillStyle = '#ffb020'; ng.font = '700 13px Orbitron, monospace';
    ng.fillText(phase, 14, 112);
    ng.fillStyle = 'rgba(160,230,255,.7)'; ng.fillText('EDENFALL', 14, 138);
    navTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ doors, mirrors, centre console */
  for (const s of [-1, 1]) {
    const x = s * 0.8;
    rbox(0.07, 0.4, 1.7, 0.02, doorLeather, x, 0.77, 0.12);
    rbox(0.085, 0.035, 1.72, 0.01, s < 0 ? carbon : trim, x - s * 0.003, 0.975, 0.12); // beltline cap
    box(0.02, 0.012, 1.45, s < 0 ? cyanLed : amberLed, x - s * 0.04, 0.925, 0.12); // door ambient strip
    rbox(0.12, 0.055, 0.56, 0.02, leather, x - s * 0.055, 0.885, 0.42); // armrest
    rbox(0.05, 0.05, 0.3, 0.02, plastic, x - s * 0.035, 0.85, -0.05); // door pull
    // wing mirror seen through the side window
    const mx = s * 1.04;
    rbox(0.07, 0.11, 0.21, 0.03, paint, mx, 1.02, -0.62);
    box(0.012, 0.09, 0.17, mirrorGlass, mx - s * 0.037, 1.02, -0.62);
    box(0.1, 0.02, 0.04, plastic, s * 0.97, 0.98, -0.6);
  }
  rbox(0.3, 0.2, 1.0, 0.05, leather, 0.02, 0.62, 0.35); // transmission tunnel
  rbox(0.2, 0.04, 0.5, 0.015, carbon, 0.02, 0.725, 0.2);
  const lever = box(0.035, 0.1, 0.035, trim, 0.02, 0.78, 0.0); lever.rotation.x = -0.15;
  add(new THREE.SphereGeometry(0.036, 14, 10), leather, 0.02, 0.84, -0.01);
  box(0.12, 0.01, 0.03, amberLed, 0.02, 0.74, -0.14);

  /* ------------------------------------------------------------ 3D sport steering wheel (x = -0.38) */
  const tilt = new THREE.Group();
  tilt.position.set(WHEEL_X, 0.87, -0.04);
  tilt.rotation.x = -0.43;
  group.add(tilt);
  const spin = new THREE.Group();
  tilt.add(spin);

  const R = 0.17;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 56; i++) { // flat-bottomed ring
    const a = (i / 56) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * R, Math.max(Math.sin(a) * R, -0.76 * R), 0));
  }
  const rimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 96, 0.0185, 12, true);
  const wheelLeather = new THREE.MeshStandardMaterial({ color: 0x0c0d11, roughness: 0.55, metalness: 0.05, emissive: 0x15171d, emissiveIntensity: 0.25 });
  lit.push(wheelLeather);
  add(rimGeo, wheelLeather, 0, 0, 0, spin);
  box(0.018, 0.034, 0.02, amberLed, 0, R, 0.002, spin); // 12 o'clock centre mark
  for (const s of [-1, 1]) { // thumb grips + side stitching dots
    rbox(0.02, 0.07, 0.046, 0.01, carbon, s * R, 0.0, 0, spin);
  }
  const hub = add(new THREE.CylinderGeometry(0.052, 0.058, 0.045, 28).rotateX(Math.PI / 2), carbon, 0, 0, 0, spin);
  hub.position.z = 0.006;
  add(new THREE.TorusGeometry(0.028, 0.004, 8, 24), cyanLed, 0, 0, 0.03, spin); // logo ring
  for (const s of [-1, 1]) { // side spokes
    const sp = rbox(0.12, 0.034, 0.016, 0.008, carbon, s * 0.105, -0.006, 0, spin);
    sp.rotation.z = s * -0.05;
    box(0.016, 0.016, 0.004, s < 0 ? cyanLed : amberLed, s * 0.1, 0.006, 0.01, spin); // spoke buttons
    box(0.016, 0.016, 0.004, s < 0 ? amberLed : cyanLed, s * 0.12, -0.016, 0.01, spin);
  }
  rbox(0.05, 0.1, 0.016, 0.008, carbon, 0, -0.09, 0, spin); // bottom spoke
  box(0.045, 0.01, 0.004, trim, 0, -0.1, 0.01, spin);
  // fixed column shroud behind the wheel
  const col = add(new THREE.CylinderGeometry(0.048, 0.058, 0.26, 20), plastic, 0, -0.03, -0.14, tilt);
  col.rotation.x = Math.PI / 2;

  // driver's hands (IK: gloves ride the rim, sleeves reach back to the shoulders)
  const hands = [-1, 1].map((s) => {
    const g = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.06, 0.095, 3, 0.025), glove);
    group.add(g);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 1, 4, 10), sleeve);
    group.add(arm);
    return { s, g, arm, shoulder: new THREE.Vector3(WHEEL_X + s * 0.3, 0.78, 0.78) };
  });
  const handP = new THREE.Vector3(), handA = new THREE.Vector3();

  /* ------------------------------------------------------------ update */
  let wheelAng = 0, clusterT = 0, navT = 0;
  const ctau = Math.cos(tilt.rotation.x), stau = Math.sin(tilt.rotation.x);
  function update(dt: number, s: CockpitState) {
    // wheel follows the steering input smoothly (about +/-109 degrees lock)
    const tgt = -Math.max(-1.1, Math.min(1.1, s.steerN)) * 1.9;
    wheelAng += (tgt - wheelAng) * (1 - Math.exp(-dt * 14));
    spin.rotation.z = wheelAng;

    for (const h of hands) {
      const phi = (h.s < 0 ? Math.PI : 0) + (h.s < 0 ? -0.18 : 0.18) + wheelAng; // roughly 9 and 3 o'clock
      const px = Math.cos(phi) * R, py = Math.sin(phi) * R;
      // wheel-plane point -> car space (tilt about X)
      handP.set(WHEEL_X + px, tilt.position.y + py * ctau, tilt.position.z + py * stau);
      handP.z += 0.012; handP.y -= 0.004;
      h.g.position.copy(handP);
      h.g.rotation.set(tilt.rotation.x, 0, 0);
      handA.copy(h.shoulder);
      const len = span(h.arm, handA, handP);
      h.arm.scale.y = Math.max(0.05, (len - 0.04) / 1.072); // capsule = 1 + 2r long at scale 1
    }

    clusterT += dt; navT += dt;
    if (clusterT > 0.04) { clusterT = 0; drawCluster(s.kmh, s.rpm, s.gear, s.phase); }
    if (navT > 0.2) { navT = 0; drawNav(s.loc, s.heading, s.phase); }
    const g = 0.12 + s.glow * 0.38;
    for (const m of lit) m.emissiveIntensity = g;
    clusterMat.color.setScalar(1.25 + s.glow * 0.6);
  }

  drawCluster(0, 0.14, 'N', 'DAY');
  drawNav('—', 0, 'DAY');
  return { group, update };
}
