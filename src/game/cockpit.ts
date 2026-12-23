import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { makeCanvas } from './math';
import type { MusicView } from './music';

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
  /** live snapshot of the music player + a spectrum getter for the dashboard visualizer */
  music: MusicView; spectrum: (n: number, out: Float32Array) => void;
}
export interface Cockpit {
  group: THREE.Group;
  /** meshes of the exterior that must be hidden while sitting inside (roof panel) */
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
function leatherTexture(stitch: boolean) {
  const c = makeCanvas(128, 128), g = c.getContext('2d')!;
  g.fillStyle = '#0b0e14'; g.fillRect(0, 0, 128, 128); // matte black Alcantara / leather
  const img = g.getImageData(0, 0, 128, 128);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (Math.random() - 0.5) * 9;
    img.data[i] += n; img.data[i + 1] += n; img.data[i + 2] += n * 1.1;
  }
  g.putImageData(img, 0, 0);
  if (stitch) {
    g.strokeStyle = 'rgba(120,130,150,.55)'; g.lineWidth = 1.4; g.setLineDash([6, 4]);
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

  // moody cabin: every interior surface is matte charcoal (#0b0e14, roughness .85) and the light that reaches it
  // (hemisphere + sun, there are no cabin lamps) is scaled down by a shared "interior exposure" uniform
  const INTERIOR = 0x0b0e14;
  const exposure = { value: 0.62 };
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
    m.emissive = new THREE.Color(0x121722); // just enough self-glow to keep the shapes readable
    m.emissiveIntensity = 0.1;
    lit.push(m);
    return m;
  };
  const carbonT = carbonTexture(); carbonT.repeat.set(5, 2);
  const carbon = std({ color: 0xffffff, map: carbonT, roughness: 0.85, metalness: 0.15 });
  const leatherT = leatherTexture(true); leatherT.repeat.set(3, 1);
  const leatherT2 = leatherTexture(true); leatherT2.repeat.set(2, 1);
  const leather = std({ color: 0xffffff, map: leatherT, roughness: 0.85, metalness: 0.0 });
  const doorLeather = std({ color: 0xffffff, map: leatherT2, roughness: 0.85 });
  const alcantara = std({ color: INTERIOR, roughness: 0.85 }); // roof lining
  alcantara.emissive.set(0x151a26);
  const trim = std({ color: 0x4a5160, roughness: 0.5, metalness: 0.8 }); trim.emissive.set(0x0c0f15);
  const plastic = std({ color: INTERIOR, roughness: 0.85, metalness: 0.05 });
  const carpet = std({ color: 0x05070a, roughness: 1 });
  const cyanLed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0x22e8ff).multiplyScalar(1.5), fog: false });
  const amberLed = new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb020).multiplyScalar(1.5), fog: false });
  const paint = new THREE.MeshStandardMaterial({ color: 0xc0134f, roughness: 0.28, metalness: 0.5 });
  const mirrorGlass = new THREE.MeshStandardMaterial({ color: 0x1a2634, roughness: 0.05, metalness: 1 });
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

  // instrument binnacle: hood + cheeks around the dials in front of the driver
  // (the eye sits above the dash, so the cluster is a free-standing digital display with a slim carbon bezel)
  const CLX = WHEEL_X + 0.012; // cluster centre line
  for (const s of [-1, 1]) rbox(0.012, 0.19, 0.03, 0.005, carbon, CLX + s * 0.222, 1.062, -0.335).rotation.x = -0.3;
  rbox(0.456, 0.014, 0.03, 0.005, carbon, CLX, 1.16, -0.378).rotation.x = -0.3;
  rbox(0.456, 0.014, 0.03, 0.005, carbon, CLX, 0.965, -0.292).rotation.x = -0.3;

  /* ------------------------------------------------------------ twin circular digital dials (canvas) */
  // large Tachometer / RPM ring (centre-left, with the gear read-out) + circular Speedometer (right)
  const dialGroup = new THREE.Group();
  dialGroup.position.set(WHEEL_X, 1.06, -0.34);
  dialGroup.rotation.x = -0.3;
  group.add(dialGroup);
  rbox(0.43, 0.2, 0.012, 0.03, plastic, 0.012, 0, -0.012, dialGroup); // dark backplate

  const DS = 256, DC = 128;
  const mkDial = (radius: number, x: number, y: number) => {
    const cv = makeCanvas(DS, DS), g = cv.getContext('2d')!;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = SRGB; tex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(1.5, 1.5, 1.5), fog: false });
    const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 72), mat);
    mesh.position.set(x, y, 0);
    dialGroup.add(mesh);
    const ring = new THREE.Mesh(new THREE.TorusGeometry(radius + 0.003, 0.0035, 8, 72), trim);
    ring.position.set(x, y, 0.001);
    dialGroup.add(ring);
    return { cv, g, tex, mat };
  };
  const tach = mkDial(0.09, -0.065, 0);
  const speedo = mkDial(0.075, 0.105, -0.004);

  const A0 = Math.PI * 0.75, SWEEP = Math.PI * 1.5; // 270 degree sweep, opening at the bottom
  const polar = (r: number, f: number) => [DC + Math.cos(A0 + SWEEP * f) * r, DC + Math.sin(A0 + SWEEP * f) * r] as const;
  const arc = (g: CanvasRenderingContext2D, r: number, f0: number, f1: number) => {
    g.beginPath(); g.arc(DC, DC, r, A0 + SWEEP * f0, A0 + SWEEP * f1); g.stroke();
  };
  function dialBase(g: CanvasRenderingContext2D, accent: string) {
    g.clearRect(0, 0, DS, DS);
    const bg = g.createRadialGradient(DC, DC, 8, DC, DC, 128);
    bg.addColorStop(0, '#07101a'); bg.addColorStop(0.75, '#03070d'); bg.addColorStop(1, '#010306');
    g.fillStyle = bg; g.beginPath(); g.arc(DC, DC, 127, 0, Math.PI * 2); g.fill();
    g.strokeStyle = accent; g.globalAlpha = 0.45; g.lineWidth = 3; g.beginPath(); g.arc(DC, DC, 123, 0, Math.PI * 2); g.stroke(); g.globalAlpha = 1;
    g.lineCap = 'butt'; g.lineWidth = 15; g.strokeStyle = '#0c1a25'; arc(g, 100, 0, 1); // empty track
  }
  function tickMarks(g: CanvasRenderingContext2D, majors: number, minorPer: number, labels: string[], redFrom: number) {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    const total = majors * minorPer;
    for (let i = 0; i <= total; i++) {
      const f = i / total, major = i % minorPer === 0, red = f >= redFrom;
      const [x0, y0] = polar(major ? 80 : 84, f), [x1, y1] = polar(90, f);
      g.strokeStyle = red ? '#ff4d5e' : major ? '#9fefff' : '#3d6b7c'; g.lineWidth = major ? 3 : 1.5;
      g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke();
    }
    g.font = '700 15px Orbitron, monospace';
    labels.forEach((t, i) => {
      const f = i / majors, [x, y] = polar(66, f);
      g.fillStyle = f >= redFrom ? '#ff6a78' : '#bdf6ff';
      g.fillText(t, x, y);
    });
  }

  // ---- RPM ring: animated radial arc, redline, gear read-out
  let tachKey = '';
  function drawTach(rpm: number, gear: string, phase: string) {
    const f = Math.min(1, Math.max(0, rpm));
    const key = `${Math.round(f * 90)}|${gear}|${phase}`;
    if (key === tachKey) return;
    tachKey = key;
    const g = tach.g;
    dialBase(g, '#22e8ff');
    const RED = 0.86, AMB = 0.68;
    g.shadowBlur = 14;
    const seg = (a: number, b: number, col: string) => { if (b > a) { g.strokeStyle = col; g.shadowColor = col; arc(g, 100, a, b); } };
    seg(0, Math.min(f, AMB), '#22e8ff');
    seg(AMB, Math.min(f, RED), '#ffb020');
    seg(RED, f, '#ff3b4e');
    g.shadowBlur = 0;
    g.strokeStyle = 'rgba(255,59,78,.35)'; g.lineWidth = 15; arc(g, 100, Math.max(f, RED), 1); // dim redline zone
    if (f > 0.01) { // bright tip
      const [tx, ty] = polar(100, f);
      g.fillStyle = '#ffffff'; g.shadowColor = '#ffffff'; g.shadowBlur = 12;
      g.beginPath(); g.arc(tx, ty, 4.5, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
    }
    tickMarks(g, 8, 2, ['0', '1', '2', '3', '4', '5', '6', '7', '8'], 0.86);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#22e8ff'; g.font = '700 11px Orbitron, monospace'; g.fillText('GEAR', DC, 92);
    g.shadowColor = '#ffb020'; g.shadowBlur = 20;
    g.fillStyle = '#ffc94d'; g.font = '900 64px Orbitron, monospace'; g.fillText(gear, DC, 134);
    g.shadowBlur = 0;
    g.fillStyle = '#ffb020'; g.font = '700 10px Orbitron, monospace'; g.fillText('RPM x1000', DC, 174);
    g.fillStyle = f >= RED ? '#ff6a78' : '#6ff3ff'; g.font = '700 16px Orbitron, monospace'; g.fillText((f * 8).toFixed(1), DC, 192);
    g.fillStyle = 'rgba(160,230,255,.6)'; g.font = '700 9px Orbitron, monospace'; g.fillText(phase, DC, 222);
    tach.tex.needsUpdate = true;
  }

  // ---- circular speedometer: arc + needle + digital KM/H read-out
  const SPEED_MAX = 300;
  let speedKey = '';
  function drawSpeedo(kmh: number, shown: number) {
    const f = Math.min(1, Math.max(0, shown / SPEED_MAX));
    const key = `${Math.round(f * 120)}|${kmh}`;
    if (key === speedKey) return;
    speedKey = key;
    const g = speedo.g;
    dialBase(g, '#ffb020');
    g.shadowBlur = 14;
    const grad = g.createLinearGradient(30, 220, 226, 220);
    grad.addColorStop(0, '#22e8ff'); grad.addColorStop(0.6, '#6ff3ff'); grad.addColorStop(1, '#ff6ad5');
    g.strokeStyle = grad; g.shadowColor = '#22e8ff'; arc(g, 100, 0, f);
    g.shadowBlur = 0;
    tickMarks(g, 6, 5, ['0', '50', '100', '150', '200', '250', '300'], 2);
    // needle
    const ang = A0 + SWEEP * f;
    g.save(); g.translate(DC, DC); g.rotate(ang);
    g.shadowColor = '#ffb020'; g.shadowBlur = 14;
    g.fillStyle = '#ffb020';
    g.beginPath(); g.moveTo(34, -2.6); g.lineTo(96, -0.8); g.lineTo(96, 0.8); g.lineTo(34, 2.6); g.closePath(); g.fill();
    g.restore();
    g.shadowBlur = 0;
    g.fillStyle = '#10202b'; g.strokeStyle = '#ffb020'; g.lineWidth = 3;
    g.beginPath(); g.arc(DC, DC, 14, 0, Math.PI * 2); g.fill(); g.stroke();
    // digital read-out (sits in the open gap at the bottom of the dial)
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = '#22e8ff'; g.shadowBlur = 14;
    g.fillStyle = '#6ff3ff'; g.font = '900 42px Orbitron, monospace'; g.fillText(String(kmh), DC, 176);
    g.shadowBlur = 0;
    g.fillStyle = '#ffb020'; g.font = '700 15px Orbitron, monospace'; g.fillText('KM/H', DC, 206);
    speedo.tex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ centre infotainment screen: car music player */
  const MW = 512, MH = 320;
  const mv = makeCanvas(MW, MH), mg = mv.getContext('2d')!;
  const musicTex = new THREE.CanvasTexture(mv); musicTex.colorSpace = SRGB; musicTex.anisotropy = 4;
  const musicMat = new THREE.MeshBasicMaterial({ map: musicTex, color: new THREE.Color(1.3, 1.3, 1.3), fog: false });
  const MUSIC_X = 0.08;
  const music = new THREE.Mesh(new THREE.PlaneGeometry(0.29, 0.18125), musicMat);
  music.position.set(MUSIC_X, 1.0, -0.322); // a hair in front of its bezel (no z-fighting)
  music.lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
  group.add(music);
  rbox(0.315, 0.205, 0.03, 0.014, plastic, MUSIC_X, 1.0, -0.345).lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
  box(0.09, 0.06, 0.04, plastic, MUSIC_X, 0.935, -0.36); // pedestal into the dash top
  box(0.2, 0.004, 0.004, cyanLed, MUSIC_X, 0.882, -0.22); // faint under-glow strip

  const NB = 32;
  const barsRaw = new Float32Array(NB), barsS = new Float32Array(NB), peaks = new Float32Array(NB);
  const fmt = (t: number) => { const s = Math.max(0, Math.floor(t)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
  let musicClock = 0, discAng = 0, lastTitle = '', titleW = 0;
  function drawMusic(dt: number, m: MusicView, spectrum: (n: number, o: Float32Array) => void) {
    musicClock += dt;
    const has = m.count > 0;
    if (m.playing) discAng += dt * 1.6;
    // spectrum (smoothed, with falling peak caps); synthetic standby shimmer when idle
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
    const bg = g.createLinearGradient(0, 0, MW, MH);
    bg.addColorStop(0, '#04060c'); bg.addColorStop(1, '#0b0a1a');
    g.fillStyle = bg; g.beginPath(); g.roundRect(2, 2, MW - 4, MH - 4, 20); g.fill();
    g.strokeStyle = 'rgba(255,43,214,.45)'; g.lineWidth = 2; g.stroke();
    g.textBaseline = 'middle';

    // header
    g.textAlign = 'left';
    g.shadowColor = '#22e8ff'; g.shadowBlur = 14; g.fillStyle = '#6ff3ff'; g.font = '900 26px Orbitron, monospace';
    g.fillText('NOW PLAYING', 24, 32);
    g.shadowBlur = 0;
    g.textAlign = 'right'; g.fillStyle = 'rgba(190,230,255,.75)'; g.font = '700 16px Orbitron, monospace';
    g.fillText(has ? `${String(m.index).padStart(2, '0')}/${String(m.count).padStart(2, '0')}` : '--/--', MW - 60, 32);
    // play / pause glyph
    g.fillStyle = m.playing ? '#38f59a' : '#ffb020'; g.shadowColor = g.fillStyle; g.shadowBlur = 10;
    if (m.playing) { g.beginPath(); g.moveTo(MW - 44, 20); g.lineTo(MW - 24, 32); g.lineTo(MW - 44, 44); g.closePath(); g.fill(); }
    else { g.fillRect(MW - 44, 20, 7, 24); g.fillRect(MW - 31, 20, 7, 24); }
    g.shadowBlur = 0;

    // spinning disc
    const dx = 72, dy = 112;
    g.save(); g.translate(dx, dy); g.rotate(discAng);
    const disc = g.createConicGradient(0, 0, 0);
    disc.addColorStop(0, '#ff2bd6'); disc.addColorStop(0.25, '#1a1030'); disc.addColorStop(0.5, '#22e8ff'); disc.addColorStop(0.75, '#1a1030'); disc.addColorStop(1, '#ff2bd6');
    g.fillStyle = disc; g.shadowColor = '#ff2bd6'; g.shadowBlur = m.playing ? 18 : 6;
    g.beginPath(); g.arc(0, 0, 44, 0, Math.PI * 2); g.fill(); g.shadowBlur = 0;
    g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = 1.5;
    for (const r of [16, 24, 32, 40]) { g.beginPath(); g.arc(0, 0, r, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = '#04060c'; g.beginPath(); g.arc(0, 0, 11, 0, Math.PI * 2); g.fill();
    g.fillStyle = '#6ff3ff'; g.beginPath(); g.arc(0, 0, 3, 0, Math.PI * 2); g.fill();
    g.restore();

    // song title: the file name, scrolling cleanly across the screen
    const title = has ? m.title : 'NO MUSIC LOADED  ·  PRESS  U  TO IMPORT YOUR SONGS';
    const CX0 = 140, CW = MW - CX0 - 22;
    g.font = '700 30px Orbitron, "Segoe UI", sans-serif';
    if (title !== lastTitle) { lastTitle = title; titleW = g.measureText(title).width; musicClock = 0; }
    g.save();
    g.beginPath(); g.rect(CX0, 80, CW, 44); g.clip();
    g.fillStyle = '#ffffff'; g.shadowColor = '#22e8ff'; g.shadowBlur = 10; g.textAlign = 'left';
    if (titleW <= CW) g.fillText(title, CX0, 102);
    else {
      const gap = 90, loop = titleW + gap, off = ((Math.max(0, musicClock - 1.2)) * 60) % loop;
      g.fillText(title, CX0 - off, 102);
      g.fillText(title, CX0 - off + loop, 102);
    }
    g.restore();
    g.shadowBlur = 0;
    // fade the clip edges
    const fl = g.createLinearGradient(CX0, 0, CX0 + 18, 0); fl.addColorStop(0, '#05070d'); fl.addColorStop(1, 'rgba(5,7,13,0)');
    g.fillStyle = fl; g.fillRect(CX0, 80, 18, 44);
    const fr = g.createLinearGradient(MW - 22 - 18, 0, MW - 22, 0); fr.addColorStop(0, 'rgba(7,8,18,0)'); fr.addColorStop(1, '#070812');
    g.fillStyle = fr; g.fillRect(MW - 22 - 18, 80, 18, 44);

    // meta + progress
    g.textAlign = 'left'; g.fillStyle = '#ffb020'; g.font = '700 14px Orbitron, monospace';
    g.fillText(has ? `LOCAL FILE · ${m.ext || 'AUDIO'}` : 'AUX · STANDBY', CX0, 140);
    g.textAlign = 'right'; g.fillStyle = 'rgba(190,230,255,.8)';
    g.fillText(has ? `${fmt(m.pos)} / ${m.dur ? fmt(m.dur) : '--:--'}` : '0:00 / 0:00', MW - 22, 140);
    const frac = has && m.dur > 0 ? Math.min(1, m.pos / m.dur) : 0;
    g.fillStyle = 'rgba(120,190,255,.18)'; g.beginPath(); g.roundRect(24, 162, MW - 48, 6, 3); g.fill();
    if (frac > 0) {
      const pg = g.createLinearGradient(24, 0, MW - 24, 0); pg.addColorStop(0, '#22e8ff'); pg.addColorStop(1, '#ff2bd6');
      g.fillStyle = pg; g.shadowColor = '#22e8ff'; g.shadowBlur = 8; g.beginPath(); g.roundRect(24, 162, (MW - 48) * frac, 6, 3); g.fill(); g.shadowBlur = 0;
      g.fillStyle = '#fff'; g.beginPath(); g.arc(24 + (MW - 48) * frac, 165, 6, 0, Math.PI * 2); g.fill();
    }

    // animated audio visualizer
    const bx = 24, bw = (MW - 48) / NB, base = 282, maxH = 96;
    for (let i = 0; i < NB; i++) {
      const h = Math.max(3, barsS[i] * maxH), x = bx + i * bw;
      const col = g.createLinearGradient(0, base, 0, base - maxH);
      col.addColorStop(0, '#22e8ff'); col.addColorStop(0.55, '#8b5cf6'); col.addColorStop(1, '#ff2bd6');
      g.fillStyle = col; g.shadowColor = i % 2 ? '#22e8ff' : '#ff2bd6'; g.shadowBlur = 8;
      g.fillRect(x + 1.5, base - h, bw - 3, h);
      g.shadowBlur = 0;
      g.fillStyle = '#ffffff'; g.fillRect(x + 1.5, base - Math.max(4, peaks[i] * maxH) - 3, bw - 3, 2);
    }
    // key hints
    g.textAlign = 'center'; g.fillStyle = 'rgba(160,210,240,.55)'; g.font = '700 11px Orbitron, monospace';
    g.fillText('U IMPORT   ·   P PLAY / PAUSE   ·   N NEXT', MW / 2, 302);
    musicTex.needsUpdate = true;
  }

  /* ------------------------------------------------------------ nav screen (moved to the passenger side) */
  const nv = makeCanvas(256, 160), ng = nv.getContext('2d')!;
  const navTex = new THREE.CanvasTexture(nv); navTex.colorSpace = SRGB; navTex.anisotropy = 4;
  const navMat = new THREE.MeshBasicMaterial({ map: navTex, color: new THREE.Color(1.1, 1.1, 1.1), fog: false });
  const NAV_X = 0.47;
  const nav = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.1625), navMat);
  nav.position.set(NAV_X, 1.0, -0.322);
  nav.lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
  group.add(nav);
  rbox(0.285, 0.19, 0.03, 0.012, plastic, NAV_X, 1.0, -0.345).lookAt(COCKPIT_EYE.x, COCKPIT_EYE.y - 0.08, COCKPIT_EYE.z);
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
  const wheelLeather = dim(new THREE.MeshStandardMaterial({ color: INTERIOR, roughness: 0.85, metalness: 0.0, emissive: 0x121722, emissiveIntensity: 0.25 }));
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
  let wheelAng = 0, clusterT = 0, navT = 0, musicT = 0, shownKmh = 0;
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

    shownKmh += (s.kmh - shownKmh) * (1 - Math.exp(-dt * 12)); // needle glides instead of stepping
    clusterT += dt; navT += dt; musicT += dt;
    if (clusterT > 0.04) { clusterT = 0; drawTach(s.rpm, s.gear, s.phase); drawSpeedo(s.kmh, shownKmh); }
    if (navT > 0.2) { navT = 0; drawNav(s.loc, s.heading, s.phase); }
    if (musicT > 0.04) { drawMusic(musicT, s.music, s.spectrum); musicT = 0; }
    // faint night glow only: the cabin stays dark and moody in daylight
    const g = 0.5 + s.glow * 0.5;
    for (const m of lit) m.emissiveIntensity = g;
    exposure.value = 0.7 - s.glow * 0.2;
    const glowK = 1.25 + s.glow * 0.5;
    tach.mat.color.setScalar(glowK); speedo.mat.color.setScalar(glowK);
    musicMat.color.setScalar(1.1 + s.glow * 0.5);
  }

  drawTach(0.14, 'N', 'DAY');
  drawSpeedo(0, 0);
  drawNav('—', 0, 'DAY');
  drawMusic(0.001, { title: '', ext: '', index: 0, count: 0, playing: false, pos: 0, dur: 0 }, (n, o) => o.fill(0, 0, n));
  return { group, update };
}
