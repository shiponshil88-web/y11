import * as THREE from 'three';
import { makeCanvas, mulberry32 } from './math';
import { glowTex } from './shared';

/** Procedural textures + materials shared by every villa interior and the emissive LED architecture (no lights: emissive only). */
const tex = (c: HTMLCanvasElement, repeat = false, srgb = true) => {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
};

function travertineCanvas() {
  const c = makeCanvas(512, 512), g = c.getContext('2d')!, r = mulberry32(77);
  g.fillStyle = '#e4d8c3'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 70; i++) { // horizontal sedimentary banding
    const y = r() * 512, h = 2 + r() * 12;
    g.fillStyle = `rgba(${170 + r() * 40 | 0},${140 + r() * 40 | 0},${100 + r() * 40 | 0},${0.05 + r() * 0.12})`;
    g.fillRect(0, y, 512, h);
  }
  for (let i = 0; i < 520; i++) { // pores
    g.fillStyle = `rgba(120,95,65,${0.12 + r() * 0.25})`;
    g.beginPath(); g.ellipse(r() * 512, r() * 512, 1 + r() * 5, 0.6 + r() * 1.3, 0, 0, 7); g.fill();
  }
  g.fillStyle = 'rgba(255,250,240,0.06)'; for (let i = 0; i < 40; i++) g.fillRect(r() * 512, r() * 512, 40 + r() * 120, 1);
  g.strokeStyle = 'rgba(110,90,65,0.55)'; g.lineWidth = 3; g.strokeRect(0, 0, 512, 512); // grout
  return c;
}
function oakCanvas() {
  const c = makeCanvas(512, 512), g = c.getContext('2d')!, r = mulberry32(31);
  for (let i = 0; i < 8; i++) {
    const l = 38 + r() * 8;
    g.fillStyle = `hsl(${28 + r() * 6},${42 + r() * 10}%,${l}%)`; g.fillRect(0, i * 64, 512, 64);
    for (let k = 0; k < 26; k++) { g.fillStyle = `rgba(60,35,15,${0.05 + r() * 0.1})`; g.fillRect(r() * 512, i * 64 + r() * 64, 60 + r() * 200, 1); }
    g.fillStyle = 'rgba(30,18,8,0.7)'; g.fillRect(0, i * 64, 512, 2);
    g.fillRect(r() * 512, i * 64, 2, 64);
  }
  return c;
}
function marbleCanvas() {
  const c = makeCanvas(512, 512), g = c.getContext('2d')!, r = mulberry32(5);
  g.fillStyle = '#f2f2f0'; g.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 16; i++) {
    g.strokeStyle = `rgba(90,95,105,${0.15 + r() * 0.35})`; g.lineWidth = 0.6 + r() * 2.2;
    g.beginPath(); let x = r() * 512, y = 0; g.moveTo(x, y);
    while (y < 512) { x += (r() - 0.5) * 60; y += 20 + r() * 30; g.lineTo(x, y); }
    g.stroke();
  }
  return c;
}
/** diamond-quilted fabric: colour map + a matching bump map (puffs between the stitch lines) */
function quiltCanvases() {
  const S = 256, col = makeCanvas(S, S), bmp = makeCanvas(S, S);
  const a = col.getContext('2d')!, b = bmp.getContext('2d')!;
  a.fillStyle = '#efe9df'; a.fillRect(0, 0, S, S);
  b.fillStyle = '#ffffff'; b.fillRect(0, 0, S, S);
  const n = 4, cell = S / n;
  for (let i = -n; i <= n * 2; i++) { // stitch valleys
    for (const [dx, dy] of [[1, 1], [1, -1]]) {
      a.strokeStyle = 'rgba(120,105,88,0.7)'; a.lineWidth = 1.6;
      b.strokeStyle = '#000'; b.lineWidth = 7;
      a.beginPath(); b.beginPath();
      const x0 = i * cell, y0 = dy > 0 ? 0 : S;
      a.moveTo(x0, y0); a.lineTo(x0 + dx * S, y0 + dy * S); b.moveTo(x0, y0); b.lineTo(x0 + dx * S, y0 + dy * S);
      a.stroke(); b.stroke();
    }
  }
  const sh = b.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S); // soften
  sh.addColorStop(0, 'rgba(255,255,255,0)'); sh.addColorStop(1, 'rgba(255,255,255,0)'); b.fillStyle = sh; b.fillRect(0, 0, S, S);
  b.filter = 'blur(3px)'; b.drawImage(bmp, 0, 0);
  return { col, bmp };
}
function weaveBump() {
  const S = 128, c = makeCanvas(S, S), g = c.getContext('2d')!, r = mulberry32(9);
  g.fillStyle = '#888'; g.fillRect(0, 0, S, S);
  for (let y = 0; y < S; y += 2) for (let x = 0; x < S; x += 2) { const v = 110 + (((x + y) >> 1) % 2) * 40 + r() * 30; g.fillStyle = `rgb(${v},${v},${v})`; g.fillRect(x, y, 2, 2); }
  return c;
}
function screenCanvas() {
  const c = makeCanvas(512, 256), g = c.getContext('2d')!;
  const sky = g.createLinearGradient(0, 0, 0, 256);
  sky.addColorStop(0, '#16224d'); sky.addColorStop(0.55, '#d4546a'); sky.addColorStop(0.75, '#ffb457'); sky.addColorStop(1, '#10283f');
  g.fillStyle = sky; g.fillRect(0, 0, 512, 256);
  g.fillStyle = '#ffe9a8'; g.beginPath(); g.arc(300, 158, 26, 0, 7); g.fill();
  g.fillStyle = '#0c1d33'; g.fillRect(0, 175, 512, 81);
  g.fillStyle = 'rgba(255,200,120,.55)'; for (let i = 0; i < 9; i++) g.fillRect(270 + i * 3 - 10, 178 + i * 8, 60 - i * 5, 2);
  g.fillStyle = '#0a1626'; g.beginPath(); g.moveTo(0, 175); for (let x = 0; x <= 512; x += 32) g.lineTo(x, 150 + Math.sin(x * 0.03) * 16); g.lineTo(512, 175); g.fill();
  return c;
}

export interface VillaMats {
  [k: string]: any;
  update: (lamp: number, dayF: number) => void;
}

export function makeVillaMats(skyEnv: THREE.Texture | null): VillaMats {
  const env = { envMap: skyEnv };
  const std = (o: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ ...env, ...o });
  const travT = tex(travertineCanvas(), true), oakT = tex(oakCanvas(), true), marbT = tex(marbleCanvas(), true);
  const q = quiltCanvases(), quiltT = tex(q.col, true), quiltB = tex(q.bmp, true, false), weave = tex(weaveBump(), true, false);
  const screenT = tex(screenCanvas());
  const warmEm = new THREE.Color(0xffd9a8);

  const M = {
    travertine: std({ color: 0xffffff, map: travT, roughness: 0.28, metalness: 0.05, envMapIntensity: 0.55, emissive: warmEm, emissiveMap: travT, emissiveIntensity: 0 }),
    oak: std({ color: 0xffffff, map: oakT, roughness: 0.45, envMapIntensity: 0.3, emissive: warmEm, emissiveMap: oakT, emissiveIntensity: 0 }),
    marble: std({ color: 0xffffff, map: marbT, roughness: 0.12, metalness: 0.05, envMapIntensity: 0.9 }),
    quartz: std({ color: 0xf4f4f2, roughness: 0.2, envMapIntensity: 0.6 }),
    sofa: std({ color: 0x5f6368, roughness: 0.95, bumpMap: weave, bumpScale: 0.6, envMapIntensity: 0.05 }),
    sofaLt: std({ color: 0x9a9690, roughness: 0.95, bumpMap: weave, bumpScale: 0.6, envMapIntensity: 0.05 }),
    mustard: std({ color: 0xc9992b, roughness: 0.9, bumpMap: weave, bumpScale: 0.5 }),
    teal: std({ color: 0x1f7a7a, roughness: 0.9, bumpMap: weave, bumpScale: 0.5 }),
    rug: std({ color: 0x6d675f, roughness: 1, bumpMap: weave, bumpScale: 1.2 }),
    rugBed: std({ color: 0xcfc6b6, roughness: 1, bumpMap: weave, bumpScale: 1.2 }),
    cabinet: std({ color: 0x4b3326, roughness: 0.5, envMapIntensity: 0.25 }),
    cabinetLt: std({ color: 0xd8d4cb, roughness: 0.45, envMapIntensity: 0.25 }),
    steel: std({ color: 0xb8bcc2, roughness: 0.3, metalness: 0.85, envMapIntensity: 0.9 }),
    black: std({ color: 0x15171b, roughness: 0.4, metalness: 0.5 }),
    brass: std({ color: 0xc8a25a, roughness: 0.3, metalness: 0.9, envMapIntensity: 0.8 }),
    bedFrame: std({ color: 0x7a6d62, roughness: 0.92, bumpMap: weave, bumpScale: 0.6 }),
    headFab: std({ color: 0x8b8178, roughness: 0.95, bumpMap: weave, bumpScale: 0.8 }),
    slat: std({ color: 0xb98a58, roughness: 0.55, envMapIntensity: 0.2 }),
    quilt: std({ color: 0xffffff, map: quiltT, bumpMap: quiltB, bumpScale: 2.2, roughness: 0.92, envMapIntensity: 0.04 }),
    duvet: std({ color: 0xf3eee4, map: quiltT, bumpMap: quiltB, bumpScale: 1.6, roughness: 0.95, envMapIntensity: 0.04 }),
    throwM: std({ color: 0x35373d, roughness: 1, bumpMap: weave, bumpScale: 1.4 }),
    pillow: std({ color: 0xf8f5ee, roughness: 0.95, bumpMap: weave, bumpScale: 0.8 }),
    pillowAcc: std({ color: 0x9aa7b3, roughness: 0.95, bumpMap: weave, bumpScale: 0.8 }),
    pot: std({ color: 0xcfc9bd, roughness: 0.6 }),
    leaf: std({ color: 0x2f7a3e, roughness: 0.9 }),
    clothA: std({ color: 0xe9e4da, roughness: 1 }), clothB: std({ color: 0x2c3a52, roughness: 1 }), clothC: std({ color: 0x9c4a3c, roughness: 1 }), clothD: std({ color: 0x55606a, roughness: 1 }),
    mirror: std({ color: 0xcfd8df, roughness: 0.03, metalness: 1, envMapIntensity: 1.2 }),
    screen: new THREE.MeshBasicMaterial({ map: screenT, color: 0x888888, toneMapped: false }),
    // emissive LED architecture (amber #ffbe55 / architectural cyan / cool white)
    amber: new THREE.MeshStandardMaterial({ color: 0x2a1c08, emissive: 0xffbe55, emissiveIntensity: 0.15 }),
    cyan: new THREE.MeshStandardMaterial({ color: 0x06222a, emissive: 0x58e6ff, emissiveIntensity: 0.15 }),
    cool: new THREE.MeshStandardMaterial({ color: 0x1c2226, emissive: 0xe6f6ff, emissiveIntensity: 0.15 }),
    shade: new THREE.MeshStandardMaterial({ color: 0x3a2a10, emissive: 0xffbe55, emissiveIntensity: 0.2, roughness: 0.8 }),
    bedGlow: new THREE.MeshBasicMaterial({ map: glowTex, color: 0xffbe55, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }),
  };
  const update = (l: number, dayF: number) => {
    M.amber.emissiveIntensity = 0.18 + l * 3.6;
    M.cyan.emissiveIntensity = 0.18 + l * 3.2;
    M.cool.emissiveIntensity = 0.18 + l * 3.0;
    M.shade.emissiveIntensity = 0.25 + l * 3.4;
    M.bedGlow.opacity = l * 0.55;
    M.travertine.emissiveIntensity = l * 0.16; M.oak.emissiveIntensity = l * 0.12;
    const s = 0.5 + (1 - dayF) * 0.5; M.screen.color.setScalar(s * 0.9);
  };
  return Object.assign(M, { update }) as unknown as VillaMats;
}
