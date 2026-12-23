import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas } from './math';
import type { MusicView } from './music';

/**
 * True-scale left-hand-drive interior, built in the player car's local space (1 unit = 1 m, x = right, y = up,
 * +z = back, the car faces -z).
 *
 *   driver's eyes ........ (-0.36, 1.08, 0.08), looking at (-0.36, 1.02, -10), FOV 68
 *   dashboard ............ matte-black leather, top surface y 0.72 .. 0.84 (always below 0.85), centred on z = -0.62
 *   instrument gauge ..... r = 0.08 m, a child of the dashboard group at (-0.36, 0.78, -0.58), recessed in a cluster hood
 *   steering wheel ....... (-0.36, 0.80, -0.38), r = 0.175 m, 3-spoke, silver bottom spoke, spins with the steering input
 *   infotainment screen .. 0.28 x 0.13 m floating tablet at (0.06, 0.85, -0.58), angled at the driver
 *   A-pillars ............ thin dark-grey bars at x = +-0.86, rear-view mirror tucked at (0, 1.26, -0.45)
 * Only shown while the cockpit camera is active; the windshield is 100 % clear glass (no tint, no frame in the middle).
 */

export const COCKPIT_EYE = new THREE.Vector3(-0.36, 1.08, 0.08);
export const COCKPIT_TARGET = new THREE.Vector3(-0.36, 1.02, -10.0);
export const COCKPIT_FOV = 68;
export const WHEEL_X = -0.36;

/** per-car LHD interior styling (the default is the stock sports sedan's black leather / cyan cluster) */
export interface CockpitStyle {
  eyeDy: number; // driver's eye height relative to the stock sedan (the whole interior is lifted / lowered by this)
  leather: string; stitch: string; // dash / door leather base colour + stitching
  trim: number; // metal trim colour
  gauge: [string, string, string]; // cluster arc colours: normal / amber zone / redline
  rpmMax: number; // labelled tacho range (x1000 rpm)
  open?: boolean; // convertible: no headliner / roof header
  flatTop?: boolean; // racing wheel (flat top and bottom)
  wheelAccent?: number; // colour of the wheel's centre-mark / bottom spoke
}
export const STOCK_COCKPIT: CockpitStyle = { eyeDy: 0, leather: '#0b0e14', stitch: 'rgba(120,130,150,.5)', trim: 0x9aa3b2, gauge: ['#2bc6dc', '#e9a21f', '#ea3a4c'], rpmMax: 8 };

export interface CockpitState {
  kmh: number; rpm: number; gear: string; steerN: number; glow: number; phase: string; loc: string; heading: number;
  /** live snapshot of the music player + a spectrum getter for the dashboard visualizer */
  music: MusicView; spectrum: (n: number, out: Float32Array) => void;
}
export interface Cockpit {
  group: THREE.Group;
  update: (dt: number, s: CockpitState) => void;
}

const SRGB = THREE.SRGBColorSpace;

function carbonTexture() {
  const c = makeCanvas(64, 64), g = c.getContext('2d')!;
  g.fillStyle = '#05070a'; g.fillRect(0, 0, 64, 64);
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++) {
      const a = (x + y) % 2 === 0;
      const gr = g.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
      gr.addColorStop(0, a ? '#171a22' : '#06080c');
      gr.addColorStop(1, a ? '#06080c' : '#171a22');
      g.fillStyle = gr; g.fillRect(x * 8 + 0.5, y * 8 + 0.5, 7, 7);
    }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = SRGB; t.anisotropy = 4;
  return t;
}
function leatherTexture(stitch: boolean, base = '#0b0e14', stitchCol = 'rgba(120,130,150,.5)') {
  const c = makeCanvas(128, 128), g = c.getContext('2d')!;
  g.fillStyle = base; g.fillRect(0, 0, 128, 128); // matte leather
  const img = g.getImageData(0, 0, 128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 9;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 1.1;
  }
  g.putImageData(img, 0, 0);
  if (stitch) {
    g.strokeStyle = stitchCol; g.lineWidth = 1.4; g.setLineDash([6, 4]);
    g.beginPath(); g.moveTo(0, 16); g.lineTo(128, 16); g.moveTo(0, 112); g.lineTo(128, 112); g.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = SRGB; t.anisotropy = 4;
  return t;
}

/** an oriented bar between two points: sets position + orientation and returns the length (scale.y = length) */
const _up = new THREE.Vector3(0, 1, 0), _d = new THREE.Vector3();
function span(m: THREE.Object3D, a: THREE.Vector3, b: THREE.Vector3) {
  _d.subVectors(b, a);
  m.position.copy(a).addScaledVector(_d, 0.5);
  m.quaternion.setFromUnitVectors(_up, _d.clone().normalize());
  return _d.length();
}

export function buildCockpit(style: CockpitStyle = STOCK_COCKPIT): Cockpit {
  const group = new THREE.Group();
  group.visible = false;
  const lit: THREE.MeshStandardMaterial[] = []; // interior materials that get a faint self-glow at night

  // moody cabin: every interior surface is matte charcoal and the light that reaches it is scaled by a shared exposure uniform
  const INTERIOR = 0x0b0e14;
  const exposure = { value: 0.7 };
  const dim = (m: THREE.MeshStandardMaterial) => {
    m.onBeforeCompile = (sh) => {
      sh.uniforms.uInteriorExposure = exposure;
      sh.fragmentShader = 'uniform float uInteriorExposure;\n' + sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= uInteriorExposure;\n#include <opaque_fragment>');
    };
    m.customProgramCacheKey = () => 'cockpit-interior-dim';
    return m;
  };
  const std = (o: THREE.MeshStandardMaterialParameters) => {
    const m = dim(new THREE.MeshStandardMaterial(o));
    m.emissive = new THREE.Color(0x121722);
    m.emissiveIntensity = 0.1;
    lit.push(m);
    return m;
  };
  const carbonT = carbonTexture(); carbonT.repeat.set(3, 2);
  const carbon = std({ color: 0xffffff, map: carbonT, roughness: 0.8, metalness: 0.15 });
  const leatherT = leatherTexture(true, style.leather, style.stitch); leatherT.repeat.set(3, 1);
  const leatherT2 = leatherTexture(true, style.leather, style.stitch); leatherT2.repeat.set(2, 1);
  const leather = std({ color: 0xffffff, map: leatherT, roughness: 0.88, metalness: 0 }); // dashboard: low-sheen black leather
  const doorLeather = std({ color: 0xffffff, map: leatherT2, roughness: 0.85 });
  const alcantara = std({ color: INTERIOR, roughness: 0.9 }); // roof lining
  alcantara.emissive.set(0x151a26);
  const trim = std({ color: style.trim, roughness: 0.28, metalness: 0.95 }); trim.emissive.set(0x0c0f15); // silver
  const pillarMat = std({ color: 0x2c313a, roughness: 0.7, metalness: 0.15 }); // dark grey A-pillars
  const plastic = std({ color: INTERIOR, roughness: 0.85, metalness: 0.05 });
  const carpet = std({ color: 0x05070a, roughness: 1 });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x1b2836, roughness: 0.05, metalness: 1 });
  const sleeve = std({ color: 0x0b2a35, roughness: 0.85 });
  const glove = std({ color: INTERIOR, roughness: 0.8 });

  const add = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = group) => {
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.set(x, y, z);
    parent.add(mesh);
    return mesh;
  };
  const box = (w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => add(new THREE.BoxGeometry(w, h, d), m, x, y, z, parent);
  const rbox = (w: number, h: number, d: number, r: number, m: THREE.Material, x: number, y: number, z: number, parent?: THREE.Object3D) => add(new RoundedBoxGeometry(w, h, d, 2, r), m, x, y, z, parent);
  const eye = COCKPIT_EYE;

  /* ------------------------------------------------------------ shell: floor, headliner, A-pillars, header */
  box(1.62, 0.02, 2.4, carpet, 0, 0.4, 0.1);
  if (!style.open) {
    box(1.56, 0.02, 2.0, alcantara, 0, 1.318, 0.5); // headliner (roof lining, y 1.31)
    rbox(1.6, 0.032, 0.08, 0.01, alcantara, 0, 1.304, -0.5); // windshield header rail, behind the glass edge
  }

  for (const s of [-1, 1]) { // thin dark-grey A-pillars on the far left / right edge of the windshield
    const a = new THREE.Vector3(s * 0.86, 0.8, -1.07), b = new THREE.Vector3(s * 0.775, 1.29, -0.49);
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.05, 1, 0.04), pillarMat);
    m.scale.y = span(m, a, b);
    group.add(m);
  }

  // compact rear-view mirror tucked at the very top-centre edge of the windshield (y 1.26, z -0.45)
  const mirror = new THREE.Group();
  mirror.position.set(0, 1.26, -0.45);
  group.add(mirror);
  rbox(0.22, 0.055, 0.028, 0.012, plastic, 0, 0, 0, mirror);
  box(0.2, 0.04, 0.004, mirrorGlass, 0, 0, 0.0155, mirror);
  box(0.016, 0.05, 0.016, plastic, 0, 0.04, -0.012, mirror);
  mirror.lookAt(eye.x * 0.5, eye.y - 0.1, eye.z);

  /* ------------------------------------------------------------ dashboard: low, wide, matte-black leather (top y <= 0.84) */
  const dashboard = new THREE.Group();
  dashboard.name = 'dashboard';
  group.add(dashboard);
  const CLX = WHEEL_X; // instrument cluster centre line
  const DZ0 = -0.66, DZ1 = -0.48; // dash top spans z -0.66 .. -0.48 (centred near z = -0.6)
  const CW = 0.22; // cluster pocket width
  const dashBox = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m: THREE.Material) =>
    rbox(x1 - x0, y1 - y0, z1 - z0, 0.012, m, (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2, dashboard);
  dashBox(-0.87, CLX - CW / 2, 0.72, 0.84, DZ0, DZ1, leather); // driver side of the dash
  dashBox(CLX + CW / 2, 0.87, 0.72, 0.84, DZ0, DZ1, leather); // centre + passenger side
  dashBox(CLX - CW / 2, CLX + CW / 2, 0.55, 0.7, DZ0, DZ1, plastic); // cluster floor (pocket bottom, y 0.70)
  dashBox(CLX - CW / 2, CLX + CW / 2, 0.7, 0.84, DZ0, -0.62, plastic); // cluster hood back wall
  rbox(CW + 0.04, 0.012, 0.08, 0.005, carbon, CLX, 0.834, -0.63, dashboard); // hood brow (top y 0.84)
  // cowl: the leather dash top sweeps down and away under the glass (hidden below the driver's sight line over the dash edge)
  const cowl = rbox(1.74, 0.02, 0.5, 0.008, leather, 0, 0.76, -0.9, dashboard);
  cowl.rotation.x = -0.33;
  rbox(1.74, 0.3, 0.14, 0.03, plastic, 0, 0.56, -0.58, dashboard); // lower knee panel

  /* ------------------------------------------------------------ circular digital gauge, bolted to the dashboard (r = 0.08 m) */
  const GR = 0.08, GS = 256, GC = 128;
  const gv = makeCanvas(GS, GS), gg = gv.getContext('2d')!;
  const gaugeTex = new THREE.CanvasTexture(gv); gaugeTex.colorSpace = SRGB; gaugeTex.anisotropy = 8;
  const gaugeMat = new THREE.MeshBasicMaterial({ map: gaugeTex, color: new THREE.Color(0.9, 0.9, 0.9), fog: false });
  const gaugeMesh = new THREE.Mesh(new THREE.CircleGeometry(GR, 72), gaugeMat);
  gaugeMesh.name = 'gauge';
  gaugeMesh.position.set(-0.36, 0.78, -0.58);
  gaugeMesh.rotation.x = -0.42; // face turned up/back at the driver's eyes
  dashboard.add(gaugeMesh); // dashboard.add(gaugeMesh): the gauge lives on the dash, not on the camera / windshield
  const gBezel = new THREE.Mesh(new THREE.TorusGeometry(GR + 0.003, 0.004, 8, 72), trim);
  gBezel.position.z = 0.001;
  gaugeMesh.add(gBezel);
  const gBack = new THREE.Mesh(new THREE.CylinderGeometry(GR + 0.008, GR + 0.008, 0.02, 48).rotateX(Math.PI / 2), plastic);
  gBack.position.z = -0.011; // recessed housing behind the face
  gaugeMesh.add(gBack);

  const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5; // 270 degree sweep, opening at the bottom
  const polar = (r: number, f: number) => [GC + Math.cos(A0 + SWEEP * f) * r, GC + Math.sin(A0 + SWEEP * f) * r] as const;
  const arc = (g: CanvasRenderingContext2D, r: number, f0: number, f1: number) => {
    g.beginPath(); g.arc(GC, GC, r, A0 + SWEEP * f0, A0 + SWEEP * f1); g.stroke();
  };
  let gaugeKey = '';
  function drawGauge(kmh: number, rpm: number, gear: string) {
    const f = Math.min(1, Math.max(0, rpm));
    const key = `${Math.round(f * 100)}|${kmh}|${gear}`;
    if (key === gaugeKey) return;
    gaugeKey = key;
    const g = gg;
    g.clearRect(0, 0, GS, GS);
    const bg = g.createRadialGradient(GC, GC, 10, GC, GC, 128);
    bg.addColorStop(0, '#0a131d'); bg.addColorStop(0.8, '#04080d'); bg.addColorStop(1, '#010305');
    g.fillStyle = bg; g.beginPath(); g.arc(GC, GC, 127, 0, Math.PI * 2); g.fill();
    g.lineCap = 'butt'; g.lineWidth = 14; g.strokeStyle = '#13212d'; arc(g, 108, 0, 1); // empty track
    const RED = 0.86, AMB = 0.68;
    const seg = (a: number, b: number, col: string) => { if (b > a) { g.strokeStyle = col; arc(g, 108, a, b); } };
    seg(0, Math.min(f, AMB), style.gauge[0]);
    seg(AMB, Math.min(f, RED), style.gauge[1]);
    seg(RED, f, style.gauge[2]);
    g.strokeStyle = 'rgba(234,58,76,.28)'; arc(g, 108, Math.max(f, RED), 1); // dim redline zone
    // ticks + RPM labels
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (let i = 0; i <= 32; i++) {
      const t = i / 32, major = i % 4 === 0;
      const [x0, y0] = polar(major ? 85 : 89, t), [x1, y1] = polar(95, t);
      g.strokeStyle = t >= RED ? '#ea3a4c' : major ? '#9edbe6' : '#3b5e6c'; g.lineWidth = major ? 3 : 1.5;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    g.font = '700 15px Orbitron, monospace';
    for (let i = 0; i <= style.rpmMax; i++) {
      const [x, y] = polar(70, i / style.rpmMax);
      g.fillStyle = i / style.rpmMax >= RED ? '#f0707c' : '#b6e4ec';
      g.fillText(String(i), x, y);
    }
    // speed read-out
    g.fillStyle = '#e3eef4'; g.font = '900 64px Orbitron, monospace'; g.fillText(String(kmh), GC, 118);
    g.fillStyle = '#6fc4d4'; g.font = '700 15px Orbitron, monospace'; g.fillText('KM/H', GC, 158);
    g.fillStyle = style.gauge[1]; g.font = '900 34px Orbitron, monospace'; g.fillText(gear, GC, 214);
    gaugeTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ steering wheel: 3-spoke F-Sport (x -0.36, y 0.80, z -0.38, r 0.175) */
  const tilt = new THREE.Group();
  tilt.position.set(WHEEL_X, 0.8, -0.38);
  tilt.rotation.x = -0.45; // top of the rim leans away, the wheel face is turned toward the driver
  group.add(tilt);
  const spin = new THREE.Group();
  tilt.add(spin);

  const R = 0.175;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i < 56; i++) { // flat-bottomed ring
    const a = (i / 56) * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * R, Math.min(Math.max(Math.sin(a) * R, -0.76 * R), style.flatTop ? 0.8 * R : R), 0));
  }
  const rimGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, true, 'centripetal'), 96, 0.0185, 12, true);
  const wheelLeather = dim(new THREE.MeshStandardMaterial({ color: INTERIOR, roughness: 0.9, metalness: 0, emissive: 0x121722, emissiveIntensity: 0.25 }));
  lit.push(wheelLeather);
  add(rimGeo, wheelLeather, 0, 0, 0, spin); // matte black leather rim
  box(0.012, 0.03, 0.006, trim, 0, R + 0.001, 0.016, spin); // 12 o'clock centre mark
  for (const s of [-1, 1]) rbox(0.02, 0.07, 0.046, 0.01, wheelLeather, s * R, 0, 0, spin); // thumb grips
  const hub = add(new THREE.CylinderGeometry(0.043, 0.05, 0.04, 28).rotateX(Math.PI / 2), plastic, 0, 0.002, 0.004, spin);
  hub.name = 'hub';
  add(new THREE.TorusGeometry(0.026, 0.003, 8, 28), trim, 0, 0.002, 0.026, spin); // badge ring
  for (const s of [-1, 1]) { // side spokes, slightly drooped like an F-Sport wheel
    const sp = rbox(0.115, 0.03, 0.014, 0.007, plastic, s * 0.1, -0.012, 0, spin);
    sp.rotation.z = s * 0.1;
    box(0.04, 0.005, 0.004, trim, s * 0.115, -0.024, 0.008, spin).rotation.z = s * 0.1; // silver accent at the spoke end
  }
  const bottomSpoke = rbox(0.046, 0.1, 0.014, 0.008, style.wheelAccent ? std({ color: style.wheelAccent, roughness: 0.4, metalness: 0.3 }) : trim, 0, -0.088, 0, spin); // silver bottom spoke
  bottomSpoke.name = 'bottomSpoke';
  box(0.02, 0.07, 0.004, plastic, 0, -0.092, 0.009, spin);
  const col = add(new THREE.CylinderGeometry(0.044, 0.054, 0.22, 20), plastic, 0, -0.03, -0.12, tilt); // column shroud
  col.rotation.x = Math.PI / 2;

  // driver's hands (IK: gloves ride the rim, sleeves reach back to the shoulders)
  const hands = [-1, 1].map((s) => {
    const g = new THREE.Mesh(new RoundedBoxGeometry(0.1, 0.06, 0.095, 3, 0.025), glove);
    group.add(g);
    const arm = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 1, 4, 10), sleeve);
    group.add(arm);
    return { s, g, arm, shoulder: new THREE.Vector3(WHEEL_X + s * 0.3, 0.74, 0.8) };
  });
  const handP = new THREE.Vector3(), handA = new THREE.Vector3();

  /* ------------------------------------------------------------ doors */
  for (const s of [-1, 1]) {
    rbox(0.07, 0.5, 1.8, 0.02, doorLeather, s * 0.75, 0.66, 0.0);
    const cap = rbox(0.14, 0.035, 1.8, 0.012, s < 0 ? carbon : pillarMat, s * 0.8, 0.9, 0.1);
    cap.rotation.x = -0.064; // follows the rising beltline of the body
    rbox(0.1, 0.045, 0.44, 0.02, leather, s * 0.69, 0.81, 0.32); // armrest
    rbox(0.04, 0.04, 0.26, 0.015, plastic, s * 0.71, 0.77, -0.15); // door pull
  }

  /* ------------------------------------------------------------ centre console: tunnel, armrest, shifter, round vents, clock, floating screen */
  const CX = 0.06;
  const consoleG = new THREE.Group();
  group.add(consoleG);
  rbox(0.3, 0.3, 1.15, 0.05, leather, CX, 0.55, 0.25, consoleG); // transmission tunnel, top at y 0.70
  rbox(0.22, 0.012, 0.6, 0.006, carbon, CX, 0.706, 0.05, consoleG);
  rbox(0.26, 0.2, 0.3, 0.04, plastic, CX, 0.63, -0.33, consoleG); // front console stack under the dash
  rbox(0.2, 0.075, 0.36, 0.03, leather, CX, 0.72, 0.5, consoleG); // armrest lid
  box(0.205, 0.006, 0.004, trim, CX, 0.688, 0.322, consoleG);
  // gear shifter (leather boot, stalk, knob)
  rbox(0.1, 0.03, 0.12, 0.012, plastic, CX, 0.715, -0.12, consoleG);
  const lever = box(0.028, 0.09, 0.028, trim, CX, 0.77, -0.12, consoleG); lever.rotation.x = -0.12;
  add(new THREE.SphereGeometry(0.03, 16, 12), leather, CX, 0.825, -0.125, consoleG);
  for (let i = 0; i < 3; i++) box(0.022, 0.004, 0.014, trim, CX - 0.05 + i * 0.05, 0.703, -0.26, consoleG); // little control buttons

  // two round silver-rimmed air vents flanking the screen
  const ventAt = (x: number) => {
    const v = new THREE.Group();
    v.position.set(x, 0.838, -0.52);
    v.rotation.x = -1.0; // face turned up toward the driver
    group.add(v);
    add(new THREE.CylinderGeometry(0.038, 0.038, 0.014, 32).rotateX(Math.PI / 2), plastic, 0, 0, -0.004, v);
    add(new THREE.TorusGeometry(0.04, 0.0045, 10, 40), trim, 0, 0, 0.004, v); // silver rim
    for (let i = -1; i <= 1; i++) box(0.066, 0.004, 0.004, trim, 0, i * 0.017, 0.004, v); // louvres
    box(0.004, 0.066, 0.004, plastic, 0, 0, 0.006, v);
  };
  ventAt(-0.13); ventAt(0.45);

  // tiny analog clock on the dash top
  const CK = 128;
  const ckv = makeCanvas(CK, CK), ckg = ckv.getContext('2d')!;
  const clockTex = new THREE.CanvasTexture(ckv); clockTex.colorSpace = SRGB; clockTex.anisotropy = 4;
  const clock = new THREE.Group();
  clock.position.set(0.3, 0.84, -0.54);
  clock.rotation.x = -1.0;
  group.add(clock);
  add(new THREE.CircleGeometry(0.026, 40), new THREE.MeshBasicMaterial({ map: clockTex, color: new THREE.Color(0.8, 0.8, 0.8), fog: false }), 0, 0, 0.004, clock);
  add(new THREE.TorusGeometry(0.0275, 0.0033, 8, 40), trim, 0, 0, 0.004, clock);
  let clockSec = -1;
  function drawClock() {
    const d = new Date();
    const sec = d.getSeconds();
    if (sec === clockSec) return;
    clockSec = sec;
    const g = ckg, c = CK / 2;
    g.clearRect(0, 0, CK, CK);
    g.fillStyle = '#0a0d12'; g.beginPath(); g.arc(c, c, c - 1, 0, Math.PI * 2); g.fill();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      g.strokeStyle = '#cfd6df'; g.lineWidth = i % 3 === 0 ? 5 : 2.5;
      g.beginPath(); g.moveTo(c + Math.sin(a) * 50, c - Math.cos(a) * 50); g.lineTo(c + Math.sin(a) * 58, c - Math.cos(a) * 58); g.stroke();
    }
    const hand = (ang: number, len: number, w: number, col: string) => {
      g.strokeStyle = col; g.lineWidth = w; g.lineCap = 'round';
      g.beginPath(); g.moveTo(c, c); g.lineTo(c + Math.sin(ang) * len, c - Math.cos(ang) * len); g.stroke();
    };
    const m = d.getMinutes() + sec / 60, h = (d.getHours() % 12) + m / 60;
    hand((h / 12) * Math.PI * 2, 30, 6, '#dfe6ee');
    hand((m / 60) * Math.PI * 2, 46, 4, '#dfe6ee');
    hand((sec / 60) * Math.PI * 2, 48, 2, '#e9a21f');
    g.fillStyle = '#e9a21f'; g.beginPath(); g.arc(c, c, 4, 0, Math.PI * 2); g.fill();
    clockTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ floating infotainment tablet: car music player (0.28 x 0.13 m) */
  const MW = 560, MH = 260; // same aspect as the 0.28 x 0.13 screen
  const mv = makeCanvas(MW, MH), mg = mv.getContext('2d')!;
  const musicTex = new THREE.CanvasTexture(mv); musicTex.colorSpace = SRGB; musicTex.anisotropy = 8;
  // flat, unboosted colour (< 1.0) and no canvas glow: the screen never trips the bloom pass
  const musicMat = new THREE.MeshBasicMaterial({ map: musicTex, color: new THREE.Color(0.8, 0.8, 0.8), fog: false });
  const screen = new THREE.Group();
  screen.position.set(0.06, 0.85, -0.58);
  group.add(screen);
  screen.lookAt(eye.x, eye.y - 0.06, eye.z); // angled toward the driver
  add(new THREE.PlaneGeometry(0.28, 0.13), musicMat, 0, 0, 0.007, screen);
  rbox(0.296, 0.146, 0.012, 0.007, plastic, 0, 0, 0, screen); // slim bezel
  box(0.04, 0.09, 0.02, plastic, 0, -0.1, -0.012, screen); // stalk down into the dash
  box(0.003, 0.003, 0.003, trim, 0, 0, 0, screen);

  const NB = 36;
  const barsRaw = new Float32Array(NB), barsS = new Float32Array(NB), peaks = new Float32Array(NB);
  const fmt = (t: number) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  let musicClock = 0, discAng = 0, lastTitle = '', titleW = 0;
  function drawMusic(dt: number, m: MusicView, spectrum: (n: number, o: Float32Array) => void) {
    musicClock += dt;
    const has = m.count > 0;
    if (m.playing) discAng += dt * 1.6;
    spectrum(NB, barsRaw);
    for (let i = 0; i < NB; i++) {
      let t = barsRaw[i];
      if (!has) t = 0.06 + 0.05 * (0.5 + 0.5 * Math.sin(musicClock * 1.7 + i * 0.5));
      else if (!m.playing) t = 0.025;
      barsS[i] += (t - barsS[i]) * (t > barsS[i] ? 0.55 : 0.18);
      peaks[i] = Math.max(barsS[i], peaks[i] - dt * 0.5);
    }

    const g = mg;
    g.clearRect(0, 0, MW, MH);
    g.shadowBlur = 0;
    const bg = g.createLinearGradient(0, 0, MW, MH);
    bg.addColorStop(0, '#05070c'); bg.addColorStop(1, '#0a0916');
    g.fillStyle = bg; g.beginPath(); g.roundRect(2, 2, MW - 4, MH - 4, 16); g.fill();
    g.strokeStyle = 'rgba(120,150,190,.35)'; g.lineWidth = 2; g.stroke();
    g.textBaseline = 'middle';

    // header
    g.textAlign = 'left'; g.fillStyle = '#58c8d8'; g.font = '900 24px Orbitron, monospace';
    g.fillText('NOW PLAYING', 22, 30);
    g.textAlign = 'right'; g.fillStyle = 'rgba(190,215,235,.75)'; g.font = '700 15px Orbitron, monospace';
    g.fillText(has ? `${String(m.index).padStart(2, '0')}/${String(m.count).padStart(2, '0')}` : '--/--', MW - 56, 30);
    g.fillStyle = m.playing ? '#38d98a' : '#e0a028';
    if (m.playing) { g.beginPath(); g.moveTo(MW - 40, 18); g.lineTo(MW - 22, 30); g.lineTo(MW - 40, 42); g.closePath(); g.fill(); }
    else { g.fillRect(MW - 40, 18, 7, 24); g.fillRect(MW - 28, 18, 7, 24); }

    // spinning disc
    const dx = 72, dy = 124;
    g.save(); g.translate(dx, dy); g.rotate(discAng);
    const disc = g.createConicGradient(0, 0, 0);
    disc.addColorStop(0, '#c0309e'); disc.addColorStop(0.25, '#1a1030'); disc.addColorStop(0.5, '#2aa8bc'); disc.addColorStop(0.75, '#1a1030'); disc.addColorStop(1, '#c0309e');
    g.fillStyle = disc; g.beginPath(); g.arc(0, 0, 42, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1.5;
    for (const r of [16, 24, 32, 40]) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = '#05070c'; g.beginPath(); g.arc(0, 0, 10, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#58c8d8'; g.beginPath(); g.arc(0, 0, 3, 0, Math.PI * 2); g.fill();
    g.restore();

    // song title: the imported file name, scrolling cleanly
    const title = has ? m.title : 'NO MUSIC LOADED  ·  PRESS  U  TO IMPORT YOUR SONGS';
    const CX0 = 140, CW2 = MW - CX0 - 22;
    g.font = '700 30px Orbitron, "Segoe UI", sans-serif';
    if (title !== lastTitle) { lastTitle = title; titleW = g.measureText(title).width; musicClock = 0; }
    g.save();
    g.beginPath(); g.rect(CX0, 82, CW2, 44); g.clip();
    g.fillStyle = '#e4ecf3'; g.textAlign = 'left';
    if (titleW <= CW2) g.fillText(title, CX0, 104);
    else {
      const gap = 90, loop = titleW + gap, off = (Math.max(0, musicClock - 1.2) * 60) % loop;
      g.fillText(title, CX0 - off, 104);
      g.fillText(title, CX0 - off + loop, 104);
    }
    g.restore();

    // meta + progress
    g.textAlign = 'left'; g.fillStyle = '#e0a028'; g.font = '700 13px Orbitron, monospace';
    g.fillText(has ? `LOCAL FILE · ${m.ext || 'AUDIO'}` : 'AUX · STANDBY', CX0, 142);
    g.textAlign = 'right'; g.fillStyle = 'rgba(190,215,235,.8)';
    g.fillText(has ? `${fmt(m.pos)} / ${m.dur ? fmt(m.dur) : '--:--'}` : '0:00 / 0:00', MW - 22, 142);
    const frac = has && m.dur > 0 ? Math.min(1, m.pos / m.dur) : 0;
    g.fillStyle = 'rgba(120,160,210,.2)'; g.beginPath(); g.roundRect(22, 164, MW - 44, 6, 3); g.fill();
    if (frac > 0) {
      const pg = g.createLinearGradient(22, 0, MW - 22, 0); pg.addColorStop(0, '#2aa8bc'); pg.addColorStop(1, '#c0309e');
      g.fillStyle = pg; g.beginPath(); g.roundRect(22, 164, (MW - 44) * frac, 6, 3); g.fill();
      g.fillStyle = '#dfe8f0'; g.beginPath(); g.arc(22 + (MW - 44) * frac, 167, 6, 0, Math.PI * 2); g.fill();
    }

    // animated audio visualizer
    const bx = 22, bw = (MW - 44) / NB, base = 232, maxH = 50;
    for (let i = 0; i < NB; i++) {
      const h = Math.max(3, barsS[i] * maxH), x = bx + i * bw;
      const col = g.createLinearGradient(0, base, 0, base - maxH);
      col.addColorStop(0, '#2aa8bc'); col.addColorStop(0.55, '#7650d0'); col.addColorStop(1, '#c0309e');
      g.fillStyle = col; g.fillRect(x + 1.5, base - h, bw - 3, h);
      g.fillStyle = '#c8d4e0'; g.fillRect(x + 1.5, base - Math.max(4, peaks[i] * maxH) - 3, bw - 3, 2);
    }
    g.textAlign = 'center'; g.fillStyle = 'rgba(160,195,225,.55)'; g.font = '700 10px Orbitron, monospace';
    g.fillText('U IMPORT   ·   P PLAY / PAUSE   ·   N NEXT', MW / 2, 248);
    musicTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ update */
  let wheelAng = 0, clusterT = 0, musicT = 0, shownKmh = 0;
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

    shownKmh += (s.kmh - shownKmh) * (1 - Math.exp(-dt * 12));
    clusterT += dt; musicT += dt;
    if (clusterT > 0.04) { clusterT = 0; drawGauge(s.kmh, s.rpm, s.gear); }
    if (musicT > 0.04) { drawMusic(musicT, s.music, s.spectrum); musicT = 0; }
    drawClock();
    // faint night glow only: the cabin stays dark and moody in daylight
    const g = 0.5 + s.glow * 0.5;
    for (const m of lit) m.emissiveIntensity = g;
    exposure.value = 0.7 - s.glow * 0.2;
    gaugeMat.color.setScalar(0.85 + s.glow * 0.1);
    musicMat.color.setScalar(0.75 + s.glow * 0.08); // stays under the bloom threshold, even at night
  }

  drawGauge(0, 0.14, 'N');
  drawClock();
  drawMusic(0.001, { title: '', ext: '', index: 0, count: 0, playing: false, pos: 0, dur: 0 }, (n, o) => o.fill(0, 0, n));
  group.position.y = style.eyeDy; // applied last: the lookAt() calls above work in the un-shifted frame
  return { group, update };
}
