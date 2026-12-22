import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { clamp, lerp, mod, rand, wrapAngle } from './math';
import { P, RING_IN, NODES, LANE_O, nodeX, nodeZ, DIRV, signalState } from './config';
import { buildCity, type City } from './city';
import { sunTex } from './textures';
import { buildPlayer, headMat, tailMat, playerTailMat, underMats, beamMat } from './cars';
import { Traffic, type AICar } from './traffic';
import { initAudio, sfx, updateAudio, type AudioRig } from './audio';
import { bridge } from './shared';

const MAX_SPEED = 78;
const REV_MAX = 14;
const WHEEL_BASE = 2.8;
const CAR_R = 1.05;

const fontsReady = () =>
  Promise.race([
    (document.fonts?.load ? document.fonts.load('bold 60px Orbitron') : Promise.resolve()).catch(() => null),
    new Promise((r) => setTimeout(r, 1200)),
  ]);

export function startGame(host: HTMLElement): () => void {
  let stop: (() => void) | null = null;
  let cancelled = false;
  fontsReady().then(() => {
    if (!cancelled) stop = boot(host);
  });
  return () => {
    cancelled = true;
    stop?.();
  };
}

function boot(host: HTMLElement): () => void {
  const $ = (id: string) => document.getElementById(id) as HTMLElement;
  const cleanups: (() => void)[] = [];
  const on = <K extends keyof WindowEventMap>(t: K, fn: (e: WindowEventMap[K]) => void) => {
    window.addEventListener(t, fn as EventListener);
    cleanups.push(() => window.removeEventListener(t, fn as EventListener));
  };

  /* ------------------------------------------------------------------ renderer */
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  const DPR = Math.min(window.devicePixelRatio || 1, 1.75);
  renderer.setPixelRatio(DPR);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.95;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // refreshed once per frame
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#38bdf8');
  scene.fog = new THREE.Fog('#a9d7ec', 25, 540);

  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 1800);
  scene.add(camera);

  const composer = new EffectComposer(renderer);
  composer.renderTarget1.samples = 4;
  composer.renderTarget2.samples = 4;
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.32, 0.5, 0.94);
  bloom.strength = 0.32;
  bloom.threshold = 0.94;
  bloom.radius = 0.5;
  composer.addPass(bloom);
  composer.addPass(new OutputPass());

  /* ------------------------------------------------------------------ lights */
  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6b7280, 1.7);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff3dc, 3.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 1, far: 1100 });
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.4;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);

  /* ------------------------------------------------------------------ sky dome + stars */
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color() }, hor: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, sunGlow: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 hor; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunGlow; varying vec3 vDir;
      void main(){
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 c = mix(hor, top, pow(h, 0.55));
        c = mix(c, hor, exp(-h * 16.0) * 0.55);
        float s = max(dot(d, normalize(sunDir)), 0.0);
        c += sunCol * (pow(s, 5.0) * 0.30 + pow(s, 40.0) * 0.55) * sunGlow;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1200, 32, 20), skyMat);
  sky.renderOrder = -3;
  sky.frustumCulled = false;
  scene.add(sky);

  const starMat = new THREE.PointsMaterial({ color: 0xcfdcff, size: 1.7, sizeAttenuation: false, transparent: true, opacity: 0, depthWrite: false, fog: false });
  const stars = (() => {
    const n = 600, pos = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const th = Math.random() * Math.PI * 2, y = rand(0.06, 1), r = Math.sqrt(1 - y * y);
      pos.set([Math.cos(th) * r * 1150, y * 1150, Math.sin(th) * r * 1150], i * 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const s = new THREE.Points(g, starMat);
    s.renderOrder = -2;
    s.frustumCulled = false;
    scene.add(s);
    return s;
  })();

  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 1 }));
  sunSprite.renderOrder = -1;
  sunSprite.frustumCulled = false;
  scene.add(sunSprite);

  /* ------------------------------------------------------------------ city */
  const city: City = buildCity(scene, renderer);

  /* ------------------------------------------------------------------ player + traffic */
  const player = buildPlayer();
  scene.add(player);
  const traffic = new Traffic(scene, 40);
  player.rotation.order = 'YXZ'; // yaw first, then pitch (kerb ramps), then roll
  bridge.map = { ...city.minimap, ringIn: RING_IN, pitch: P, nodes: NODES };
  bridge.cars = traffic.cars;
  bridge.playing = false;
  bridge.paused = false;

  /* ------------------------------------------------------------------ time of day */
  const C = (h: string) => new THREE.Color(h);
  type Key = {
    top: THREE.Color; hor: THREE.Color; fog: THREE.Color; sun: THREE.Color; hemiSky: THREE.Color; hemiGnd: THREE.Color;
    sunI: number; hemiI: number; elev: number; neon: number; win: number; lamp: number; head: number; glow: number;
    star: number; sunGlow: number; fogFar: number; lane: number; tail: number;
  };
  const KEYS: Record<string, Key> = {
    day: { top: C('#38bdf8'), hor: C('#bfe8f8'), fog: C('#a9d7ec'), sun: C('#fff3dc'), hemiSky: C('#cfe8ff'), hemiGnd: C('#6b7280'),
      sunI: 3.4, hemiI: 1.7, elev: 1.0, neon: 0.22, win: 0.05, lamp: 0, head: 0.2, glow: 0.05, star: 0, sunGlow: 0.3, fogFar: 540, lane: 0.9, tail: 0.8 },
    sunset: { top: C('#311042'), hor: C('#f97316'), fog: C('#8a3b4e'), sun: C('#ffb347'), hemiSky: C('#fb923c'), hemiGnd: C('#311042'),
      sunI: 2.5, hemiI: 1.1, elev: 0.1, neon: 1.7, win: 0.9, lamp: 0.85, head: 1.7, glow: 0.55, star: 0.15, sunGlow: 1.5, fogFar: 440, lane: 0.7, tail: 1.8 },
    night: { top: C('#040814'), hor: C('#070d22'), fog: C('#040814'), sun: C('#7f9cff'), hemiSky: C('#22346b'), hemiGnd: C('#05070f'),
      sunI: 0.55, hemiI: 0.65, elev: -0.3, neon: 3.2, win: 1.4, lamp: 1, head: 3.5, glow: 1, star: 1, sunGlow: 0, fogFar: 380, lane: 0.55, tail: 3.5 },
  };
  const COLOR_KEYS = ['top', 'hor', 'fog', 'sun', 'hemiSky', 'hemiGnd'] as const;
  const NUM_KEYS = ['sunI', 'hemiI', 'elev', 'neon', 'win', 'lamp', 'head', 'glow', 'star', 'sunGlow', 'fogFar', 'lane', 'tail'] as const;
  const TL: [number, string][] = [[0, 'day'], [0.18, 'day'], [0.37, 'sunset'], [0.43, 'sunset'], [0.62, 'night'], [0.86, 'night'], [1, 'day']];
  const ANCHORS = [0.08, 0.40, 0.72];
  const CYCLE_SECONDS = 90;
  const ENV: Key & { phase: string } = {
    top: new THREE.Color(), hor: new THREE.Color(), fog: new THREE.Color(), sun: new THREE.Color(), hemiSky: new THREE.Color(), hemiGnd: new THREE.Color(),
    sunI: 0, hemiI: 0, elev: 0, neon: 0, win: 0, lamp: 0, head: 0, glow: 0, star: 0, sunGlow: 0, fogFar: 540, lane: 1, tail: 1, phase: 'day',
  };
  function sampleEnv(t: number) {
    let i = 0;
    while (i < TL.length - 2 && t > TL[i + 1][0]) i++;
    const [t0, n0] = TL[i], [t1, n1] = TL[i + 1];
    let u = clamp((t - t0) / (t1 - t0), 0, 1);
    u = u * u * (3 - 2 * u);
    const a = KEYS[n0], b = KEYS[n1];
    for (const k of COLOR_KEYS) ENV[k].copy(a[k]).lerp(b[k], u);
    for (const k of NUM_KEYS) ENV[k] = lerp(a[k], b[k], u);
    const dom = u < 0.5 ? n0 : n1;
    ENV.phase = n0 === 'night' && n1 === 'day' && u > 0.1 && u < 0.9 ? 'dawn' : dom;
  }
  const time = { t: 0.08, skipTo: null as number | null };
  const sunDir = new THREE.Vector3(), lightDir = new THREE.Vector3();
  function cycleTimeOfDay() {
    const cur = time.skipTo !== null ? time.skipTo : time.t;
    const next = ANCHORS.find((a) => a > mod(cur, 1) + 0.02);
    const base = Math.floor(cur);
    time.skipTo = next !== undefined ? base + next : base + 1 + ANCHORS[0];
    if (time.skipTo <= time.t) time.skipTo += 1;
  }

  /* ------------------------------------------------------------------ toast / popups */
  function toast(msg: string) {
    const el = $('toast');
    el.textContent = msg;
    el.style.opacity = '1';
    el.style.transform = 'translate(-50%,0)';
    clearTimeout((toast as unknown as { t: number }).t);
    (toast as unknown as { t: number }).t = window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translate(-50%,-6px)';
    }, 1800);
  }
  function popup(text: string, color: string) {
    const d = document.createElement('div');
    d.className = 'pop text-lg sm:text-xl';
    d.textContent = text;
    d.style.color = color;
    d.style.textShadow = `0 0 14px ${color}`;
    $('popups').appendChild(d);
    setTimeout(() => d.remove(), 1300);
  }
  /* ------------------------------------------------------------------ game state */
  const START_X = nodeX(3) + LANE_O[1], START_Z = nodeZ(3) + 100;
  const S = {
    mode: 'title' as 'title' | 'play',
    x: START_X, z: START_Z, yaw: 0, vx: 0, vz: -26, speed: 26, vf: 26, vl: 0, steer: 0, grip: 8,
    score: 0, dist: 0, combo: 0, comboT: 0, invuln: 0, shake: 0, camMode: 0, camYaw: 0,
    muted: false, best: +(localStorage.getItem('neonShutoBest') || 0), driftPts: 0, fov: 62, skid: 0, bumpCd: 0, sigT: 0, throttle: 0, gy: 0, pitch: 0,
  };
  const keys: Record<string, boolean> = {};
  let audio: AudioRig | null = null;

  function resetRun() {
    Object.assign(S, { x: START_X, z: START_Z, yaw: 0, vx: 0, vz: -18, speed: 18, vf: 18, vl: 0, steer: 0, grip: 8, score: 0, dist: 0, combo: 0, comboT: 0, invuln: 0, driftPts: 0 });
    S.camYaw = 0;
    traffic.reset(S);
  }
  /* V: put the car back on the nearest right-hand lane, pointing along the avenue */
  function snapToRoad() {
    const ci = clamp(Math.round(S.x / P) + 3, 0, 6), rj = clamp(Math.round(S.z / P) + 3, 0, 6);
    const dx = S.x - nodeX(ci), dz = S.z - nodeZ(rj);
    const fx = -Math.sin(S.yaw), fz = -Math.cos(S.yaw);
    if (Math.abs(dx) <= Math.abs(dz)) {
      const north = fz < 0;
      S.x = nodeX(ci) + (north ? LANE_O[1] : -LANE_O[1]);
      S.yaw = north ? 0 : Math.PI;
    } else {
      const east = fx > 0;
      S.z = nodeZ(rj) + (east ? LANE_O[1] : -LANE_O[1]);
      S.yaw = east ? -Math.PI / 2 : Math.PI / 2;
    }
    S.vx = S.vz = 0; S.speed = S.vf = S.vl = 0; S.camYaw = S.yaw;
  }

  /* ------------------------------------------------------------------ audio / input */
  const CAM_NAMES = ['CHASE', 'HOOD', 'FAR'];
  const startEl = $('start');
  $('startPrompt').textContent = 'PRESS ANY KEY TO START';
  $('startPrompt').classList.add('blink');
  function startGameMode() {
    if (S.mode !== 'title') return;
    S.mode = 'play';
    bridge.playing = true;
    resetRun();
    audio = initAudio(S.muted);
    startEl.style.opacity = '0';
    setTimeout(() => (startEl.style.display = 'none'), 650);
  }
  function setMuted(m: boolean) {
    S.muted = m;
    if (audio) audio.master.gain.setTargetAtTime(m ? 0 : 0.5, audio.ctx.currentTime, 0.05);
    toast(m ? 'AUDIO MUTED' : 'AUDIO ON');
  }
  on('keydown', (e) => {
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
    if (e.repeat) return;
    if (bridge.paused) return; // map overlay is open: the game ignores the keyboard
    if (e.code === 'KeyM') return; // M opens the full-screen map (handled in App.tsx)
    keys[e.code] = true;
    if (audio && audio.ctx.state === 'suspended') audio.ctx.resume();
    switch (e.code) {
      case 'KeyT': cycleTimeOfDay(); break;
      case 'KeyC': S.camMode = (S.camMode + 1) % 3; break;
      case 'KeyN': setMuted(!S.muted); break;
      case 'KeyV': if (S.mode === 'play') snapToRoad(); break;
    }
    startGameMode();
  });
  on('keyup', (e) => { keys[e.code] = false; });
  on('blur', () => { for (const k in keys) keys[k] = false; });
  const onStartPointer = () => startGameMode();
  startEl.addEventListener('pointerdown', onStartPointer);
  const timeChip = $('timeChip');
  timeChip.addEventListener('click', cycleTimeOfDay);
  cleanups.push(() => {
    startEl.removeEventListener('pointerdown', onStartPointer);
    timeChip.removeEventListener('click', cycleTimeOfDay);
  });
  on('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    bloom.setSize(innerWidth, innerHeight);
  });

  /* ------------------------------------------------------------------ per-frame: time / environment */
  function updateTime(dt: number) {
    if (time.skipTo !== null) {
      time.t += 0.17 * dt;
      if (time.t >= time.skipTo) { time.t = mod(time.skipTo, 1); time.skipTo = null; }
    } else time.t += dt / CYCLE_SECONDS;
    time.t = time.t > 1 && time.skipTo === null ? time.t - 1 : time.t;
  }
  const yellowBase = new THREE.Color(0xf5c518);
  function applyEnvironment() {
    sampleEnv(mod(time.t, 1));
    (scene.background as THREE.Color).copy(ENV.hor);
    scene.fog!.color.copy(ENV.fog);
    (scene.fog as THREE.Fog).far = ENV.fogFar;
    (scene.fog as THREE.Fog).near = 25;

    hemi.color.copy(ENV.hemiSky); hemi.groundColor.copy(ENV.hemiGnd); hemi.intensity = ENV.hemiI;
    sun.color.copy(ENV.sun); sun.intensity = ENV.sunI;

    const az = new THREE.Vector2(-0.5, -0.87).normalize(), ce = Math.cos(ENV.elev), se = Math.sin(ENV.elev);
    sunDir.set(az.x * ce, se, az.y * ce);
    const le = Math.max(ENV.elev, 0.3), lc = Math.cos(le);
    lightDir.set(az.x * lc, Math.sin(le), az.y * lc);

    skyMat.uniforms.top.value.copy(ENV.top); skyMat.uniforms.hor.value.copy(ENV.hor);
    skyMat.uniforms.sunDir.value.copy(sunDir); skyMat.uniforms.sunCol.value.copy(ENV.sun); skyMat.uniforms.sunGlow.value = ENV.sunGlow;
    starMat.opacity = ENV.star * 0.85;

    const vis = clamp((ENV.elev + 0.06) / 0.14, 0, 1);
    sunSprite.material.opacity = vis * 0.9;
    sunSprite.material.color.copy(ENV.sun);
    const ss = 280 + ENV.sunGlow * 200;
    sunSprite.scale.set(ss, ss, 1);

    // windows, neon, lamps
    const dayF = clamp((ENV.elev + 0.1) / 0.5, 0, 1);
    for (const m of city.facadeMats) { m.emissiveIntensity = ENV.win; m.envMapIntensity = 0.08 + 0.9 * dayF; }
    const nowMs = performance.now();
    city.signMats.forEach((m, i) => {
      m.emissiveIntensity = ENV.neon * (ENV.neon > 1 ? 0.9 + 0.1 * Math.sin(nowMs * 0.004 * (1 + i * 0.37) + i * 2) : 1);
    });
    city.neonMats.forEach((m) => (m.emissiveIntensity = ENV.neon * 1.1 + 0.15));
    city.lampMat.emissiveIntensity = ENV.lamp * 4 + 0.1;
    city.poolMat.opacity = ENV.lamp * 0.5;
    city.beaconMat.emissiveIntensity = (0.35 + ENV.neon * 0.6) * (0.55 + 0.45 * Math.sin(nowMs * 0.004));
    city.padLightMat.emissiveIntensity = 0.3 + ENV.lamp * 2.2;
    city.padMat.emissiveIntensity = 0.12 + ENV.win * 0.18;
    headMat.emissiveIntensity = ENV.head;
    tailMat.emissiveIntensity = ENV.tail;
    const braking = (keys.KeyS || keys.ArrowDown) && S.vf > 0.8;
    playerTailMat.emissiveIntensity = ENV.tail + ((braking || keys.Space) && S.mode === 'play' ? 2.5 : 0);
    underMats.forEach((m) => (m.opacity = 0.06 + ENV.glow * 0.85));
    beamMat.opacity = clamp(ENV.head / 3.5, 0, 1) * 0.75;
    const laneF = ENV.lane;
    city.laneMat.color.setScalar(laneF);
    city.yellowMat.color.copy(yellowBase).multiplyScalar(laneF / 0.9);
  }

  /* ------------------------------------------------------------------ player physics (full 2D, heading + velocity) */
  const obstacles = city.obstacles;
  function collideWorld() {
    let impact = 0;
    for (const off of [1.35, -1.35]) {
      for (let pass = 0; pass < 2; pass++) {
        for (const ob of obstacles) {
          const fx = -Math.sin(S.yaw), fz = -Math.cos(S.yaw);
          const cx = S.x + fx * off, cz = S.z + fz * off;
          if (cx < ob.minx - 4 || cx > ob.maxx + 4 || cz < ob.minz - 4 || cz > ob.maxz + 4) continue;
          const sd = ob.sd(cx, cz);
          if (sd >= CAR_R) continue;
          const e = 0.05;
          let nx = ob.sd(cx + e, cz) - ob.sd(cx - e, cz), nz = ob.sd(cx, cz + e) - ob.sd(cx, cz - e);
          const l = Math.hypot(nx, nz);
          if (l < 1e-6) continue;
          nx /= l; nz /= l;
          const pen = CAR_R - sd;
          S.x += nx * pen; S.z += nz * pen;
          const vn = S.vx * nx + S.vz * nz;
          if (vn < 0) {
            impact = Math.max(impact, -vn);
            // soft bounce off the kerb / building line + a little scrub
            S.vx -= 1.3 * vn * nx; S.vz -= 1.3 * vn * nz;
            S.vx *= 0.985; S.vz *= 0.985;
            // nudge heading along the wall so glancing hits slide instead of stick
            const fwdDot = fx * -nz + fz * nx;
            S.yaw += clamp(fwdDot * 0.04 * Math.min(1, -vn / 8), -0.05, 0.05);
          }
        }
      }
    }
    return impact;
  }

  function physicsStep(dt: number, play: boolean) {
    const up = keys.KeyW || keys.ArrowUp, down = keys.KeyS || keys.ArrowDown;
    const left = keys.KeyA || keys.ArrowLeft, right = keys.KeyD || keys.ArrowRight;
    const hb = !!keys.Space && play;
    let sy = Math.sin(S.yaw), cy = Math.cos(S.yaw);
    let fx = -sy, fz = -cy, rx2 = cy, rz2 = -sy;
    let vf = S.vx * fx + S.vz * fz, vl = S.vx * rx2 + S.vz * rz2;
    let throttle = 0;
    if (play) {
      if (up && !down) {
        if (vf < -0.6) vf += 42 * dt;
        else { throttle = 1; vf += (24 * (1 - Math.max(vf, 0) / (MAX_SPEED * 1.04)) + 3) * dt; }
      } else if (down && !up) {
        if (vf > 0.6) vf = Math.max(0, vf - 46 * dt); // S while rolling = brake
        else { throttle = 0.4; vf -= 11 * dt; } // S when stopped = reverse
      } else {
        const drag = (3 + Math.abs(vf) * 0.02) * dt;
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), drag);
      }
      if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);
      vf = clamp(vf, -REV_MAX, MAX_SPEED);
    }
    S.throttle = throttle;
    // recompose along old axes
    S.vx = fx * vf + rx2 * vl;
    S.vz = fz * vf + rz2 * vl;

    // speed-sensitive steering (bicycle model with a lateral-grip limit)
    const steerIn = play ? (right ? 1 : 0) - (left ? 1 : 0) : 0;
    const sf = clamp(Math.abs(vf) / MAX_SPEED, 0, 1);
    const dmax = lerp(0.55, 0.06, Math.pow(sf, 0.45));
    S.steer += (steerIn * dmax - S.steer) * (1 - Math.exp(-dt * (steerIn ? 8 : 12)));
    let omega = (vf * Math.tan(S.steer)) / WHEEL_BASE;
    const wMax = Math.min(2.4, (hb ? 34 : 21) / Math.max(Math.abs(vf), 1));
    omega = clamp(omega, -wMax, wMax);
    if (hb && Math.abs(vf) > 5) omega *= 1.5;
    S.yaw -= omega * dt;
    S.yaw = wrapAngle(S.yaw);

    // re-project on the new heading, then apply tyre grip to the sideways part
    sy = Math.sin(S.yaw); cy = Math.cos(S.yaw);
    fx = -sy; fz = -cy; rx2 = cy; rz2 = -sy;
    vf = S.vx * fx + S.vz * fz;
    vl = S.vx * rx2 + S.vz * rz2;
    const gripT = hb ? 0.9 : 8;
    S.grip += (gripT - S.grip) * (1 - Math.exp(-dt * (hb ? 14 : 3.2)));
    const vlOld = vl;
    vl *= Math.exp(-S.grip * dt);
    vf -= Math.sign(vf) * Math.abs(vlOld - vl) * 0.08; // scrubbing sideways costs a little speed
    S.vx = fx * vf + rx2 * vl;
    S.vz = fz * vf + rz2 * vl;
    S.vf = vf; S.vl = vl;
    S.speed = Math.hypot(S.vx, S.vz);

    S.x += S.vx * dt;
    S.z += S.vz * dt;
  }

  function updatePlayer(dt: number) {
    const play = S.mode === 'play';
    let impact = 0;
    if (!play) {
      // title screen: calm autopilot cruising up the avenue on the right-hand lane
      S.yaw = 0; S.vf = 26; S.vl = 0; S.vx = 0; S.vz = -26; S.speed = 26; S.steer = 0;
      S.x = nodeX(3) + LANE_O[1];
      S.z -= 26 * dt;
      if (S.z < -470) S.z += 940;
      S.throttle = 0.3;
    } else {
      const n = clamp(Math.ceil((Math.max(S.speed, 1) * dt) / 0.9), 1, 6);
      for (let k = 0; k < n; k++) {
        physicsStep(dt / n, true);
        impact = Math.max(impact, collideWorld());
      }
      S.speed = Math.hypot(S.vx, S.vz);
      if (impact > 3) {
        S.shake = Math.max(S.shake, Math.min(0.9, impact / 18));
        if (S.bumpCd <= 0 && impact > 4.5) { sfx(audio, 'bump'); S.bumpCd = 0.25; }
        S.vx *= 0.95; S.vz *= 0.95;
      }
      const wasDrift = Math.abs(S.vl) > 3 && S.speed > 12;
      if (keys.Space && wasDrift) {
        const p = Math.abs(S.vl) * dt * 4;
        S.score += p; S.driftPts += p;
      }
      S.dist += S.speed * dt;
      S.score += S.speed * dt * 0.1;
      const sk = Math.abs(S.vl) > 3.2 && S.speed > 8 ? clamp((Math.abs(S.vl) - 3) / 8, 0, 1) : 0;
      S.skid += (sk - S.skid) * (1 - Math.exp(-dt * 10));
    }
    S.bumpCd = Math.max(0, S.bumpCd - dt);
    S.invuln = Math.max(0, S.invuln - dt);
    S.shake = Math.max(0, S.shake - dt * 1.6);
    S.comboT = Math.max(0, S.comboT - dt);
    if (S.comboT === 0 && S.combo) S.combo = 0;

    // ride over the kerb ramps: sample the ground under the front and rear axles
    const fyx = -Math.sin(S.yaw), fyz = -Math.cos(S.yaw);
    const hF = city.groundH(S.x + fyx * 1.4, S.z + fyz * 1.4), hR = city.groundH(S.x - fyx * 1.4, S.z - fyz * 1.4);
    const gTarget = (hF + hR) / 2, pTarget = Math.atan2(hF - hR, WHEEL_BASE);
    S.gy += (gTarget - S.gy) * (1 - Math.exp(-dt * 30));
    S.pitch += (pTarget - S.pitch) * (1 - Math.exp(-dt * 20));
    player.position.set(S.x, S.gy, S.z);
    const roll = clamp(-S.vl * 0.012, -0.09, 0.09);
    player.rotation.set(S.pitch, S.yaw, roll);
    player.visible = !(S.invuln > 0 && Math.floor(performance.now() / 70) % 2 === 0 && S.camMode !== 1);
  }

  function saveBest() {
    if (S.score > S.best) {
      S.best = Math.floor(S.score);
      localStorage.setItem('neonShutoBest', String(S.best));
    }
  }
  function crash() {
    S.combo = 0; S.comboT = 0; S.invuln = 1.4; S.shake = 1;
    S.score = Math.max(0, S.score - 150);
    const f = $('flash');
    f.style.opacity = '1';
    setTimeout(() => (f.style.opacity = '0'), 160);
    popup('CRASH  -150', '#ff4d6d');
    sfx(audio, 'crash');
    saveBest();
  }

  /* ------------------------------------------------------------------ traffic hooks */
  const viewVec: [number, number] = [0, -1];
  function updateTraffic(dt: number) {
    const play = S.mode === 'play';
    viewVec[0] = -Math.sin(S.camYaw);
    viewVec[1] = -Math.cos(S.camYaw);
    const st = signalState(S.sigT);
    traffic.update(dt, {
      player: S,
      collide: play,
      light: (dir) => (dir % 2 === 0 ? st.ns : st.ew),
      view: viewVec,
      onHit: (car: AICar, nx, nz, pen, avx, avz) => {
        S.x += nx * pen; S.z += nz * pen;
        const rvx = S.vx - avx, rvz = S.vz - avz;
        const vn = rvx * nx + rvz * nz;
        if (vn < 0) {
          S.vx -= 1.15 * vn * nx; S.vz -= 1.15 * vn * nz;
          car.speed *= 0.6;
          if (S.invuln === 0 && -vn > 2.5) {
            S.vx *= 0.65; S.vz *= 0.65;
            crash();
          }
        }
      },
      onNear: () => {
        if (S.invuln > 0) return;
        S.combo++; S.comboT = 3.5;
        const pts = Math.round(50 * S.combo * (0.6 + S.speed / MAX_SPEED));
        S.score += pts;
        popup(`NEAR MISS  +${pts}`, '#ff2bd6');
        sfx(audio, 'near');
      },
    });
  }

  /* ------------------------------------------------------------------ world / camera */
  function updateWorld() {
    sun.target.position.set(S.x, 0, S.z);
    sun.position.copy(sun.target.position).addScaledVector(lightDir, 520);
  }

  const camOff = [new THREE.Vector3(0, 3.4, 8.5), new THREE.Vector3(0, 1.32, -0.9), new THREE.Vector3(0, 7, 16)];
  const lookOff = [new THREE.Vector3(0, 1.2, -14), new THREE.Vector3(0, 1.0, -40), new THREE.Vector3(0, 0.5, -22)];
  const camBlocked = (x: number, z: number) => {
    for (const ob of obstacles) {
      if (x < ob.minx - 6 || x > ob.maxx + 6 || z < ob.minz - 6 || z > ob.maxz + 6) continue;
      if (ob.sd(x, z) < -5) return true;
    }
    return false;
  };
  function updateCamera(dt: number) {
    const hood = S.camMode === 1;
    S.camYaw += wrapAngle(S.yaw - S.camYaw) * (1 - Math.exp(-dt * (hood ? 30 : 3.6)));
    const yawC = hood ? S.yaw : S.camYaw;
    const sn = Math.sin(yawC), cs = Math.cos(yawC);
    const o = camOff[S.camMode], l = lookOff[S.camMode];
    const sh = S.shake * 0.35 + (S.speed / MAX_SPEED) * 0.025;
    // local (ox, oz) -> world: right = (cs, -sn), backward = (sn, cs)
    let px = S.x + cs * o.x + sn * o.z, pz = S.z - sn * o.x + cs * o.z;
    if (!hood) {
      for (let k = 1; k <= 8 && camBlocked(px, pz); k++) {
        const t = 1 - k / 8;
        px = S.x + (cs * o.x + sn * o.z) * t;
        pz = S.z + (-sn * o.x + cs * o.z) * t;
      }
    }
    camera.position.set(px + rand(-sh, sh), o.y + S.gy + rand(-sh, sh) * 0.6, pz + rand(-sh, sh));
    const dist = -l.z;
    camera.lookAt(S.x - sn * dist, l.y + S.gy, S.z - cs * dist);
    const targetFov = (hood ? 72 : 60) + (S.speed / MAX_SPEED) * 16;
    S.fov += (targetFov - S.fov) * (1 - Math.exp(-dt * 4));
    if (Math.abs(camera.fov - S.fov) > 0.01) { camera.fov = S.fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
    sky.position.copy(camera.position);
    stars.position.copy(camera.position);
    sunSprite.position.copy(camera.position).addScaledVector(sunDir, 1000);
  }

  /* ------------------------------------------------------------------ HUD + minimap */
  const H = {
    score: $('score'), best: $('best'), dist: $('dist'), gear: $('gear'), speed: $('speed'), cam: $('camMode'),
    combo: $('combo'), comboBar: $('comboBar'), timeLabel: $('timeLabel'), timeMark: $('timeMark'),
    loc: $('locLabel'),
  };
  const PHASE_UI: Record<string, [string, string]> = {
    day: ['☀ DAY', '#7dd3fc'], sunset: ['🌇 SUNSET', '#fb923c'], night: ['🌃 NIGHT', '#a78bfa'], dawn: ['🌅 DAWN', '#fcd34d'],
  };

  // minimap: static city map rendered once, then rotated around the player each frame
  const MM_SC = 0.8;
  const mmSize = Math.ceil(2 * (RING_IN + 80) * MM_SC);
  const mmBase = document.createElement('canvas');
  mmBase.width = mmBase.height = mmSize;
  {
    const g = mmBase.getContext('2d')!;
    g.fillStyle = '#0a1020';
    g.fillRect(0, 0, mmSize, mmSize);
    g.setTransform(MM_SC, 0, 0, MM_SC, mmSize / 2, mmSize / 2);
    // road area = everything inside the ring hole
    const hole = new Path2D();
    const R = RING_IN, rr2 = 38;
    hole.moveTo(-R + rr2, -R); hole.lineTo(R - rr2, -R); hole.quadraticCurveTo(R, -R, R, -R + rr2);
    hole.lineTo(R, R - rr2); hole.quadraticCurveTo(R, R, R - rr2, R); hole.lineTo(-R + rr2, R);
    hole.quadraticCurveTo(-R, R, -R, R - rr2); hole.lineTo(-R, -R + rr2); hole.quadraticCurveTo(-R, -R, -R + rr2, -R);
    g.fillStyle = '#26324f';
    g.fill(hole);
    const poly = (pts: [number, number][]) => {
      g.beginPath();
      pts.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.closePath();
    };
    g.lineWidth = 1.6 / MM_SC;
    city.minimap.blocks.forEach((b, i) => {
      poly(b);
      g.fillStyle = city.minimap.parks[i] ? '#14402d' : '#0d1528';
      g.fill();
      g.strokeStyle = 'rgba(80,200,255,.55)';
      g.stroke();
    });
    for (const m of city.minimap.medians) { poly(m); g.fillStyle = '#4b5d8f'; g.fill(); }
    for (const m of city.minimap.islands) { poly(m); g.fillStyle = '#33406b'; g.fill(); g.strokeStyle = 'rgba(80,200,255,.4)'; g.lineWidth = 1 / MM_SC; g.stroke(); }
    g.strokeStyle = 'rgba(251,191,36,.75)';
    g.lineWidth = 2.2 / MM_SC;
    for (const s of city.minimap.slips) {
      g.beginPath();
      s.forEach(([x, z], i) => (i ? g.lineTo(x, z) : g.moveTo(x, z)));
      g.stroke();
    }
  }
  const mmCanvas = $('minimap') as HTMLCanvasElement;
  const MM = 184;
  mmCanvas.width = MM * DPR;
  mmCanvas.height = MM * DPR;
  const mm = mmCanvas.getContext('2d')!;
  const MM_VIEW = 230; // metres from centre to edge
  let mmT = 0;
  function drawMinimap(dt: number) {
    mmT += dt;
    if (mmT < 1 / 30) return;
    mmT = 0;
    const Rpx = (MM * DPR) / 2, s = Rpx / MM_VIEW;
    mm.setTransform(1, 0, 0, 1, 0, 0);
    mm.clearRect(0, 0, MM * DPR, MM * DPR);
    mm.save();
    mm.beginPath(); mm.arc(Rpx, Rpx, Rpx - 1, 0, Math.PI * 2); mm.clip();
    mm.fillStyle = '#050914'; mm.fillRect(0, 0, MM * DPR, MM * DPR);
    mm.translate(Rpx, Rpx);
    mm.rotate(S.yaw);
    mm.scale(s, s);
    mm.translate(-S.x, -S.z);
    const half = mmSize / (2 * MM_SC);
    mm.imageSmoothingQuality = 'high';
    mm.drawImage(mmBase, -half, -half, half * 2, half * 2);
    mm.restore();

    // traffic dots (screen-space)
    mm.save();
    mm.beginPath(); mm.arc(Rpx, Rpx, Rpx - 1, 0, Math.PI * 2); mm.clip();
    const cy = Math.cos(S.yaw), sy = Math.sin(S.yaw);
    for (const c of traffic.cars) {
      if (!c.alive) continue;
      const dx = c.x - S.x, dz = c.z - S.z;
      const sx = Rpx + s * (dx * cy - dz * sy), sy2 = Rpx + s * (dx * sy + dz * cy);
      if (Math.hypot(sx - Rpx, sy2 - Rpx) > Rpx) continue;
      mm.save();
      mm.translate(sx, sy2);
      mm.rotate(S.yaw - c.yaw);
      const L = (c.truck ? 3.4 : 2.4) * DPR * 1.5, Wd = (c.truck ? 1.5 : 1.1) * DPR * 1.5;
      mm.fillStyle = c.slipping ? '#fbbf24' : c.truck ? '#e2e8f0' : '#fb7185';
      mm.shadowColor = mm.fillStyle; mm.shadowBlur = 5 * DPR;
      mm.fillRect(-Wd, -L, Wd * 2, L * 2);
      mm.restore();
    }
    // player arrow (always pointing up = heading)
    mm.translate(Rpx, Rpx);
    mm.fillStyle = '#22d3ee';
    mm.shadowColor = '#22d3ee'; mm.shadowBlur = 10 * DPR;
    mm.beginPath();
    mm.moveTo(0, -9 * DPR); mm.lineTo(6 * DPR, 7 * DPR); mm.lineTo(0, 3.5 * DPR); mm.lineTo(-6 * DPR, 7 * DPR);
    mm.closePath(); mm.fill();
    mm.restore();

    // north marker on the rim
    mm.save();
    mm.translate(Rpx + (Rpx - 11 * DPR) * Math.sin(S.yaw), Rpx - (Rpx - 11 * DPR) * Math.cos(S.yaw));
    mm.fillStyle = '#fb7185';
    mm.font = `bold ${11 * DPR}px Orbitron, sans-serif`;
    mm.textAlign = 'center'; mm.textBaseline = 'middle';
    mm.fillText('N', 0, 0);
    mm.restore();
  }

  let hudT = 0;
  const COLS = 'ABCDEFG';
  function updateHUD(dt: number) {
    drawMinimap(dt);
    hudT += dt;
    if (hudT < 0.05) return null;
    hudT = 0;
    const kmh = Math.round(Math.abs(S.vf) * 3.6);
    const reversing = S.vf < -0.8;
    const gear = reversing ? -1 : S.speed < 1 ? 0 : clamp(1 + Math.floor(kmh / 50), 1, 6);
    H.score.textContent = Math.floor(S.score).toLocaleString();
    H.best.textContent = Math.max(S.best, Math.floor(S.score)).toLocaleString();
    H.dist.textContent = (S.dist / 1000).toFixed(1);
    H.gear.textContent = gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);
    H.speed.textContent = String(kmh);
    H.cam.textContent = CAM_NAMES[S.camMode];
    H.combo.textContent = 'x' + S.combo;
    H.comboBar.style.width = (S.comboT / 3.5) * 100 + '%';
    const [lab, col] = PHASE_UI[ENV.phase] || PHASE_UI.day;
    H.timeLabel.textContent = lab;
    H.timeLabel.style.color = col;
    H.timeMark.style.left = mod(time.t, 1) * 100 + '%';
    const ci = clamp(Math.round(S.x / P) + 3, 0, 6), rj = clamp(Math.round(S.z / P) + 3, 0, 6);
    const dx = Math.abs(S.x - nodeX(ci)), dz = Math.abs(S.z - nodeZ(rj));
    const compass = ['N', 'W', 'S', 'E'][Math.round(mod(S.yaw, Math.PI * 2) / (Math.PI / 2)) % 4];
    const where = dx < 15 && dz < 15 ? 'JUNCTION' : dx < dz ? `AVE ${COLS[ci]}` : `${rj + 1}${['ST', 'ND', 'RD'][rj] || 'TH'} ST`;
    H.loc.textContent = `${where} · ${compass}`;
    return { gear: Math.max(gear, 0), kmh };
  }

  /* ------------------------------------------------------------------ main loop */
  traffic.reset(S);
  H.best.textContent = S.best.toLocaleString();
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (bridge.paused) {
      // full-screen map is open: freeze the simulation, keep rendering the (static) scene
      for (const k in keys) keys[k] = false;
      renderer.shadowMap.needsUpdate = false;
      composer.render();
      raf = requestAnimationFrame(frame);
      return;
    }
    bridge.player.x = S.x; bridge.player.z = S.z; bridge.player.yaw = S.yaw; bridge.player.speed = S.speed;
    S.sigT += dt;
    updateTime(dt);
    applyEnvironment();
    city.setSignals(signalState(S.sigT).ns, signalState(S.sigT).ew);
    updatePlayer(dt);
    updateTraffic(dt);
    updateWorld();
    updateCamera(dt);
    if (S.mode === 'play' && Math.floor(now / 2000) !== Math.floor((now - dt * 1000) / 2000)) saveBest();
    const info = updateHUD(dt);
    if (info)
      updateAudio(audio, {
        throttle: S.throttle, gear: info.gear, kmh: info.kmh, playing: S.mode === 'play',
        speed: S.speed, maxSpeed: MAX_SPEED, skid: S.skid,
      });
    renderer.shadowMap.needsUpdate = true;
    composer.render();
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  void DIRV;

  return () => {
    bridge.paused = false;
    bridge.playing = false;
    bridge.cars = [];
    cancelAnimationFrame(raf);
    cleanups.forEach((f) => f());
    audio?.ctx.close().catch(() => null);
    composer.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
