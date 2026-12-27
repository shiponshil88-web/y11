import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { GradeShader } from './grade';
import { setMatteEnv, updateMatte } from './matte';
import { updateSSS } from './sss';
import { DEFAULT_LAMPS, HeadlightRig, type LampMount } from './headlights';
import { createIBL } from './ibl';
import { treeView } from './trees';
import { clamp, lerp, mod, rand, wrapAngle } from './math';
import { P, RING_IN, RING_OUT, NODES, CEN, HALF, LANE_O, nodeX, nodeZ, DIRV, signalState, BEACH_X0, SHORE_X, PIER, MALL, inMall, DEALER, inDealer, GAS, VD, VILLAS, VILLA_PRICE, inGasStation, inVillaDistrict, type VillaDef } from './config';
import { drawMallPlot, drawBag } from './mallMapDraw';
import { drawDealerPlot, drawCarGlyph, drawCrystalGlyph } from './dealerMapDraw';
import { NATURE_MAP, BR, CONN_Z } from './route';
import { OFFROAD_MAP } from './offroad';
import { loose, inWild } from './offroad';
import { waterSurfaceY, onBridge } from './rivers';
import { Camps, MAX_CAMPS } from './camps';
import { drawNatureBase, drawBridgeGlyph, drawPineGlyph, drawMountainGlyph, drawCampGlyph, BRIDGE_COL, FOREST_COL, MOUNTAIN_COL } from './natureMapDraw';
import { drawVillaDistrict, drawGasPlot, drawPumpGlyph, drawHouseGlyph, drawVillaDot } from './villaMapDraw';
import { villaStore, villaTag } from './villaStore';
import { buildCity, type City } from './city';
import { sunTex } from './textures';
import { buildPlayer, headMat, tailMat, playerTailMat, underMats, contactShadowMat } from './cars';
import { Traffic, type AICar } from './traffic';
import { initAudio, sfx, updateAudio, setEngineVoice, type AudioRig } from './audio';
import { bridge } from './shared';
import { buildCockpit, COCKPIT_EYE, COCKPIT_TARGET, COCKPIT_FOV, type Cockpit } from './cockpit';
import { buildLuxCar } from './luxCars';
import { CARS, garage, topKmh, type CarId, type CarSpec } from './garage';
import type { DealerZone } from './dealership';
import { Walker } from './onfoot';
import { Pedestrians } from './pedestrians';
import { SkidMarks, TireSmoke, SKID_Y } from './effects';
import { musicPlayer } from './music';
import { DesertCamps, MAX_DESERT_CAMPS } from './desertCamps';
import { SandFx } from './sandFx';
import { sandAmt, inDesert, inRestStop, pavedDist, DESERT_MAP, DX0, CAMP } from './desertCore';
import { desertImage, drawDesertVector, drawDuneGlyph, drawHighwayGlyph, drawMajlisGlyph, DESERT_COL, CAMP_COL, DUNE_COL } from './desertMapDraw';
import { economy } from './economy';
import { build4x4, RENTALS, isRental, type RideId, type RentalSpec, type RentalId, type Rental4x4 } from './rental4x4';
import { RentalHub, RENTAL_BAY, nearRentalBooth } from './rentalHub';
import { Recovery, type RecoveryCtx } from './recovery';
import { AbuFanous } from './abuFanous';
import { inHub } from './desertCore';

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
  const DPR = Math.min(window.devicePixelRatio || 1, 1.75); // HUD canvases (minimap) stay sharp
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.82;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate = false; // refreshed once per frame
  host.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#6fb4ee');
  scene.fog = new THREE.FogExp2('#6a9fd0', 0.00034);

  const camera = new THREE.PerspectiveCamera(62, innerWidth / innerHeight, 0.4, 750);
  scene.add(camera);

  const composer = new EffectComposer(renderer);
  composer.renderTarget1.samples = 2;
  composer.renderTarget2.samples = 2;
  composer.addPass(new RenderPass(scene, camera));
  // selective emissive bloom: only HDR energy above the 0.98 luminance threshold glows (sun glints, headlights, city lights)
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.22, 0.5, 0.98);
  composer.addPass(bloom);
  // cinematic grade (warm highlights / cool shadows / contrast) in linear HDR, then ACES tone-mapping in the OutputPass
  const grade = new ShaderPass(GradeShader);
  composer.addPass(grade);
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

  /* ------------------------------------------------------------------ sky dome: FBM clouds, solar disc + Mie halo, starfield, phased moon */
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color() }, hor: { value: new THREE.Color() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunCol: { value: new THREE.Color() }, sunGlow: { value: 0 },
      moonDir: { value: new THREE.Vector3(0, 1, 0) }, moonPhase: { value: 0.2 }, star: { value: 0 }, uTime: { value: 0 },
    },
    vertexShader: `varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `
      uniform vec3 top; uniform vec3 hor; uniform vec3 sunDir; uniform vec3 sunCol; uniform float sunGlow;
      uniform vec3 moonDir; uniform float moonPhase; uniform float star; uniform float uTime;
      varying vec3 vDir;
      float hash21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float hash31(vec3 p){ p = fract(p * vec3(443.897, 441.423, 437.195)); p += dot(p, p.yzx + 19.19); return fract((p.x + p.y) * p.z); }
      vec3 hash33(vec3 p){ return vec3(hash31(p), hash31(p + 17.3), hash31(p + 41.7)); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }
      const mat2 ROT = mat2(0.80, 0.60, -0.60, 0.80);
      float fbm4(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * vnoise(p); p = ROT * p * 2.03 + 3.7; a *= 0.5; } return s; }
      float fbm3(vec2 p){ float a = 0.5, s = 0.0; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = ROT * p * 2.07 + 1.3; a *= 0.5; } return s; }
      float hg(float c, float g){ float g2 = g * g; return (1.0 - g2) / (12.566 * pow(1.0 + g2 - 2.0 * g * c, 1.5)); }

      // twinkling stars: one jittered point per 3D cell, two density layers
      float starLayer(vec3 d, float scale, float size, float seed){
        vec3 p = d * scale, id = floor(p), f = fract(p);
        vec3 h = hash33(id + seed);
        if (h.x < 0.72) return 0.0;
        vec3 c = 0.2 + 0.6 * hash33(id + seed + 9.1);
        float r = length(f - c);
        float tw = 0.65 + 0.35 * sin(uTime * (1.5 + h.y * 4.5) + h.z * 60.0);
        float core = 1.0 - smoothstep(size * 0.15, size, r);
        return core * tw * (0.35 + 0.65 * h.y);
      }

      void main(){
        vec3 d = normalize(vDir);
        float e = sunDir.y;
        float h = clamp(d.y, 0.0, 1.0);
        vec3 c = mix(hor, top, pow(h, 0.55));
        c = mix(c, hor, exp(-h * 16.0) * 0.55);

        float wN = 1.0 - smoothstep(-0.30, -0.02, e);   // night
        float wD = smoothstep(0.08, 0.38, e);            // day
        float wS = max(0.0, 1.0 - wN - wD);              // golden hour / dusk
        float s = max(dot(d, normalize(sunDir)), 0.0);
        float sunUp = smoothstep(-0.10, 0.06, e);

        // atmospheric scattering: Rayleigh-ish horizon reddening + Mie forward-scatter halo around the sun
        c += sunCol * (pow(s, 5.0) * 0.30 + pow(s, 40.0) * 0.55) * sunGlow;
        float mie = hg(s, 0.78) * 0.16;
        c += sunCol * mie * (0.35 + sunGlow * 0.9) * sunUp;
        c = mix(c, vec3(1.0, 0.42, 0.22) * (0.55 + 0.45 * pow(s, 3.0)), pow(s, 4.0) * wS * 0.35 * (1.0 - h));

        // ---------- clouds (two drifting FBM layers, self-shaded toward the light source)
        float above = smoothstep(0.012, 0.20, d.y);
        float cloudAlpha = 0.0;
        if (above > 0.0) {
          vec2 uv = d.xz / (d.y * 0.85 + 0.17);
          vec2 wind = vec2(uTime * 0.0125, uTime * 0.0048);
          vec2 p1 = uv * 0.52 + wind;
          float n1 = fbm4(p1);
          float dens1 = smoothstep(0.47, 0.78, n1);
          vec2 ld = mix(normalize(sunDir.xz + 1e-4), normalize(moonDir.xz + 1e-4), wN);
          float nS = fbm3(p1 + ld * 0.09);
          float lit = clamp(0.58 + (n1 - nS) * 3.4, 0.0, 1.0);
          vec2 p2 = vec2(uv.x * 0.22 + uv.y * 0.07, uv.y * 1.15) * 0.9 + wind * 1.9 + vec2(11.3, 4.1);
          float n2 = fbm3(p2);
          float dens2 = smoothstep(0.50, 0.86, n2) * 0.42;
          float dens = clamp(dens1 + dens2 * (1.0 - dens1), 0.0, 1.0) * above;

          vec3 litD = vec3(0.90, 0.92, 0.95), shD = vec3(0.50, 0.62, 0.80);
          vec3 litS = vec3(1.75, 0.95, 0.38), shS = vec3(0.62, 0.13, 0.26);
          vec3 litN = vec3(0.26, 0.30, 0.50), shN = vec3(0.045, 0.055, 0.14);
          vec3 lc = litD * wD + litS * wS + litN * wN, sc = shD * wD + shS * wS + shN * wN;
          float rim = pow(s, 6.0) * (wS * 1.5 + wD * 0.5);          // sun-side glow in the cloud body
          vec3 cloudCol = mix(sc, lc, lit) * (1.0 + rim);
          float edge = dens * (1.0 - dens) * 4.0;
          cloudCol += (litS * wS * 0.6 + litD * wD * 0.35 + litN * wN * 0.8) * edge * 0.25 * pow(s, 2.0 + 6.0 * wN); // silver / gold lining
          float moonGlowC = pow(max(dot(d, normalize(moonDir)), 0.0), 18.0) * wN;
          cloudCol += vec3(0.45, 0.5, 0.7) * moonGlowC * 0.8;
          cloudCol = mix(cloudCol, hor * 1.1 + cloudCol * 0.2, (1.0 - above) * 0.7);
          c = mix(c, cloudCol, dens * 0.92);
          cloudAlpha = dens;
        }
        float clear = 1.0 - cloudAlpha;

        // ---------- solar disc (HDR core -> picked up by the bloom pass)
        float disc = smoothstep(0.99985, 0.99994, s);
        float ext = smoothstep(-0.03, 0.10, d.y);
        vec3 discCol = mix(vec3(1.0, 0.55, 0.22), vec3(1.0, 0.96, 0.86), smoothstep(0.0, 0.4, e));
        c += discCol * disc * 6.5 * sunUp * ext * clear * clear;

        // ---------- night: milky-way haze, twinkling stars, glowing moon
        if (star > 0.01) {
          float sv = star * smoothstep(0.0, 0.22, d.y) * clear;
          vec3 bandN = normalize(vec3(0.35, 0.62, -0.7));
          float band = exp(-pow(dot(d, bandN) / 0.20, 2.0));
          float bn = fbm3(d.xz * 5.0 + d.y * 3.0);
          c += vec3(0.10, 0.11, 0.20) * band * bn * 0.9 * sv;
          float st = starLayer(d, 46.0, 0.12, 0.0) + starLayer(d, 105.0, 0.16, 5.0) * 0.8 + starLayer(d, 210.0, 0.20, 11.0) * 0.55;
          vec3 stCol = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.88, 0.7), hash31(floor(d * 46.0)));
          c += stCol * st * 2.2 * sv * (1.0 - band * 0.0);

          // moon disc: lit by the sun at the current phase (0 new .. 0.5 full), maria noise, soft halo
          vec3 md = normalize(moonDir);
          float cm = dot(d, md);
          float ang = acos(clamp(cm, -1.0, 1.0));
          float R = 0.040;
          vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), md)), mu = cross(md, mr);
          float halo = exp(-ang * 14.0) * 0.30 + exp(-ang * 4.0) * 0.07;
          c += vec3(0.55, 0.64, 0.95) * halo * star * clear;
          if (cm > 0.0 && ang < R * 1.3) {
            vec2 q = vec2(dot(d, mr), dot(d, mu)) / (R * cm);
            float r2 = dot(q, q);
            if (r2 < 1.0) {
              vec3 n = vec3(q, sqrt(1.0 - r2));
              float pa = moonPhase * 6.2831853;
              vec3 L = vec3(sin(pa), 0.0, -cos(pa));
              float lam = smoothstep(-0.03, 0.12, dot(n, L));
              float maria = fbm3(q * 3.2 + 4.0);
              float tex = 0.62 + 0.38 * smoothstep(0.35, 0.65, maria);
              float limb = 0.85 + 0.15 * n.z;
              vec3 mcol = vec3(1.0, 0.97, 0.88) * tex * limb * (lam * 2.1 + 0.035);
              float edgeA = 1.0 - smoothstep(0.965, 1.0, sqrt(r2));
              c = mix(c, mcol, edgeA * clear * star);
            }
          }
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(700, 48, 28), skyMat);
  sky.renderOrder = -3;
  sky.frustumCulled = false;
  scene.add(sky);

  const sunSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: sunTex(), color: 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, opacity: 1 }));
  sunSprite.renderOrder = -1;
  sunSprite.frustumCulled = false;
  scene.add(sunSprite);

  /* ------------------------------------------------------------------ city */
  // image-based lighting from the live sky: assigned to the scene and shared by every explicit envMap
  const ibl = createIBL(renderer, {
    top: new THREE.Color('#1565d8'), hor: new THREE.Color('#6fb4ee'), sun: new THREE.Color('#fff3dc'),
    sunDir: new THREE.Vector3(0.2, 0.9, 0.4), sunGlow: 0.3, star: 0, neon: 0.22,
  });
  scene.environment = ibl.texture;
  setMatteEnv(ibl.texture); // must precede buildCity: road materials pick it up
  const city: City = buildCity(scene, ibl.texture);

  /* ------------------------------------------------------------------ player + traffic */
  const player = buildPlayer();
  scene.add(player);
  const traffic = new Traffic(scene, 26);
  const headlights = new HeadlightRig(scene); // SpotLights belong to the player's car only
  player.rotation.order = 'YXZ'; // yaw first, then pitch (kerb ramps), then roll
  // left-hand-drive cockpit (shown only with the cockpit camera) + the controllable character
  const stockCockpit = buildCockpit(CARS.stock.cockpit);
  player.add(stockCockpit.group);
  // garage: the stock sedan + the three APEX MOTORS cars share the one physics body; only model / cockpit / spec change
  interface Ride { id: RideId; model: THREE.Object3D; roof: THREE.Object3D | null; cockpit: Cockpit; rental?: Rental4x4 }
  const rides = new Map<RideId, Ride>();
  rides.set('stock', { id: 'stock', model: player.getObjectByName('playerCar')!, roof: player.getObjectByName('roof') ?? null, cockpit: stockCockpit });
  let ride = rides.get('stock')!;
  let spec: CarSpec | RentalSpec = CARS.stock;
  const getRide = (id: RideId): Ride => {
    let r = rides.get(id);
    if (!r && isRental(id)) {
      const rental = build4x4(id);
      rental.group.visible = false;
      player.add(rental.group);
      const ck = buildCockpit(RENTALS[id].cockpit);
      player.add(ck.group);
      r = { id, model: rental.group, roof: rental.roof, cockpit: ck, rental };
      rides.set(id, r);
    }
    if (!r) {
      const lux = buildLuxCar(id as 'suv' | 'roadster' | 'supercar', { head: headMat, tail: playerTailMat, shadow: contactShadowMat });
      lux.group.visible = false;
      player.add(lux.group);
      const ck = buildCockpit(CARS[id as CarId].cockpit);
      player.add(ck.group);
      r = { id, model: lux.group, roof: lux.roof, cockpit: ck };
      rides.set(id, r);
    }
    return r;
  };
  let audio: AudioRig | null = null;
  function setRide(id: RideId) {
    const r = getRide(id);
    for (const o of rides.values()) { o.model.visible = o === r; if (o !== r) o.cockpit.group.visible = false; }
    ride = r; spec = isRental(id) ? RENTALS[id] : CARS[id];
    setEngineVoice(audio, spec.engine);
  }
  setRide(garage.equipped);
  const walker = new Walker(scene);
  const cave = city.cave; // Bonnie's Puh
  cave.attach(walker.human, camera);
  // drift effects: 300-quad ring buffer of skid marks + pooled tyre smoke
  const skids = new SkidMarks(scene, 640);
  const smoke = new TireSmoke(scene, 480);
  const dust = new TireSmoke(scene, 320, true); // soft brown dust behind the tyres on dirt trails / forest floor
  const spray = new TireSmoke(scene, 260, false, true); // white water spray kicked up when the wheels plough through a river crossing
  const camps = new Camps(scene, city.groundH); // player campsites (G): tent + fire ring + BBQ, max 3
  const desert = city.desert; // GULF DESERT HIGHWAY + SAND DUNES (streamed terrain, lamps, signs, rest stop)
  const dcamps = new DesertCamps(scene, city.groundH); // desert camps (G): Majlis tent + bonfire + BBQ, max 3, + the pre-built main camp oasis
  const sandPlume = new SandFx(scene, 900); // billowy golden-orange sand plumes / rooster-tails off all four wheels
  const sandGrain = new SandFx(scene, 520, true); // flying sand grains
  setTimeout(() => { try { desertImage(); } catch { /* map image is built lazily anyway */ } }, 3000); // pre-warm the dune relief for the minimap / full map
  // DUNES 4X4 RENTALS yard, soft-sand recovery + tow truck, Abu Fanous
  const rentalHub = new RentalHub(scene, city.obstacles);
  const recovery = new Recovery(scene);
  const abu = new AbuFanous(scene);
  let rentalId: RentalId | null = null, rentalZone = false;
  bridge.map = { ...city.minimap, ringIn: RING_IN, pitch: P, nodes: NODES, cave: cave.map };
  bridge.cars = traffic.cars;
  bridge.camps = camps.list;
  bridge.desertCamps = dcamps.list;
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
    day: { top: C('#1565d8'), hor: C('#6fb4ee'), fog: C('#6a9fd0'), sun: C('#fff3dc'), hemiSky: C('#cfe8ff'), hemiGnd: C('#6b7280'),
      sunI: 3.4, hemiI: 1.7, elev: 1.0, neon: 0.22, win: 0.05, lamp: 0, head: 0.2, glow: 0.05, star: 0, sunGlow: 0.3, fogFar: 540, lane: 0.9, tail: 0.8 },
    sunset: { top: C('#311042'), hor: C('#f97316'), fog: C('#8a3b4e'), sun: C('#ffb347'), hemiSky: C('#fb923c'), hemiGnd: C('#311042'),
      sunI: 2.5, hemiI: 1.1, elev: 0.1, neon: 1.7, win: 0.9, lamp: 0.85, head: 1.7, glow: 0.55, star: 0.15, sunGlow: 1.5, fogFar: 440, lane: 0.7, tail: 1.8 },
    night: { top: C('#040814'), hor: C('#070d22'), fog: C('#040814'), sun: C('#7f9cff'), hemiSky: C('#22346b'), hemiGnd: C('#05070f'),
      sunI: 0.55, hemiI: 0.65, elev: -0.3, neon: 3.2, win: 1.4, lamp: 1, head: 3.5, glow: 1, star: 1, sunGlow: 0, fogFar: 380, lane: 0.55, tail: 3.5 },
  };
  const COLOR_KEYS = ['top', 'hor', 'fog', 'sun', 'hemiSky', 'hemiGnd'] as const;
  const NUM_KEYS = ['sunI', 'hemiI', 'elev', 'neon', 'win', 'lamp', 'head', 'glow', 'star', 'sunGlow', 'fogFar', 'lane', 'tail'] as const;
  // time.t = fraction of the 24 h clock (0 = 00:00). Sunrise 06:00, noon 12:00 (sun in the south), sunset 18:00 (due WEST), night ~20:00-05:00
  const HOUR = 1 / 24;
  const TL: [number, string][] = [
    [0, 'night'], [4.5 * HOUR, 'night'], [7 * HOUR, 'day'], [16 * HOUR, 'day'], [17.7 * HOUR, 'sunset'], [18.4 * HOUR, 'sunset'], [20.2 * HOUR, 'night'], [1, 'night'],
  ];
  const CYCLE_SECONDS = 3600; // 3,600 s of real time = one full 24 h in-game day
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
  const time = { t: 9 * HOUR }; // overwritten from the wall clock every frame (updateTime)
  let moonDay = 0; // in-game days elapsed: drives the moon phase (8-day cycle)
  const sunDir = new THREE.Vector3(), lightDir = new THREE.Vector3(), sunLight = new THREE.Vector3();
  // fixed moon over the ocean (west, ~22 deg up); it also acts as the night-time light direction
  const moonDir = new THREE.Vector3(-0.9, 0.38, 0.22).normalize();
  const fmtClock = (t: number) => {
    const m = Math.floor(mod(t, 1) * 1440 + 1e-6) % 1440;
    return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
  };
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
  musicPlayer.onNotice = toast;
  cleanups.push(() => { musicPlayer.onNotice = null; musicPlayer.detach(); });
  cave.onNotice = toast;
  cleanups.push(() => { cave.onNotice = null; cave.onMine = null; });

  /* ------------------------------------------------------------------ game state */
  const START_X = nodeX(CEN) + LANE_O[1], START_Z = nodeZ(CEN) + 100;
  const S = {
    mode: 'title' as 'title' | 'play',
    x: START_X, z: START_Z, yaw: 0, vx: 0, vz: -26, speed: 26, vf: 26, vl: 0, steer: 0, grip: 8,
    score: 0, dist: 0, invuln: 0, shake: 0, camMode: 0, camYaw: 0,
    muted: false, best: +(localStorage.getItem('neonShutoBest') || 0), driftPts: 0, fov: 62, skid: 0, bumpCd: 0, sigT: 0, throttle: 0, gy: 0, pitch: 0, roll: 0, dirt: 0,
    onFoot: false, parking: false, parkT: 0, steerN: 0, rpm: 0.14,
    fuel: 100, fuelWarn: 0, // fuel tank 0..100 % (drains while driving; EDENFALL FUEL refills it) + low-fuel warning level already shown
    hs: 0, vibT: 0, sand: 0, gx: 0, gz: 0, // sand: 0 on tarmac .. 1 on loose dune sand · (gx, gz) = ground gradient under the car
     // high-speed vibration level (0 below 120 km/h, ramps smoothly to 1 at ~250 km/h) + vibration clock
  };
  // per-frame vibration channels (-1..1): body heave / pitch / roll and camera x / y / roll / pitch / yaw
  const VB = { y: 0, p: 0, r: 0, cx: 0, cy: 0, cr: 0, cp: 0, cw: 0 };
  // NPC pedestrians: 48 of them walk the sidewalks / zebra crossings around whoever you are controlling
  const peds = new Pedestrians(scene, city, 48, { x: START_X, z: START_Z });
  bridge.peds = peds.list;
  // active entity (car while driving, character on foot): what the camera, minimaps, sun and traffic follow
  const act = { x: START_X, z: START_Z, yaw: 0 };
  const keys: Record<string, boolean> = {};
  // live refuelling at EDENFALL FUEL: 20 CC buys a full tank over a 10 s progress bar
  const refuel = { on: false, t: 0, from: 100 };

  function resetRun() {
    Object.assign(S, { x: START_X, z: START_Z, yaw: 0, vx: 0, vz: -18, speed: 18, vf: 18, vl: 0, steer: 0, grip: 8, score: 0, dist: 0, invuln: 0, driftPts: 0 });
    S.camYaw = 0;
    S.onFoot = false; S.parking = false; walker.despawn(); cave.reset();
    S.fuel = 100; S.fuelWarn = 0; refuel.on = false;
    traffic.reset(S);
    recovery.reset();
  }
  /* V: put the car back on the nearest right-hand lane, pointing along the avenue */
  function snapToRoad() {
    const ci = clamp(Math.round(S.x / P) + CEN, 0, NODES - 1), rj = clamp(Math.round(S.z / P) + CEN, 0, NODES - 1);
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
  const CAM_NAMES = ['CHASE', 'HOOD', 'COCKPIT', 'FAR']; // C: chase -> hood -> LHD cockpit -> far (cars only)
  /* ---- exit / enter car (F) */
  const doorWorld = () => {
    const sn = Math.sin(S.yaw), cs = Math.cos(S.yaw), lx = -1.35, lz = 0.05; // left driver's door, car-local x = -1.35
    return { x: S.x + lx * cs + lz * sn, z: S.z - lx * sn + lz * cs };
  };
  const doorDist = () => { const d = doorWorld(); return Math.hypot(walker.x - d.x, walker.z - d.z); };
  function exitCar() {
    const d = doorWorld();
    S.parking = false;
    S.onFoot = true;
    walker.spawn(d.x, d.z, S.yaw, city.groundH(d.x, d.z));
    toast('ON FOOT · WASD WALK · SHIFT SPRINT · SPACE JUMP · F ENTER CAR');
  }
  function enterCar() {
    walker.despawn();
    S.onFoot = false;
    S.camYaw = S.yaw;
    toast('BACK BEHIND THE WHEEL');
  }
  function pressF() {
    if (S.mode !== 'play') return;
    if (refuel.on) { toast('REFUELING… PLEASE WAIT'); return; }
    if (S.onFoot) {
      if (doorDist() < 3.0) enterCar();
      else toast('GET WITHIN 3 M OF THE DRIVER DOOR');
    } else if (S.parking) {
      S.parking = false;
      toast('PARKING CANCELLED');
    } else if (S.speed < 0.8) exitCar();
    else {
      S.parking = true; S.parkT = 0;
      toast('PARKING…');
    }
  }
  /* ---- G: pitch camp & light fire (Pine Forest · off-road trails · mountains) / pack a camp up again */
  const CAMP_NEAR = 8;
  function pressG() {
    if (refuel.on) return;
    if (!S.onFoot) { toast('STEP OUT OF THE CAR (F) IN THE PINE FOREST, ON A TRAIL, UP THE MOUNTAIN OR ANYWHERE IN THE DESERT DUNES · THEN PRESS [G] TO CAMP'); return; }
    if (inDesert(walker.x, walker.z)) { // GULF DESERT CAMP: Majlis tent + bonfire + carpets + BBQ
      const nd = dcamps.nearest(walker.x, walker.z, CAMP_NEAR);
      if (nd >= 0) { dcamps.remove(nd); sfx(audio, 'clink'); toast(`DESERT CAMP PACKED UP · ${dcamps.list.length} / ${MAX_DESERT_CAMPS} DESERT CAMPS`); return; }
      if (dcamps.nearMain(walker.x, walker.z, 58)) { toast('AL BADAYER DESERT CAMP · THE BONFIRE IS ALWAYS LIT · PITCH YOUR OWN CAMP ANYWHERE ELSE ON THE DUNES'); return; }
      if (pavedDist(walker.x, walker.z) < 2.5) { toast('PITCH YOUR CAMP ON THE SAND · NOT ON THE TARMAC'); return; }
      if (dcamps.list.length >= MAX_DESERT_CAMPS) { toast(`${MAX_DESERT_CAMPS} / ${MAX_DESERT_CAMPS} DESERT CAMPS · WALK TO A CAMP AND PRESS [G] TO PACK IT UP`); return; }
      const yw = walker.fpv ? walker.camYaw : walker.yaw;
      dcamps.spawn(walker.x - Math.sin(yw) * 3.0, walker.z - Math.cos(yw) * 3.0, yw);
      sfx(audio, 'coin');
      toast(`GULF DESERT CAMP PITCHED · MAJLIS TENT · BONFIRE LIT · ${dcamps.list.length} / ${MAX_DESERT_CAMPS} CAMPS`);
      return;
    }
    const near = camps.nearest(walker.x, walker.z, CAMP_NEAR);
    if (near >= 0) {
      camps.remove(near); sfx(audio, 'clink');
      toast(`CAMP PACKED UP · ${camps.list.length} / ${MAX_CAMPS} CAMPS ACTIVE`);
      return;
    }
    if (!inWild(walker.x, walker.z)) { toast('CAMPING IS ALLOWED IN THE PINE FOREST, ON THE OFF-ROAD TRAILS AND IN THE MOUNTAINS · CROSS THE SUSPENSION BRIDGE'); return; }
    if (camps.list.length >= MAX_CAMPS) { toast(`${MAX_CAMPS} / ${MAX_CAMPS} CAMPS ACTIVE · WALK TO A CAMP AND PRESS [G] TO PACK IT UP`); return; }
    const yaw = walker.fpv ? walker.camYaw : walker.yaw;
    camps.spawn(walker.x - Math.sin(yaw) * 3.2, walker.z - Math.cos(yaw) * 3.2, yaw);
    sfx(audio, 'coin');
    toast(`CAMP PITCHED · FIRE LIT · ${camps.list.length} / ${MAX_CAMPS} CAMPS`);
  }
  const startEl = $('start');
  $('startPrompt').textContent = 'PRESS ANY KEY TO START';
  $('startPrompt').classList.add('blink');
  function startGameMode() {
    if (S.mode !== 'title') return;
    S.mode = 'play';
    bridge.playing = true;
    resetRun();
    audio = initAudio(S.muted);
    setEngineVoice(audio, spec.engine);
    musicPlayer.connect(audio);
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
    if (S.mode === 'play' && recovery.key(e.code, recoveryCtx())) return;
    switch (e.code) {
      case 'KeyC':
        if (S.mode === 'play' && S.onFoot) { walker.toggleView(); toast(walker.fpv ? 'FIRST PERSON' : 'THIRD PERSON'); }
        else S.camMode = (S.camMode + 1) % 4;
        break;
      case 'KeyF': pressF(); break;
      case 'KeyG': if (S.mode === 'play') pressG(); break; // pitch camp & light fire / pack up camp (forest, trails, mountains)
      case 'KeyU': musicPlayer.openPicker(); break; // import songs from the PC
      case 'KeyP': musicPlayer.toggle(); break; // play / pause
      case 'KeyN': // next track; with no music loaded (or Shift+N) it is the mute switch
        if (e.shiftKey || !musicPlayer.hasTracks) setMuted(!S.muted); else musicPlayer.next();
        break;
      case 'KeyV': if (S.mode === 'play' && !S.onFoot) snapToRoad(); break;
      case 'KeyX': // equip / stow the pickaxe (Bonnie's Puh)
        if (S.mode === 'play') toast(S.onFoot ? cave.toggleEquip() : "GET OUT OF THE CAR (F) AND WALK INTO BONNIE'S PUH ON THE WEST BEACH");
        break;
      case 'KeyR': swingPick(); break;
      case 'KeyE': if (S.mode === 'play') pressE(); break; // Apex Motors desk / villa purchase / refuel at EDENFALL FUEL
    }
    startGameMode();
  });
  on('keyup', (e) => { keys[e.code] = false; });
  on('blur', () => { for (const k in keys) keys[k] = false; });
  // mouse drag orbits the over-the-shoulder camera / looks around in first person
  let dragId = -1, dragX = 0, dragY = 0;
  const cvs = renderer.domElement;
  const onDown = (e: PointerEvent) => { if (S.mode !== 'play' || !S.onFoot || bridge.paused) return; dragId = e.pointerId; dragX = e.clientX; dragY = e.clientY; downT = performance.now(); downX = e.clientX; downY = e.clientY; dragMoved = 0; cvs.setPointerCapture(e.pointerId); cvs.style.cursor = 'grabbing'; };
  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== dragId || !S.onFoot) return;
    dragMoved = Math.max(dragMoved, Math.hypot(e.clientX - downX, e.clientY - downY));
    walker.look(-(e.clientX - dragX) * 0.0052, (e.clientY - dragY) * 0.0042);
    dragX = e.clientX; dragY = e.clientY;
  };
  let downT = 0, downX = 0, downY = 0, dragMoved = 0;
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === dragId) {
      dragId = -1; cvs.style.cursor = S.onFoot ? 'grab' : 'default';
      // a quick click (not a camera drag) swings the pickaxe
      if (performance.now() - downT < 350 && dragMoved < 7 && cave.state.equipped) swingPick();
    }
  };
  cvs.addEventListener('pointerdown', onDown);
  cvs.addEventListener('pointermove', onMove);
  cvs.addEventListener('pointerup', onUp);
  cvs.addEventListener('pointercancel', onUp);
  cleanups.push(() => {
    cvs.removeEventListener('pointerdown', onDown); cvs.removeEventListener('pointermove', onMove);
    cvs.removeEventListener('pointerup', onUp); cvs.removeEventListener('pointercancel', onUp);
  });
  const onStartPointer = () => startGameMode();
  startEl.addEventListener('pointerdown', onStartPointer);
  cleanups.push(() => startEl.removeEventListener('pointerdown', onStartPointer));
  on('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
    composer.setSize(innerWidth, innerHeight);
    bloom.setSize(innerWidth, innerHeight);
  });

  /* ------------------------------------------------------------------ per-frame: time / environment */
  function updateTime(dt: number) {
    // REAL-TIME WALL-CLOCK SYNC: derived from Date.now() every frame (never from the frame delta), so it keeps advancing while the tab is hidden.
    // 1 IRL hour = one full 24 h in-game day; every IRL hour starts at a different time of day via the hourly offset (hours * 3.5) % 24.
    void dt;
    const now = new Date();
    const intoHour = (now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000) / CYCLE_SECONDS;
    const offsetH = (now.getHours() * 3.5) % 24;
    time.t = mod(intoHour + offsetH * HOUR, 1);
    moonDay = Math.floor(Date.now() / (CYCLE_SECONDS * 1000));
  }
  updateTime(0); // start on the wall-clock time immediately
  const HAZE = new THREE.Color(1.0, 0.8, 0.58), hazeTmp = new THREE.Color();
  let campClock = performance.now();
  function applyEnvironment() {
    sampleEnv(mod(time.t, 1));
    // desert haze: the further east into the dunes, the warmer / dustier the horizon
    const dzf = clamp((camera.position.x - 560) / 360, 0, 1);
    if (dzf > 0) {
      hazeTmp.copy(ENV.fog).multiply(HAZE); ENV.fog.lerp(hazeTmp, 0.75 * dzf);
      hazeTmp.copy(ENV.hor).multiply(HAZE); ENV.hor.lerp(hazeTmp, 0.55 * dzf);
      ENV.fogFar *= 1 - 0.14 * dzf;
    }
    (scene.background as THREE.Color).copy(ENV.hor);
    scene.fog!.color.copy(ENV.fog);
    // light exponential haze, never denser than 0.0010 outdoors
    (scene.fog as THREE.FogExp2).density = Math.min(0.001, 0.44 / ENV.fogFar) * 0.4;

    hemi.color.copy(ENV.hemiSky); hemi.groundColor.copy(ENV.hemiGnd); hemi.intensity = ENV.hemiI * 0.72; // the rest of the ambient now comes from the sky IBL
    sun.color.copy(ENV.sun); sun.intensity = ENV.sunI;

    // physical sun arc: rises in the EAST (+x) at 06:00, crosses the south (+z) at noon, sets in the WEST (-x, over the ocean) at 18:00
    const hr = mod(time.t, 1) * 24;
    const th = (Math.PI * (hr - 6)) / 12;
    ENV.elev = 1.05 * Math.sin((2 * Math.PI * (hr - 6)) / 24);
    const ce = Math.cos(ENV.elev), se = Math.sin(ENV.elev);
    sunDir.set(Math.cos(th) * ce, se, Math.sin(th) * ce);
    const le = Math.max(ENV.elev, 0.3), lc = Math.cos(le);
    sunLight.set(Math.cos(th) * lc, Math.sin(le), Math.sin(th) * lc);
    const moonW = 1 - clamp((ENV.elev + 0.12) / 0.2, 0, 1); // after dusk the directional light becomes moonlight
    lightDir.copy(sunLight).lerp(moonDir, moonW).normalize();

    skyMat.uniforms.top.value.copy(ENV.top); skyMat.uniforms.hor.value.copy(ENV.hor);
    skyMat.uniforms.sunDir.value.copy(sunDir); skyMat.uniforms.sunCol.value.copy(ENV.sun); skyMat.uniforms.sunGlow.value = ENV.sunGlow;
    skyMat.uniforms.star.value = ENV.star; skyMat.uniforms.uTime.value = performance.now() / 1000; skyMat.uniforms.moonDir.value.copy(moonDir);
    skyMat.uniforms.moonPhase.value = (((moonDay + time.t) / 8 + 0.03) % 1 + 1) % 1;

    const vis = clamp((ENV.elev + 0.06) / 0.14, 0, 1);
    sunSprite.material.opacity = vis * 0.55;
    sunSprite.material.color.copy(ENV.sun);
    const ss = 180 + ENV.sunGlow * 130;
    sunSprite.scale.set(ss, ss, 1);

    // windows, neon, lamps
    const dayF = clamp((ENV.elev + 0.1) / 0.5, 0, 1);
    // 35 % less direct + hemisphere light in daytime, easing back to full strength after dark
    const dayDim = 1 - 0.35 * dayF;
    sun.intensity *= dayDim;
    hemi.intensity *= dayDim;
    for (const m of city.facadeMats) { m.emissiveIntensity = ENV.win; m.envMapIntensity = 1.0 + 0.5 * (1 - dayF); }
    // golden-hour factor: peaks while the sun sits low in the west
    const sunset = clamp(1 - Math.abs(ENV.elev - 0.07) / 0.3, 0, 1) * (hr > 12 ? 1 : 0.4);
    grade.uniforms.golden.value = sunset;
    scene.environmentIntensity = 0.6 + 0.3 * (1 - dayF);
    ibl.update({ top: ENV.top, hor: ENV.hor, sun: ENV.sun, sunDir, sunGlow: ENV.sunGlow, star: ENV.star, neon: ENV.neon }, performance.now() / 1000);
    updateMatte(dayF);
    updateSSS(sunDir, ENV.sun, ENV.elev);
    city.volumetrics.update(performance.now() / 1000, ENV.lamp, ENV.neon, sunset, sunDir, (scene.fog as THREE.FogExp2).density);
    const nowMs = performance.now();
    city.signMats.forEach((m, i) => {
      m.emissiveIntensity = ENV.neon * (ENV.neon > 1 ? 0.9 + 0.1 * Math.sin(nowMs * 0.004 * (1 + i * 0.37) + i * 2) : 1);
    });
    city.neonMats.forEach((m) => (m.emissiveIntensity = ENV.neon * 1.1 + 0.15));
    city.updateLed(nowMs / 1000, ENV.neon);
    city.beach.update(nowMs / 1000, {
      top: ENV.top, hor: ENV.hor, sunDir, sunCol: ENV.sun, sunGlow: ENV.sunGlow, sunVis: clamp((ENV.elev + 0.02) / 0.1, 0, 1),
      moonDir, moonI: clamp(ENV.star, 0, 1), light: dayF * dayF * (3 - 2 * dayF), lamp: ENV.lamp,
    });
    city.mall.update({ t: nowMs / 1000, dayF, lamp: ENV.lamp, neon: ENV.neon, hor: ENV.hor });
    city.dealer.update({ t: nowMs / 1000, dayF, lamp: ENV.lamp, neon: ENV.neon, px: act.x, pz: act.z });
    city.villas.update({ t: nowMs / 1000, dayF, lamp: ENV.lamp, win: ENV.win, lane: ENV.lane, px: act.x, pz: act.z });
    city.gas.update({ t: nowMs / 1000, dayF, lamp: ENV.lamp, neon: ENV.neon });
    treeView.x = camera.position.x; treeView.z = camera.position.z;
    city.nature.update(ENV.lamp, nowMs / 1000, {
      top: ENV.top, hor: ENV.hor, sunDir, sunCol: ENV.sun, sunGlow: ENV.sunGlow, sunVis: clamp((ENV.elev + 0.02) / 0.1, 0, 1), light: dayF * dayF * (3 - 2 * dayF),
    });
    camps.update(Math.min(0.1, Math.max(0, (nowMs - campClock) / 1000)), nowMs / 1000, ENV.lamp);
    {
      const dtc = Math.min(0.1, Math.max(0, (nowMs - campClock) / 1000));
      desert.update({ lamp: ENV.lamp, t: nowMs / 1000, cx: camera.position.x, cz: camera.position.z, dt: dtc });
      dcamps.update(dtc, nowMs / 1000, ENV.lamp, act.x, act.z);
    }
    campClock = nowMs;
    cave.setEnv(ENV.lamp, ENV.neon);
    city.lampMat.emissiveIntensity = ENV.lamp * 4 + 0.1;
    city.poolMat.opacity = ENV.lamp * 0.5;
    city.beaconMat.emissiveIntensity = (0.35 + ENV.neon * 0.6) * (0.55 + 0.45 * Math.sin(nowMs * 0.004));
    city.padLightMat.emissiveIntensity = 0.3 + ENV.lamp * 2.2;
    city.padMat.emissiveIntensity = 0.12 + ENV.win * 0.18;
    headMat.emissiveIntensity = ENV.head;
    tailMat.emissiveIntensity = ENV.tail;
    const braking = ((keys.KeyS || keys.ArrowDown) && !S.onFoot && S.vf > 0.8) || (S.parking && S.vf > 0.3);
    playerTailMat.emissiveIntensity = ENV.tail + ((braking || (keys.Space && !S.onFoot)) && S.mode === 'play' ? 2.5 : 0);
    underMats.forEach((m) => (m.opacity = 0.06 + ENV.glow * 0.85));
  }

  /* underground: the sun is gone, the character is lit by the pink glow and the distance fades into dark rock */
  const caveFog = new THREE.Color('#1c0a1e'), caveHemi = new THREE.Color('#ff86cc'), caveGnd = new THREE.Color('#3b1b2c');
  function applyCaveLight() {
    const u = cave.state.light;
    if (u < 0.003) return;
    hemi.intensity = lerp(hemi.intensity, 1.35, u);
    hemi.color.lerp(caveHemi, u * 0.8); hemi.groundColor.lerp(caveGnd, u * 0.8);
    sun.intensity *= 1 - 0.92 * u;
    (scene.background as THREE.Color).lerp(caveFog, u);
    const f = scene.fog as THREE.FogExp2;
    f.color.lerp(caveFog, u);
    f.density = lerp(f.density, 0.028, u); // underground only: close rock-dark haze
    scene.environmentIntensity *= 1 - 0.9 * u;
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
    const ctl = !S.onFoot && !S.parking && !refuel.on; // while parking / parked / refuelling the driver's inputs are ignored
    const engineOn = S.fuel > 0; // an empty tank: no throttle, no reverse (brakes still work)
    const up = ctl && engineOn && (keys.KeyW || keys.ArrowUp), down = ctl && (keys.KeyS || keys.ArrowDown);
    const left = ctl && (keys.KeyA || keys.ArrowLeft), right = ctl && (keys.KeyD || keys.ArrowRight);
    const hb = ctl && !!keys.Space && play;
    let sy = Math.sin(S.yaw), cy = Math.cos(S.yaw);
    let fx = -sy, fz = -cy, rx2 = cy, rz2 = -sy;
    let vf = S.vx * fx + S.vz * fz, vl = S.vx * rx2 + S.vz * rz2;
    let throttle = 0;
    if (play) {
      if (up && !down) {
        if (vf < -0.6) vf += 42 * dt;
        else { throttle = 1; vf += (spec.accel * (1 - Math.max(vf, 0) / (spec.maxSpeed * 1.04)) + 3) * dt; }
      } else if (down && !up) {
        if (vf > 0.6) vf = Math.max(0, vf - spec.brake * dt); // S while rolling = brake
        else if (engineOn) { throttle = 0.4; vf -= 11 * dt; } // S when stopped = reverse
      } else {
        const drag = (3 + Math.abs(vf) * 0.02) * dt;
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), drag);
      }
      if (hb) vf -= Math.sign(vf) * Math.min(Math.abs(vf), 7 * dt);
      if (!ctl) { // smooth auto-park: gentle at first, firmer the faster we go; once out of the car it stays put
        const dec = S.onFoot ? 40 : clamp(7 + Math.abs(vf) * 0.4, 7, 26);
        vf -= Math.sign(vf) * Math.min(Math.abs(vf), dec * dt);
      }
      vf = clamp(vf, -spec.revMax, spec.maxSpeed);
    }
    if (play && S.dirt) vf -= Math.sign(vf) * Math.min(Math.abs(vf), (1.6 + Math.abs(vf) * 0.035) * dt); // loose dirt: extra rolling resistance
    if (play && !S.onFoot && S.x < -1300) { // wading through a river: the water drags at the wheels (not on the timber bridges)
      const wy = waterSurfaceY(S.x, S.z);
      if (!Number.isNaN(wy) && wy - city.groundH(S.x, S.z) > 0.12) vf -= Math.sign(vf) * Math.min(Math.abs(vf), (2.6 + Math.abs(vf) * 0.09) * dt);
    }
    if (play && S.sand > 0.01) { // loose Gulf sand: rolling resistance + quadratic drag (caps the top speed on the dunes)
      const tyreK = isRental(spec.id) ? 0.45 : 1; // aired-down balloon tyres float on the sand
      vf -= Math.sign(vf) * Math.min(Math.abs(vf), (1.1 + Math.abs(vf) * 0.02 + 0.0013 * vf * vf) * S.sand * tyreK * dt);
    }
    S.throttle = throttle;
    // recompose along old axes
    S.vx = fx * vf + rx2 * vl;
    S.vz = fz * vf + rz2 * vl;
    if (play && S.sand > 0.01) { // DUNE BASHING: gravity pulls the car down the slope (climb the windward ramps with speed, slide down the slip-faces)
      const gm = Math.hypot(S.gx, S.gz);
      if (gm > 0.12) { const k = ((gm - 0.12) / gm) * 6.1 * S.sand * dt; S.vx -= S.gx * k; S.vz -= S.gz * k; }
    }

    // speed-sensitive steering (bicycle model with a lateral-grip limit)
    const steerIn = play ? (right ? 1 : 0) - (left ? 1 : 0) : 0;
    const sf = clamp(Math.abs(vf) / spec.maxSpeed, 0, 1);
    const dmax = lerp(spec.steerLo, spec.steerHi, Math.pow(sf, 0.45));
    S.steer += (steerIn * dmax - S.steer) * (1 - Math.exp(-dt * (steerIn ? 8 : 12)));
    S.steerN = dmax > 1e-4 ? S.steer / dmax : 0; // -1..1: how far the wheel is turned (drives the cockpit steering wheel)
    let omega = (vf * Math.tan(S.steer)) / spec.wheelBase;
    const wMax = Math.min(2.4, (hb ? spec.yawRate * 1.62 : spec.yawRate) / Math.max(Math.abs(vf), 1));
    omega = clamp(omega, -wMax, wMax);
    if (hb && Math.abs(vf) > 5) omega *= 1.5;
    if (S.sand > 0.05 && Math.abs(vf) > 6) omega *= 1 + 0.25 * S.sand; // the tail steps out easily on loose sand
    S.yaw -= omega * dt;
    S.yaw = wrapAngle(S.yaw);

    // re-project on the new heading, then apply tyre grip to the sideways part
    sy = Math.sin(S.yaw); cy = Math.cos(S.yaw);
    fx = -sy; fz = -cy; rx2 = cy; rz2 = -sy;
    vf = S.vx * fx + S.vz * fz;
    vl = S.vx * rx2 + S.vz * rz2;
    const gripT = (hb ? spec.slideGrip : spec.grip) * (1 - S.sand * (hb ? 0.3 : 0.58)); // sand: low lateral grip = long, controllable sideways drifts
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

  // 4-wheel spring state (FL, FR, RL, RR): height, velocity, last ground height, smoothed ground velocity
  const WY = [0, 0, 0, 0], WV = [0, 0, 0, 0], WT = [0, 0, 0, 0], WTV = [0, 0, 0, 0];
  let wReady = false;
  const SUS_K = 520;
  function updatePlayer(dt: number) {
    const play = S.mode === 'play';
    let impact = 0;
    if (!play) {
      // title screen: calm autopilot cruising up the avenue on the right-hand lane
      S.yaw = 0; S.vf = 26; S.vl = 0; S.vx = 0; S.vz = -26; S.speed = 26; S.steer = 0;
      S.x = nodeX(CEN) + LANE_O[1];
      S.z -= 26 * dt;
      if (S.z < -(HALF - 70)) S.z += 2 * (HALF - 70);
      S.throttle = 0.3;
    } else {
      if (!S.onFoot) {
        S.sand = sandAmt(S.x, S.z);
        if (S.sand > 0.01) { const e = 1.1; S.gx = (city.groundH(S.x + e, S.z) - city.groundH(S.x - e, S.z)) / (2 * e); S.gz = (city.groundH(S.x, S.z + e) - city.groundH(S.x, S.z - e)) / (2 * e); }
        else { S.gx = 0; S.gz = 0; }
      } else { S.sand = 0; S.gx = 0; S.gz = 0; }
      const n = clamp(Math.ceil((Math.max(S.speed, 1) * dt) / 0.9), 1, 6);
      if (recovery.holds) { S.vx = S.vz = S.vf = S.vl = 0; S.steer = S.steerN = 0; } // bogged / on the winch
      else for (let k = 0; k < n; k++) {
        physicsStep(dt / n, true);
        impact = Math.max(impact, collideWorld());
      }
      S.speed = Math.hypot(S.vx, S.vz);
      if (S.parking) { // auto-park finished (or took too long): step out of the driver's door
        S.parkT += dt;
        if (S.speed < 0.7 || S.parkT > 7) exitCar();
      }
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
      const sk = (Math.abs(S.vl) > 3.2 && S.speed > 8 ? clamp((Math.abs(S.vl) - 3) / 8, 0, 1) : 0) * (1 - 0.7 * S.sand);
      S.skid += (sk - S.skid) * (1 - Math.exp(-dt * 10));
    }
    // ---- high-speed suspension buzz: nothing under 120 km/h, smoothly building towards 240+ km/h
    {
      const kmh = play && !S.onFoot ? Math.abs(S.vf) * 3.6 : 0;
      const u = clamp((kmh - 120) / 130, 0, 1);
      const target = u * u * (3 - 2 * u) * (1 + clamp((kmh - 250) / 60, 0, 1) * 0.12);
      S.hs += (target - S.hs) * (1 - Math.exp(-dt * 5));
      if (S.hs < 0.002) S.hs = 0;
      S.vibT += dt;
      const T2 = Math.PI * 2 * S.vibT;
      const ch = (a: number, b: number, c: number, ph: number) =>
        0.5 * Math.sin(T2 * a + ph) + 0.3 * Math.sin(T2 * b + ph * 1.7 + 1.1) + 0.2 * Math.sin(T2 * c + ph * 2.3 + 2.2);
      VB.y = ch(29, 47, 71, 0.3); VB.p = ch(31, 53, 79, 1.9); VB.r = ch(23, 41, 67, 3.1);
      VB.cx = ch(27, 43, 73, 4.2); VB.cy = ch(33, 57, 83, 5.3); VB.cr = ch(21, 39, 61, 0.9); VB.cp = ch(37, 59, 89, 2.6); VB.cw = ch(25, 49, 77, 3.8);
    }
    S.bumpCd = Math.max(0, S.bumpCd - dt);
    S.invuln = Math.max(0, S.invuln - dt);
    S.shake = Math.max(0, S.shake - dt * 1.6);

    // 4-WHEEL SUSPENSION: the ground is sampled under FL / FR / RL / RR; every corner is a damped spring (with the ground's own motion fed
    // forward so steady climbs never sag), so pitch and roll glide over off-road bumps and hills instead of jerking with the axles
    const fyx = -Math.sin(S.yaw), fyz = -Math.cos(S.yaw), rtx = Math.cos(S.yaw), rtz = -Math.sin(S.yaw);
    const ah = spec.wheelBase / 2, tw = 0.82;
    S.dirt = S.mode === 'play' && !S.onFoot ? loose(S.x, S.z) : 0;
    const kS = SUS_K - 200 * S.sand, cS = 2 * 0.82 * Math.sqrt(kS); // soft sand springs: smooth pitch + roll over the dunes
    for (let w = 0; w < 4; w++) {
      const fs = w < 2 ? 1 : -1, rs = w % 2 ? 1 : -1; // FL, FR, RL, RR
      const T = city.groundH(S.x + fyx * ah * fs + rtx * tw * rs, S.z + fyz * ah * fs + rtz * tw * rs);
      if (!wReady || Math.abs(T - WY[w]) > 2.5) { WY[w] = T; WV[w] = 0; WT[w] = T; WTV[w] = 0; continue; } // teleport / first frame: snap
      const dtc = Math.max(dt, 1e-3);
      WTV[w] += ((T - WT[w]) / dtc - WTV[w]) * (1 - Math.exp(-dt * 12)); // smoothed ground velocity
      WT[w] = T;
      const n = Math.max(1, Math.ceil(dt / 0.012)), h = dt / n;
      for (let k = 0; k < n; k++) {
        WV[w] += (kS * (T - WY[w]) + cS * (WTV[w] - WV[w])) * h;
        WY[w] += WV[w] * h;
      }
    }
    wReady = true;
    const hFront = (WY[0] + WY[1]) / 2, hRear = (WY[2] + WY[3]) / 2, hLeft = (WY[0] + WY[2]) / 2, hRight = (WY[1] + WY[3]) / 2;
    S.gy = (hFront + hRear) / 2;
    S.pitch = Math.atan2(hFront - hRear, spec.wheelBase);
    S.roll = Math.atan2(hRight - hLeft, tw * 2);
    // body micro-vibration (render-only: never feeds back into the physics)
    player.position.set(S.x, S.gy + S.hs * 0.011 * VB.y, S.z);
    const roll = clamp(-S.vl * 0.012 * spec.roll, -0.09 * spec.roll, 0.09 * spec.roll);
    player.rotation.set(S.pitch + S.hs * 0.0042 * VB.p, S.yaw, S.roll + roll + S.hs * 0.0058 * VB.r);
    player.visible = !(S.invuln > 0 && Math.floor(performance.now() / 70) % 2 === 0 && S.camMode !== 1 && S.camMode !== 2);
  }

  function saveBest() {
    if (S.score > S.best) {
      S.best = Math.floor(S.score);
      localStorage.setItem('neonShutoBest', String(S.best));
    }
  }
  function crash() {
    S.invuln = 1.4; S.shake = 1;
    sfx(audio, 'crash');
    saveBest();
  }

  /* ------------------------------------------------------------------ drift: skid marks + tyre smoke */
  let driftAmt = 0;
  const REAR_X = [-0.95, 0.95], REAR_Z = 1.4; // rear tyre contact patches in car space (the car faces -z)
  function updateEffects(dt: number) {
    const driving = S.mode === 'play' && !S.onFoot;
    const handbrake = driving && !S.parking && !!keys.Space && S.speed > 5;
    const slip = driving && Math.abs(S.vl) > 3.2 && S.speed > 10 ? clamp((Math.abs(S.vl) - 2.5) / 6, 0, 1) : 0;
    driftAmt = Math.max(slip, handbrake ? clamp(S.speed / 22, 0.35, 1) : 0);
    const sn = Math.sin(S.yaw), cs = Math.cos(S.yaw);
    for (let w = 0; w < 2; w++) {
      const lx = REAR_X[w];
      const wx = S.x + lx * cs + REAR_Z * sn, wz = S.z - lx * sn + REAR_Z * cs;
      // HAJWALA: the desert highway counts as asphalt too (its grade is not 0, so test the paved distance there) - marks follow the road grade
      const gh = city.groundH(wx, wz), onDesertRoad = wx > DX0 + 2 && pavedDist(wx, wz) < -0.2;
      if (driftAmt > 0.12 && (onDesertRoad || Math.abs(gh) < 0.02)) { // only on flat asphalt / sand, never up on a kerb or the pier
        skids.trail(w, wx, wz, driftAmt, onDesertRoad ? gh + 0.035 : SKID_Y); // roadY + 0.02 above the 0.015 asphalt offset
        smoke.emit(w, dt, wx, wz, S.vx, S.vz, onDesertRoad ? Math.min(1, driftAmt * 1.15) : driftAmt, onDesertRoad ? gh : 0, onDesertRoad ? 1.7 : 1);
      } else skids.release(w);
    }
    // brown dust kicked up behind the rear tyres on dirt trails, gravel and the forest floor
    // river crossings: splashing water spray from all four tyres (and no dust while a wheel is in the stream)
    const wetW = [false, false];
    for (let w = 0; w < 4; w++) {
      const lx = w % 2 ? 0.95 : -0.95, lz = w < 2 ? -1.4 : 1.4;
      const wx = S.x + lx * cs + lz * sn, wz = S.z - lx * sn + lz * cs;
      const wy = driving ? waterSurfaceY(wx, wz) : NaN;
      if (Number.isNaN(wy)) continue;
      const gh = city.groundH(wx, wz);
      if (w >= 2) wetW[w - 2] = true;
      if (!S.parking && S.speed > 1.6 && wy - gh > 0.04) spray.emit(w, dt, wx, wz, S.vx, S.vz, clamp(S.speed / 22, 0.15, 1), wy);
    }
    // brown dust kicked up behind the rear tyres on dirt trails, gravel and the forest floor
    for (let w = 0; w < 2; w++) {
      const lx = REAR_X[w], wx = S.x + lx * cs + REAR_Z * sn, wz = S.z - lx * sn + REAR_Z * cs;
      if (driving && !S.parking && S.speed > 2.2 && !wetW[w] && !onBridge(wx, wz) && loose(wx, wz)) dust.emit(w, dt, wx, wz, S.vx, S.vz, clamp(S.speed / 24, 0.12, 1) * 0.85 + driftAmt * 0.8, city.groundH(wx, wz));
    }
    // GULF SAND: golden-orange plumes + rooster-tail grains off all four wheels, scaled by wheel slip, throttle and speed
    if (driving && !S.parking && S.sand > 0.05) {
      const fx = -sn, fz = -cs, rx = cs, rz = -sn;
      const slipA = clamp(Math.abs(S.vl) / 9, 0, 1), spin = S.throttle > 0.5 ? clamp(1 - S.speed / 26, 0, 1) : 0, move = clamp(S.speed / 34, 0, 1);
      const sNow = clamp(0.17 * move + 0.85 * slipA + 0.8 * spin + (handbrake ? 0.35 : 0), 0, 1) * S.sand;
      if (sNow > 0.03) {
        for (let w = 0; w < 4; w++) {
          const lx = w % 2 ? 0.95 : -0.95, lz = w < 2 ? -1.4 : 1.4;
          const wx = S.x + lx * cs + lz * sn, wz = S.z - lx * sn + lz * cs, gy = city.groundH(wx, wz);
          sandPlume.emit(w, dt, wx, wz, gy, S.vx, S.vz, fx, fz, rx, rz, S.vl, sNow, w >= 2);
          sandGrain.emit(w, dt, wx, wz, gy, S.vx, S.vz, fx, fz, rx, rz, S.vl, sNow, w >= 2);
        }
      }
    }
    const dayL = clamp((ENV.elev + 0.1) / 0.5, 0, 1);
    smoke.setLight(dayL); dust.setLight(dayL); spray.setLight(dayL); sandPlume.setLight(dayL); sandGrain.setLight(dayL);
    sandPlume.update(dt); sandGrain.update(dt);
    skids.update(dt);
    smoke.update(dt);
    dust.update(dt);
    spray.update(dt);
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
      focus: act,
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
          if (S.invuln === 0 && -vn > 2.5 && !S.onFoot) {
            S.vx *= 0.65; S.vz *= 0.65;
            crash();
          }
        }
      },
      onNear: () => {},
    });
  }

  /* ------------------------------------------------------------------ world / camera */
  function updateWorld() {
    sun.target.position.set(act.x, 0, act.z);
    sun.position.copy(sun.target.position).addScaledVector(lightDir, 520);
  }

  const camOff = [new THREE.Vector3(0, 3.4, 8.5), new THREE.Vector3(0, 1.12, -1.15), new THREE.Vector3(0, 1.08, 0.08), new THREE.Vector3(0, 7, 16)];
  const lookOff = [new THREE.Vector3(0, 1.2, -14), new THREE.Vector3(0, 1.0, -40), new THREE.Vector3(0, 1.0, -40), new THREE.Vector3(0, 0.5, -22)];
  const camBlocked = (x: number, z: number) => {
    for (const ob of obstacles) {
      if (x < ob.minx - 6 || x > ob.maxx + 6 || z < ob.minz - 6 || z > ob.maxz + 6) continue;
      if (ob.sd(x, z) < -5) return true;
    }
    return false;
  };
  const walkEnv = {
    groundH: city.groundH, obstacles, car: S, cars: traffic.cars, ceilH: cave.ceilH,
    villa: { floorH: city.villas.floorH, ground: city.villas.groundObs, upper: city.villas.upperObs, ceilH: city.villas.ceilH },
  };
  // smooth hand-over between camera rigs (chase <-> hood <-> cockpit <-> on foot)
  const camPrev = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), key: '' };
  const trans = { t: 1, pos: new THREE.Vector3(), quat: new THREE.Quaternion() };
  const cockpitLook = { q: new THREE.Quaternion(), ready: false }, lookM = new THREE.Matrix4(), UP_Y = new THREE.Vector3(0, 1, 0);
  const eyeW = new THREE.Vector3(), qTmp = new THREE.Quaternion(), pTmp = new THREE.Vector3();
  function updateCamera(dt: number) {
    const cockpitOn = !S.onFoot && S.camMode === 2;
    for (const r of rides.values()) r.cockpit.group.visible = r === ride && cockpitOn;
    if (ride.roof) ride.roof.visible = !cockpitOn; // the cabin roof would sit right in front of the windshield header
    const key = S.onFoot ? (walker.fpv ? 'f1' : 'f3') : 'c' + S.camMode;
    if (key !== camPrev.key) {
      if (camPrev.key) { trans.t = 0; trans.pos.copy(camPrev.pos); trans.quat.copy(camPrev.quat); }
      camPrev.key = key;
    }
    let targetFov = 62, near = 0.4;
    if (S.onFoot) {
      targetFov = walker.placeCamera(camera, dt, walkEnv);
      S.camYaw = walker.camYaw;
    } else if (cockpitOn) {
      // locked to the driver's eyes (-0.36, 1.08, 0.08), looking down the road at (-0.36, 1.02, -10), FOV 68
      S.camYaw += wrapAngle(S.yaw - S.camYaw) * (1 - Math.exp(-dt * 30));
      player.updateMatrixWorld(true);
      const sh = S.shake * 0.01; // only a crash jolts the view
      eyeW.copy(COCKPIT_EYE);
      eyeW.y += spec.cockpit.eyeDy; // each car has its own seat height
      eyeW.x += rand(-sh, sh) + S.hs * 0.004 * VB.cx; eyeW.y += rand(-sh, sh) + S.hs * 0.005 * VB.cy;
      player.localToWorld(eyeW);
      camera.position.copy(eyeW);
      if (!cockpitLook.ready) { // fixed rotation in car space: eye -> target
        lookM.lookAt(COCKPIT_EYE, COCKPIT_TARGET, UP_Y);
        cockpitLook.q.setFromRotationMatrix(lookM);
        cockpitLook.ready = true;
      }
      camera.quaternion.copy(player.quaternion).multiply(cockpitLook.q);
      if (S.hs > 0) { // head / view micro-shake (tiny: dash gauges stay legible)
        camera.rotateZ(S.hs * 0.0030 * VB.cr); camera.rotateX(S.hs * 0.0026 * VB.cp); camera.rotateY(S.hs * 0.0020 * VB.cw);
      }
      targetFov = COCKPIT_FOV;
      near = 0.05;
    } else {
      const hood = S.camMode === 1;
      S.camYaw += wrapAngle(S.yaw - S.camYaw) * (1 - Math.exp(-dt * (hood ? 30 : 3.6)));
      const yawC = hood ? S.yaw : S.camYaw;
      const sn = Math.sin(yawC), cs = Math.cos(yawC);
      const o = camOff[S.camMode], l = lookOff[S.camMode];
      const oy = o.y + (hood ? spec.hoodDy : S.camMode === 0 ? spec.chaseDy : spec.chaseDy * 0.5), oz = o.z + (hood ? spec.hoodDz : 0);
      const sh = S.shake * 0.35; // (crash jolt only: the speed buzz is the dedicated >120 km/h vibration below)
      const hk = S.hs * (hood ? 0.8 : S.camMode === 3 ? 0.55 : 1);
      // local (ox, oz) -> world: right = (cs, -sn), backward = (sn, cs)
      let px = S.x + cs * o.x + sn * oz, pz = S.z - sn * o.x + cs * oz;
      if (!hood) {
        for (let k = 1; k <= 8 && camBlocked(px, pz); k++) {
          const t = 1 - k / 8;
          px = S.x + (cs * o.x + sn * oz) * t;
          pz = S.z + (-sn * o.x + cs * oz) * t;
        }
      }
      camera.position.set(
        px + rand(-sh, sh) + cs * hk * 0.030 * VB.cx, oy + S.gy + rand(-sh, sh) * 0.6 + hk * 0.040 * VB.cy, pz + rand(-sh, sh) - sn * hk * 0.030 * VB.cx,
      );
      if (!hood && px > 500) { const gh = city.groundH(px, pz); if (camera.position.y < gh + 1.3) camera.position.y = gh + 1.3; } // chase camera stays above the dune behind the car
      const dist = -l.z;
      camera.lookAt(S.x - sn * dist, l.y + (oy - o.y) + S.gy, S.z - cs * dist);
      if (hk > 0) { camera.rotateZ(hk * 0.0065 * VB.cr); camera.rotateX(hk * 0.0050 * VB.cp); camera.rotateY(hk * 0.0040 * VB.cw); }
      targetFov = (hood ? 72 : 60) + (S.speed / spec.maxSpeed) * 16;
    }
    S.fov += (targetFov - S.fov) * (1 - Math.exp(-dt * (S.onFoot ? 9 : 4)));
    if (Math.abs(camera.fov - S.fov) > 0.01 || camera.near !== near) { camera.fov = S.fov; camera.near = near; camera.updateProjectionMatrix(); }
    if (trans.t < 1) {
      trans.t = Math.min(1, trans.t + dt / 0.55);
      const e = trans.t * trans.t * (3 - 2 * trans.t);
      pTmp.copy(camera.position); qTmp.copy(camera.quaternion);
      camera.position.lerpVectors(trans.pos, pTmp, e);
      camera.quaternion.slerpQuaternions(trans.quat, qTmp, e);
    }
    camera.updateMatrixWorld();
    camPrev.pos.copy(camera.position); camPrev.quat.copy(camera.quaternion);
    sky.position.copy(camera.position);
    sunSprite.position.copy(camera.position).addScaledVector(sunDir, 650);
  }

  /* ------------------------------------------------------------------ HUD + minimap */
  const H = {
    gauge: $('gauge'), gear: $('gear'), speed: $('speed'), cam: $('camMode'),
    timeLabel: $('timeLabel'), timeMark: $('timeMark'), clock: $('clockLabel'),
    loc: $('locLabel'),
    cc: $('ccBal'), mine: $('mineHint'), deal: $('dealPrompt'),
    act: $('actPrompt'), fuel: $('fuelHud'), fuelBar: $('fuelBar'), fuelPct: $('fuelPct'),
    refBox: $('refuelBox'), refBar: $('refuelBar'), refTxt: $('refuelTxt'),
  };
  const PHASE_UI: Record<string, [string, string]> = {
    day: ['☀ DAY', '#7dd3fc'], morning: ['🌤 MORNING', '#7dd3fc'], afternoon: ['☀ AFTERNOON', '#fcd34d'], sunset: ['🌇 SUNSET', '#fb923c'], night: ['🌃 NIGHT', '#a78bfa'], dawn: ['🌅 DAWN', '#fcd34d'],
  };

  /* ------------------------------------------------------------------ economy: CC balance + popups (CC is earned only by mining crystals) */
  function ccPop(text: string) {
    const mk = (host: HTMLElement, style: string) => {
      const d = document.createElement('div');
      d.className = 'pop';
      d.style.cssText = style;
      d.textContent = text;
      host.appendChild(d);
      setTimeout(() => d.remove(), 1400);
    };
    mk($('centerPops'), 'color:#ffb3e1;font-size:30px;text-shadow:0 0 16px #ff2fa0,0 0 34px #ff2fa0');
    mk($('ccPops'), 'color:#ffb3e1;font-size:13px;top:6px');
  }
  H.cc.textContent = economy.balance.toLocaleString();
  const offEco = economy.subscribe((bal, delta) => {
    H.cc.textContent = bal.toLocaleString();
    H.cc.style.color = delta > 0 ? '#fde68a' : '#fb7185';
    setTimeout(() => { H.cc.style.color = ''; }, 380);
  });
  cleanups.push(offEco);

  // minimap: static city map rendered once, then rotated around the player each frame
  const MM_SC = 0.8;
  const MM_X0 = -2950, MM_X1 = RING_IN + 80, MM_ZN = VD.zN - 30, MM_ZS = 830; // world rectangle covered by the static map (villa district in the north .. city + west beach + ocean + the far-side forest island)
  const mmW = Math.ceil((MM_X1 - MM_X0) * MM_SC), mmH = Math.ceil((MM_ZS - MM_ZN) * MM_SC);
  const mmBase = document.createElement('canvas');
  mmBase.width = mmW; mmBase.height = mmH;
  {
    const g = mmBase.getContext('2d')!;
    g.fillStyle = '#0a1020';
    g.fillRect(0, 0, mmW, mmH);
    g.setTransform(MM_SC, 0, 0, MM_SC, -MM_X0 * MM_SC, -MM_ZN * MM_SC);
    // ---- west beach & ocean
    {
      const bm = city.minimap.beach;
      const sea = g.createLinearGradient(MM_X0, 0, bm.shoreX, 0);
      sea.addColorStop(0, '#0a3560'); sea.addColorStop(0.7, '#0d6fa6'); sea.addColorStop(1, '#2bb6cf');
      g.fillStyle = sea;
      g.fillRect(MM_X0, MM_ZN, bm.shoreX - MM_X0, MM_ZS - MM_ZN);
      g.fillStyle = '#e6ccb2';
      g.fillRect(bm.shoreX, -700, bm.sandX0 - bm.shoreX, 1400);
      g.fillStyle = 'rgba(120,90,50,.18)'; // damp sand
      g.fillRect(bm.shoreX, -700, 34, 1400);
      g.fillStyle = 'rgba(255,255,255,.9)'; // shoreline surf
      g.fillRect(bm.shoreX - 3, -700, 5, 1400);
      g.fillStyle = '#8b5e34'; // pier
      g.fillRect(bm.pier.x1, -bm.pier.hw, bm.pier.x0 - bm.pier.x1, bm.pier.hw * 2);
      g.fillRect(bm.pier.headX1, -bm.pier.headHw, bm.pier.headX0 - bm.pier.headX1, bm.pier.headHw * 2);
      g.fillStyle = '#2f9e57';
      for (const [x, z] of bm.palms) { g.beginPath(); g.arc(x, z, 4.2, 0, Math.PI * 2); g.fill(); }
      for (const u of bm.umbrellas) { g.fillStyle = u.c; g.beginPath(); g.arc(u.x, u.z, 3.6, 0, Math.PI * 2); g.fill(); }
      g.save();
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 22px Orbitron, sans-serif';
      for (const [txt, x, col] of [['WEST BEACH', (bm.sandX0 + bm.shoreX) / 2, 'rgba(70,45,20,.8)'], ['OCEAN', -740, 'rgba(190,235,255,.85)']] as [string, number, string][]) {
        g.save(); g.translate(x, -220); g.rotate(-Math.PI / 2); g.fillStyle = col; g.fillText(txt, 0, 0); g.restore();
        g.save(); g.translate(x, 260); g.rotate(-Math.PI / 2); g.fillStyle = col; g.fillText(txt, 0, 0); g.restore();
      }
      g.font = 'bold 16px Orbitron, sans-serif';
      g.fillStyle = '#fff3d6';
      g.fillText('PIER', (bm.pier.x0 + bm.pier.x1) / 2, -16);
      g.restore();
    }
    // NATURE EXPANSION: pine island, forest highway, connector + suspension bridge
    drawNatureBase(g, 1 / MM_SC);
    // Bonnie's Puh: pink pin on the outer edge of the beach
    {
      const c = cave.map;
      g.save();
      g.shadowColor = '#ff2fa0'; g.shadowBlur = 14;
      g.fillStyle = '#ff5fb8'; g.beginPath(); g.arc(c.x, c.z, 9, 0, Math.PI * 2); g.fill();
      g.shadowBlur = 0; g.lineWidth = 2.5; g.strokeStyle = '#fff'; g.stroke();
      g.fillStyle = '#4a0d37'; g.beginPath(); g.arc(c.x - 1.5, c.z, 4, 0, Math.PI * 2); g.fill();
      g.restore();
    }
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
    }    // Edenfall Galleria mall plot (footprint, atrium, fountain, valet drive, doorways)
    drawMallPlot(g, city.minimap.mall, 1 / MM_SC);
    // APEX MOTORS dealership (showroom, turntables, delivery bay)
    drawDealerPlot(g, city.minimap.dealer, 1 / MM_SC);
    // EDENFALL FUEL (forecourt, canopy, pump bays) + the PALM GROVE VILLAS district roads, lots and the VILLA PARKWAY
    drawGasPlot(g, city.minimap.gas, 1 / MM_SC);
    drawVillaDistrict(g, city.minimap.villas, 1 / MM_SC);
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
    mm.rotate(act.yaw);
    mm.scale(s, s);
    mm.translate(-act.x, -act.z);
    mm.imageSmoothingQuality = 'high';
    mm.drawImage(mmBase, MM_X0, MM_ZN, mmW / MM_SC, mmH / MM_SC);
    if (act.x > 120) { // GULF DESERT: shaded dune relief + the 4-lane highway, rest stop and oasis valley
      const di = desertImage();
      mm.drawImage(di.canvas, di.x, di.z, di.w, di.h);
      drawDesertVector(mm, 1 / s);
    }
    mm.restore();

    // traffic dots (screen-space)
    mm.save();
    mm.beginPath(); mm.arc(Rpx, Rpx, Rpx - 1, 0, Math.PI * 2); mm.clip();
    const cy = Math.cos(act.yaw), sy = Math.sin(act.yaw);
    for (const c of traffic.cars) {
      if (!c.alive) continue;
      const dx = c.x - act.x, dz = c.z - act.z;
      const sx = Rpx + s * (dx * cy - dz * sy), sy2 = Rpx + s * (dx * sy + dz * cy);
      if (Math.hypot(sx - Rpx, sy2 - Rpx) > Rpx) continue;
      mm.save();
      mm.translate(sx, sy2);
      mm.rotate(act.yaw - c.yaw);
      const L = (c.truck ? 3.4 : 2.4) * DPR * 1.5, Wd = (c.truck ? 1.5 : 1.1) * DPR * 1.5;
      mm.fillStyle = c.slipping ? '#fbbf24' : c.truck ? '#e2e8f0' : '#fb7185';
      mm.shadowColor = mm.fillStyle; mm.shadowBlur = 5 * DPR;
      mm.fillRect(-Wd, -L, Wd * 2, L * 2);
      mm.restore();
    }
    // EDENFALL GALLERIA: upright label on its plot (screen space), or a gold pin on the rim when it is out of range
    {
      const ml = city.minimap.mall;
      const dx = (ml.x0 + ml.x1) / 2 - act.x, dz = (ml.z0 + ml.z1) / 2 + 6 - act.z;
      let lx = s * (dx * cy - dz * sy), ly = s * (dx * sy + dz * cy);
      const d = Math.hypot(lx, ly), lim = Rpx - 13 * DPR;
      mm.save();
      mm.shadowBlur = 0; mm.textAlign = 'center'; mm.textBaseline = 'middle';
      if (d < lim - 22 * DPR) {
        mm.font = `800 ${6.6 * DPR}px Orbitron, sans-serif`;
        mm.lineJoin = 'round'; mm.lineWidth = 2.6 * DPR; mm.strokeStyle = 'rgba(8,12,24,.95)'; mm.fillStyle = '#fde68a';
        for (const [txt, oy] of [['EDENFALL', -4.2], ['GALLERIA', 4.2]] as [string, number][]) {
          mm.strokeText(txt, Rpx + lx, Rpx + ly + oy * DPR); mm.fillText(txt, Rpx + lx, Rpx + ly + oy * DPR);
        }
        drawBag(mm, Rpx + lx, Rpx + ly - 12 * DPR, 6 * DPR);
      } else {
        lx *= lim / d; ly *= lim / d;
        mm.fillStyle = 'rgba(8,12,24,.9)'; mm.strokeStyle = '#fbbf24'; mm.lineWidth = 1.5 * DPR;
        mm.beginPath(); mm.arc(Rpx + lx, Rpx + ly, 8 * DPR, 0, Math.PI * 2); mm.fill(); mm.stroke();
        drawBag(mm, Rpx + lx, Rpx + ly, 7 * DPR);
      }
      mm.restore();
    }
    // map pins: upright icon + label when the place is on the radar, otherwise a pin parked on the rim that points the way
    const pinAt = (wx: number, wz: number, label: string, edge: string, fill: string, text: string, glyph: (x: number, y: number, sz: number) => void, rimOnly = false) => {
      const dx = wx - act.x, dz = wz - act.z;
      let lx = s * (dx * cy - dz * sy), ly = s * (dx * sy + dz * cy);
      const d = Math.hypot(lx, ly), lim = Rpx - 13 * DPR;
      if (rimOnly && d < lim - 22 * DPR) return;
      mm.save();
      mm.shadowBlur = 0; mm.textAlign = 'center'; mm.textBaseline = 'middle';
      if (d < lim - 22 * DPR) {
        mm.fillStyle = fill; mm.strokeStyle = edge; mm.lineWidth = 1.5 * DPR;
        mm.beginPath(); mm.arc(Rpx + lx, Rpx + ly - 13 * DPR, 7.5 * DPR, 0, Math.PI * 2); mm.fill(); mm.stroke();
        glyph(Rpx + lx, Rpx + ly - 13 * DPR, 5.2 * DPR);
        mm.font = `800 ${6.2 * DPR}px Orbitron, sans-serif`;
        mm.lineJoin = 'round'; mm.lineWidth = 2.6 * DPR; mm.strokeStyle = 'rgba(8,12,24,.95)'; mm.fillStyle = text;
        mm.strokeText(label, Rpx + lx, Rpx + ly + 1 * DPR); mm.fillText(label, Rpx + lx, Rpx + ly + 1 * DPR);
      } else {
        lx *= lim / d; ly *= lim / d;
        mm.fillStyle = fill; mm.strokeStyle = edge; mm.lineWidth = 1.5 * DPR;
        mm.beginPath(); mm.arc(Rpx + lx, Rpx + ly, 8 * DPR, 0, Math.PI * 2); mm.fill(); mm.stroke();
        glyph(Rpx + lx, Rpx + ly, 5.6 * DPR);
      }
      mm.restore();
    };
    // SUSPENSION BRIDGE + PINE FOREST HIGHWAY
    pinAt(NATURE_MAP.pins.bridge.x, NATURE_MAP.pins.bridge.z, 'SUSPENSION BRIDGE', '#fbbf24', 'rgba(30,22,6,.92)', BRIDGE_COL, (x, y, sz) => drawBridgeGlyph(mm, x, y, sz));
    pinAt(NATURE_MAP.pins.forest.x, NATURE_MAP.pins.forest.z, 'PINE FOREST HWY', '#10b981', 'rgba(4,26,16,.92)', FOREST_COL, (x, y, sz) => drawPineGlyph(mm, x, y, sz));
    pinAt(OFFROAD_MAP.pin.x, OFFROAD_MAP.pin.z, 'MOUNTAIN ROAD', '#f59e0b', 'rgba(32,20,6,.92)', MOUNTAIN_COL, (x, y, sz) => drawMountainGlyph(mm, x, y, sz));
    // GULF DESERT: highway, dunes, rest stop and the main camp oasis
    pinAt(DESERT_MAP.pin.x, DESERT_MAP.pin.z, 'DESERT HIGHWAY', '#fbbf24', 'rgba(40,24,6,.92)', DESERT_COL, (x, y, sz) => drawHighwayGlyph(mm, x, y, sz), true);
    pinAt(DESERT_MAP.rental.x, DESERT_MAP.rental.z, '4X4 RENTALS', '#fb923c', 'rgba(48,20,4,.92)', '#fdba74', (x, y, sz) => { mm.fillStyle = '#fdba74'; mm.font = `900 ${sz * 1.15}px Orbitron, sans-serif`; mm.fillText('4X4', x, y); });
    pinAt(DESERT_MAP.rest.x, DESERT_MAP.rest.z, 'DESERT STOP', '#10b981', 'rgba(4,28,20,.92)', '#a7f3d0', (x, y, sz) => drawPumpGlyph(mm, x, y, sz));
    pinAt(DESERT_MAP.camp.x, DESERT_MAP.camp.z, 'DESERT CAMP', CAMP_COL, 'rgba(40,18,4,.92)', '#fed7aa', (x, y, sz) => drawMajlisGlyph(mm, x, y, sz));
    for (const dn of DESERT_MAP.dunes) pinAt(dn.x, dn.z, 'SAND DUNES', '#f59e0b', 'rgba(40,24,6,.92)', DUNE_COL, (x, y, sz) => drawDuneGlyph(mm, x, y, sz), true);
    // APEX MOTORS dealership
    pinAt(city.minimap.dealer.pin.x, city.minimap.dealer.zF + 8, 'APEX MOTORS', '#ff7a1a', 'rgba(24,10,4,.92)', '#ffc08a', (x, y, sz) => drawCarGlyph(mm, x, y, sz));
    // BONNIE'S PUH beach crystal cave, exact mouth coordinates (x -480, z 462)
    pinAt(cave.map.x, cave.map.z, "BONNIE'S PUH", '#ff6ec8', 'rgba(40,6,30,.92)', '#ffb3e1', (x, y, sz) => drawCrystalGlyph(mm, x, y, sz));
    // EDENFALL FUEL gas station + the villa district (rim pin when far away) + all 25 villa markers (teal = available, gold = owned)
    pinAt(city.minimap.gas.pin.x, city.minimap.gas.pin.z, 'EDENFALL FUEL', '#10b981', 'rgba(4,28,20,.92)', '#a7f3d0', (x, y, sz) => drawPumpGlyph(mm, x, y, sz));
    pinAt(0, (VD.zN + VD.zS) / 2, 'VILLA DISTRICT', '#2dd4bf', 'rgba(4,26,28,.92)', '#99f6e4', (x, y, sz) => drawHouseGlyph(mm, x, y, sz, '#2dd4bf'), true);
    for (const v of city.minimap.villas.villas) {
      const dx = v.x - act.x, dz = v.z - act.z;
      const sx = Rpx + s * (dx * cy - dz * sy), sy2 = Rpx + s * (dx * sy + dz * cy);
      if (Math.hypot(sx - Rpx, sy2 - Rpx) > Rpx - 8 * DPR) continue;
      drawVillaDot(mm, sx, sy2, 5 * DPR, villaStore.owns(v.id), Math.hypot(dx, dz) < 85 ? '#' + String(v.id).padStart(2, '0') : undefined, 6.2 * DPR);
    }
    // your active campsites (tent + fire), up to 3
    for (const cp of camps.list) {
      const dx = cp.x - act.x, dz = cp.z - act.z;
      let sx = s * (dx * cy - dz * sy), sy2 = s * (dx * sy + dz * cy);
      const d = Math.hypot(sx, sy2), lim = Rpx - 10 * DPR;
      if (d > lim) { sx *= lim / d; sy2 *= lim / d; }
      mm.save();
      mm.shadowColor = '#fb923c'; mm.shadowBlur = 9 * DPR;
      drawCampGlyph(mm, Rpx + sx, Rpx + sy2, 6.4 * DPR);
      mm.restore();
    }
    for (const cp of dcamps.list) { // your desert camps (Majlis tent + bonfire)
      const dx = cp.x - act.x, dz = cp.z - act.z;
      let sx = s * (dx * cy - dz * sy), sy2 = s * (dx * sy + dz * cy);
      const d = Math.hypot(sx, sy2), lim = Rpx - 10 * DPR;
      if (d > lim) { sx *= lim / d; sy2 *= lim / d; }
      mm.save(); mm.shadowColor = '#fb923c'; mm.shadowBlur = 9 * DPR;
      drawCampGlyph(mm, Rpx + sx, Rpx + sy2, 6.4 * DPR);
      mm.restore();
    }
    if (S.onFoot) {
      // pedestrians (tiny dots) + where the car is parked
      mm.shadowBlur = 0;
      for (const q of peds.list) {
        const dx = q.x - act.x, dz = q.z - act.z;
        const sx = Rpx + s * (dx * cy - dz * sy), sy2 = Rpx + s * (dx * sy + dz * cy);
        if (Math.hypot(sx - Rpx, sy2 - Rpx) > Rpx - 3) continue;
        mm.fillStyle = 'rgba(190,255,170,.85)';
        mm.fillRect(sx - 1.2 * DPR, sy2 - 1.2 * DPR, 2.4 * DPR, 2.4 * DPR);
      }
      const cdx = S.x - act.x, cdz = S.z - act.z;
      let csx = s * (cdx * cy - cdz * sy), csy = s * (cdx * sy + cdz * cy);
      const cl = Math.hypot(csx, csy), lim = Rpx - 12 * DPR;
      if (cl > lim) { csx *= lim / cl; csy *= lim / cl; }
      mm.save();
      mm.translate(Rpx + csx, Rpx + csy);
      mm.rotate(act.yaw - S.yaw);
      mm.fillStyle = '#ff2bd6'; mm.shadowColor = '#ff2bd6'; mm.shadowBlur = 8 * DPR;
      mm.fillRect(-4.2 * DPR, -7.5 * DPR, 8.4 * DPR, 15 * DPR);
      mm.restore();
      // you: dot + view cone
      mm.translate(Rpx, Rpx);
      const cone = mm.createRadialGradient(0, 0, 0, 0, 0, 34 * DPR);
      cone.addColorStop(0, 'rgba(34,211,238,.55)'); cone.addColorStop(1, 'rgba(34,211,238,0)');
      mm.fillStyle = cone;
      mm.beginPath(); mm.moveTo(0, 0); mm.arc(0, 0, 34 * DPR, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62); mm.closePath(); mm.fill();
      mm.fillStyle = '#22d3ee'; mm.shadowColor = '#22d3ee'; mm.shadowBlur = 10 * DPR;
      mm.beginPath(); mm.arc(0, 0, 5.2 * DPR, 0, Math.PI * 2); mm.fill();
      mm.strokeStyle = '#ffffff'; mm.lineWidth = 1.6 * DPR; mm.stroke();
      mm.restore();
    } else {
      // player arrow (always pointing up = heading)
      mm.translate(Rpx, Rpx);
      mm.fillStyle = '#22d3ee';
      mm.shadowColor = '#22d3ee'; mm.shadowBlur = 10 * DPR;
      mm.beginPath();
      mm.moveTo(0, -9 * DPR); mm.lineTo(6 * DPR, 7 * DPR); mm.lineTo(0, 3.5 * DPR); mm.lineTo(-6 * DPR, 7 * DPR);
      mm.closePath(); mm.fill();
      mm.restore();
    }

    // north marker on the rim
    mm.save();
    mm.translate(Rpx + (Rpx - 11 * DPR) * Math.sin(act.yaw), Rpx - (Rpx - 11 * DPR) * Math.cos(act.yaw));
    mm.fillStyle = '#fb7185';
    mm.font = `bold ${11 * DPR}px Orbitron, sans-serif`;
    mm.textAlign = 'center'; mm.textBaseline = 'middle';
    mm.fillText('N', 0, 0);
    mm.restore();
  }

  const desertWhere = (x: number, z: number) =>
    inHub(x, z) ? 'DUNES 4X4 RENTALS' : inRestStop(x, z) ? 'DESERT STOP' : Math.hypot(x - CAMP.x, z - CAMP.z) < 100 ? 'AL BADAYER DESERT CAMP' : pavedDist(x, z) < 1 ? 'DESERT HIGHWAY' : x < DX0 + 60 ? 'DESERT GATE' : 'GULF SAND DUNES';
  let hudT = 0;
  let gaugeShown = true, locText = '—', promptOn = false, fuelShown = false, refShown = false;
  const promptEl = $('enterPrompt');
  const COLS = 'ABCDEFG';
  function updateHUD(dt: number) {
    drawMinimap(dt);
    hudT += dt;
    if (hudT < 0.05) return null;
    hudT = 0;
    const kmh = S.onFoot ? Math.round(walker.speed * 3.6) : Math.round(Math.abs(S.vf) * 3.6);
    const reversing = !S.onFoot && S.vf < -0.8;
    const gear = S.onFoot ? 0 : reversing ? -1 : S.speed < 1 ? 0 : clamp(1 + Math.floor(kmh / spec.gearKmh), 1, 6);
    // speedometer / gear / cam widget: ONLY in the chase, hood (and far) cameras - hidden in the LHD cockpit and on foot
    const gaugeOn = !S.onFoot && S.camMode !== 2;
    if (gaugeOn !== gaugeShown) { gaugeShown = gaugeOn; H.gauge.style.display = gaugeOn ? '' : 'none'; }
    {
      const h = cave.hint();
      if (h) {
        H.mine.style.opacity = '1';
        H.mine.textContent = h.text;
        H.mine.style.borderColor = h.tone === 'mine' ? 'rgba(255,95,184,.9)' : h.tone === 'warn' ? 'rgba(251,191,36,.7)' : 'rgba(255,150,210,.45)';
        H.mine.style.boxShadow = h.tone === 'mine' ? '0 0 22px rgba(255,47,160,.55)' : '0 0 14px rgba(255,47,160,.2)';
      } else H.mine.style.opacity = '0';
    }
    {
      // fuel gauge: only while driving; refuelling progress bar
      const fuelOn = S.mode === 'play' && !S.onFoot;
      if (fuelOn !== fuelShown) { fuelShown = fuelOn; H.fuel.style.display = fuelOn ? '' : 'none'; }
      if (fuelOn) {
        const f = clamp(S.fuel, 0, 100), low = f < 15;
        H.fuelBar.style.width = f.toFixed(1) + '%';
        H.fuelBar.style.background = low ? 'linear-gradient(90deg,#f43f5e,#fb7185)' : f < 35 ? 'linear-gradient(90deg,#f59e0b,#fcd34d)' : 'linear-gradient(90deg,#10b981,#6ee7b7)';
        H.fuelPct.textContent = (refuel.on ? '⛽ ' : '') + Math.round(f) + '%';
        H.fuelPct.style.color = low ? '#fda4af' : '';
        H.fuel.style.borderColor = low && Math.floor(performance.now() / 380) % 2 ? 'rgba(244,63,94,.95)' : '';
      }
      const rOn = refuel.on;
      if (rOn !== refShown) { refShown = rOn; H.refBox.style.opacity = rOn ? '1' : '0'; H.refBox.style.transform = rOn ? 'translate(-50%,0)' : 'translate(-50%,8px)'; }
      if (rOn) {
        H.refBar.style.width = clamp((refuel.t / GAS.seconds) * 100, 0, 100).toFixed(1) + '%';
        H.refTxt.textContent = `Refueling... ${Math.max(0, Math.ceil(GAS.seconds - refuel.t))}s`;
      }
    }
    H.gear.textContent = S.onFoot ? 'P' : gear === -1 ? 'R' : gear === 0 ? 'N' : String(gear);
    H.speed.textContent = String(kmh);
    H.cam.textContent = S.onFoot ? (walker.fpv ? 'FOOT 1ST' : 'FOOT 3RD') : CAM_NAMES[S.camMode];
    const uiPhase = ENV.phase === 'day' ? (mod(time.t, 1) < 0.5 ? 'morning' : 'afternoon') : ENV.phase;
    const [lab, col] = PHASE_UI[uiPhase] || PHASE_UI.day;
    H.clock.textContent = fmtClock(time.t);
    H.timeLabel.textContent = lab;
    H.timeLabel.style.color = col;
    H.timeMark.style.left = mod(time.t, 1) * 100 + '%';
    const ci = clamp(Math.round(act.x / P) + CEN, 0, NODES - 1), rj = clamp(Math.round(act.z / P) + CEN, 0, NODES - 1);
    const dx = Math.abs(act.x - nodeX(ci)), dz = Math.abs(act.z - nodeZ(rj));
    const compass = ['N', 'W', 'S', 'E'][Math.round(mod(act.yaw, Math.PI * 2) / (Math.PI / 2)) % 4];
    const onPier = act.x < PIER.ramp0 && Math.abs(act.z) < PIER.headHw && (Math.abs(act.z) < PIER.hw || act.x < PIER.end);
    const cz = cave.zone(act.x, act.z);
    const where = cz === 'cave' ? "BONNIE'S PUH · UNDERGROUND" : cz === 'entrance' ? "BONNIE'S PUH" : inMall(act.x, act.z) ? MALL.name : inDealer(act.x, act.z) ? DEALER.name : inGasStation(act.x, act.z) ? GAS.name : inVillaDistrict(act.x, act.z) ? VD.name : act.x > 415 && (act.x > 524 || Math.abs(act.z) < 14) ? desertWhere(act.x, act.z) : act.x < BR.end - 1 ? 'PINE FOREST HIGHWAY' : (act.x < -419 && act.x > BR.end && Math.abs(act.z - CONN_Z) < 16) ? (act.x > -600 ? 'CONNECTOR HIGHWAY' : 'SUSPENSION BRIDGE') : (Math.abs(act.x) < 16 && act.z < -RING_IN && act.z > -RING_OUT) ? 'VILLA PARKWAY' : act.x < -BEACH_X0 ? (onPier ? 'SUNSET PIER' : act.x < SHORE_X ? 'OCEAN' : 'WEST BEACH') : dx < 15 && dz < 15 ? 'JUNCTION' : dx < dz ? `AVE ${COLS[ci]}` : `${rj + 1}${['ST', 'ND', 'RD'][rj] || 'TH'} ST`;
    locText = `${where} · ${compass}`;
    H.loc.textContent = locText;
    return { gear: Math.max(gear, 0), kmh };
  }

  /* ------------------------------------------------------------------ on foot / pedestrians / cockpit / prompt */
  function updateWalker(dt: number) {
    if (S.onFoot) {
      if (keys.KeyQ) walker.look(2.0 * dt, 0);
      if (keys.KeyE && !dealerZone && !villaZone && !rentalZone) walker.look(-2.0 * dt, 0);
      walker.update(dt, {
        f: !!(keys.KeyW || keys.ArrowUp), b: !!(keys.KeyS || keys.ArrowDown), l: !!(keys.KeyA || keys.ArrowLeft), r: !!(keys.KeyD || keys.ArrowRight),
        sprint: !!(keys.ShiftLeft || keys.ShiftRight), jump: !!keys.Space,
      }, walkEnv);
      act.x = walker.x; act.z = walker.z; act.yaw = walker.camYaw;
    } else {
      act.x = S.x; act.z = S.z; act.yaw = S.yaw;
    }
    // Bonnie's Puh: underground state, pickaxe pose, ore / particles
    cave.track(S.onFoot && S.mode === 'play', walker.x, walker.y, walker.z, walker.fpv ? walker.camYaw : walker.yaw, walker.fpv);
    cave.poseWalker(walker.human, walker.fpv);
    cave.update(dt, performance.now() / 1000);
  }
  function swingPick() {
    if (S.mode !== 'play' || !S.onFoot || bridge.paused) return;
    const r = cave.swing();
    if (r.started && r.faceYaw !== null) walker.yaw = r.faceYaw;
    else if (!r.started && r.msg) toast(r.msg);
  }
  cave.onMine = (e) => {
    if (e.hit) {
      sfx(audio, 'pick');
      setTimeout(() => sfx(audio, 'coin'), 110);
      ccPop(`+${e.reward} CC`);
    } else sfx(audio, 'clink');
    if (e.msg) toast(e.msg);
  };
  const pedCar = { x: 0, z: 0, yaw: 0, speed: 0, vx: 0, vz: 0 };
  function updatePeds(dt: number) {
    pedCar.x = S.x; pedCar.z = S.z; pedCar.yaw = S.yaw; pedCar.speed = S.speed; pedCar.vx = S.vx; pedCar.vz = S.vz;
    peds.update(dt, { focus: act, view: viewVec, sigT: S.sigT, playerCar: pedCar, cars: traffic.cars, walker: S.onFoot ? walker : null });
  }
  function gearOf(kmh: number) {
    return S.vf < -0.8 ? -1 : S.speed < 1 ? 0 : clamp(1 + Math.floor(kmh / spec.gearKmh), 1, 6);
  }
  function updateCockpit(dt: number) {
    if (!ride.cockpit.group.visible) return;
    const kmh = Math.round(Math.abs(S.vf) * 3.6), g = gearOf(kmh);
    const tgt = g > 0 ? 0.26 + 0.62 * clamp((kmh - (g - 1) * spec.gearKmh) / spec.gearKmh, 0, 1) + S.throttle * 0.07 : 0.14 + S.throttle * (g === 0 ? 0.4 : 0.25);
    S.rpm += (clamp(tgt, 0.12, 1) - S.rpm) * (1 - Math.exp(-dt * 9));
    ride.cockpit.update(dt, {
      kmh, rpm: S.rpm, gear: g === -1 ? 'R' : g === 0 ? 'N' : String(g), steerN: S.steerN, glow: ENV.glow,
      phase: ENV.phase.toUpperCase(), loc: locText.split(' · ')[0], heading: act.yaw,
      music: musicPlayer.syncView(), spectrum: (n, o) => musicPlayer.bars(n, o),
    });
  }
  /* ---- APEX MOTORS: desk / display cars (E) and the delivery bay */
  let dealerZone: DealerZone | null = null, dealerKey = '';
  function openDealer() {
    for (const k in keys) keys[k] = false;
    bridge.ui.openDealer?.();
  }
  function equipCar(id: string): boolean {
    const cid = id as CarId;
    if (S.mode !== 'play' || !(cid in CARS) || !garage.owns(cid)) return false;
    garage.setEquipped(cid);
    rentalId = null;
    recovery.reset();
    setRide(cid);
    const b = DEALER.bay;
    // hand the keys over: the car appears in the delivery bay, nose towards the avenue, and the driver is already inside
    Object.assign(S, { x: b.x, z: b.z, yaw: b.yaw, vx: 0, vz: 0, speed: 0, vf: 0, vl: 0, steer: 0, steerN: 0, grip: spec.grip, throttle: 0, parking: false, skid: 0, hs: 0, fuel: 100, fuelWarn: 0 });
    refuel.on = false;
    S.gy = city.groundH(b.x, b.z); S.pitch = 0;
    S.camYaw = S.yaw;
    walker.despawn();
    S.onFoot = false;
    dealerZone = null;
    toast(`${spec.name.toUpperCase()} · DELIVERED TO THE BAY · ${topKmh(cid)} KM/H TOP SPEED`);
    sfx(audio, 'coin');
    return true;
  }
  bridge.ui.equip = equipCar;
  /* ---- DUNES 4X4 RENTALS (E at the booth) */
  function deliverToHub(id: RideId) {
    setRide(id);
    const b = RENTAL_BAY;
    Object.assign(S, { x: b.x, z: b.z, yaw: b.yaw, vx: 0, vz: 0, speed: 0, vf: 0, vl: 0, steer: 0, steerN: 0, grip: spec.grip, throttle: 0, parking: false, skid: 0, hs: 0 });
    refuel.on = false;
    recovery.reset();
    S.gy = city.groundH(b.x, b.z); S.pitch = 0; S.camYaw = S.yaw;
    walker.despawn();
    S.onFoot = false;
  }
  function rentCar(id: string): { ok: boolean; msg: string } {
    if (S.mode !== 'play' || !isRental(id)) return { ok: false, msg: 'RENTAL DESK IS CLOSED' };
    const r = RENTALS[id];
    const fresh = rentalId !== id;
    if (fresh && !economy.spend(r.price, 'rental')) return { ok: false, msg: `NOT ENOUGH CC · ${r.short} COSTS ${r.price} CC` };
    rentalId = id;
    deliverToHub(id);
    S.fuel = 100; S.fuelWarn = 0;
    sfx(audio, 'coin');
    toast(`${fresh ? `−${r.price} CC · ` : ''}${r.short} READY · FULL TANK · HIT THE DUNES`);
    return { ok: true, msg: '' };
  }
  function returnCar() {
    if (S.mode !== 'play') return;
    rentalId = null;
    deliverToHub(garage.equipped);
    toast(`${spec.name.toUpperCase()} · BACK IN YOUR OWN CAR`);
  }
  bridge.ui.rent = rentCar;
  bridge.ui.returnCar = returnCar;
  bridge.ui.currentRental = () => rentalId;
  const recoveryCtx = (): RecoveryCtx => ({
    car: S, playing: S.mode === 'play', fourWD: isRental(spec.id), awd: spec.id === 'suv', keys, groundH: city.groundH,
    toast, clink: () => sfx(audio, 'clink'), coin: () => sfx(audio, 'coin'),
  });
  bridge.ui.recoveryKey = (code) => { if (S.mode === 'play' && !bridge.paused) recovery.key(code, recoveryCtx()); };
  cleanups.push(() => { bridge.ui.rent = bridge.ui.returnCar = bridge.ui.currentRental = bridge.ui.recoveryKey = null; recovery.reset(); });
  cleanups.push(() => { bridge.ui.equip = null; bridge.ui.openDealer = null; bridge.ui.spawnVilla = null; });
  /* ---- PALM GROVE VILLAS (E at a driveway / front gate), EDENFALL FUEL (E in a pump bay), spawn at an owned villa */
  let villaZone: VillaDef | null = null, gasBay = -1, actKey = '';
  function pressE() {
    if (refuel.on) return;
    if (S.onFoot && dealerZone) { openDealer(); return; }
    if (rentalZone) {
      for (const k in keys) keys[k] = false;
      bridge.ui.openRental?.();
      return;
    }
    if (villaZone) {
      for (const k in keys) keys[k] = false;
      bridge.ui.openVilla?.(villaZone.id);
      return;
    }
    if (!S.onFoot && gasBay >= 0) startRefuel();
  }
  function startRefuel() {
    if (S.speed > 1.2) { toast('STOP THE CAR IN THE PUMP BAY TO REFUEL'); return; }
    if (S.fuel >= 99.5) { toast('TANK ALREADY FULL'); return; }
    if (!economy.spend(GAS.price, 'fuel')) { sfx(audio, 'clink'); toast(`NOT ENOUGH CC · A FULL TANK COSTS ${GAS.price} CC`); return; }
    refuel.on = true; refuel.t = 0; refuel.from = S.fuel;
    S.parking = false;
    sfx(audio, 'coin');
    toast(`−${GAS.price} CC · REFUELING… ${GAS.seconds}s`);
  }
  /** fuel drains with speed + throttle; refuelling fills the tank linearly over GAS.seconds */
  function updateFuel(dt: number) {
    if (S.mode !== 'play') return;
    if (refuel.on) {
      refuel.t += dt;
      const u = clamp(refuel.t / GAS.seconds, 0, 1);
      S.fuel = lerp(refuel.from, 100, u);
      S.vx = S.vz = 0;
      if (u >= 1) { refuel.on = false; S.fuel = 100; S.fuelWarn = 0; sfx(audio, 'coin'); toast('TANK FULL · 100% · DRIVE SAFE'); }
      return;
    }
    if (S.onFoot) return;
    const rate = (S.speed > 0.5 ? 0.014 : 0.004) + S.throttle * 0.05 + (S.speed / spec.maxSpeed) * 0.1; // % per second
    S.fuel = Math.max(0, S.fuel - rate * dt);
    if (S.fuel > 30) S.fuelWarn = 0;
    else if (S.fuel <= 0 && S.fuelWarn < 2) { S.fuelWarn = 2; toast('OUT OF FUEL · WALK OR COAST TO EDENFALL FUEL (SEE MAP)'); }
    else if (S.fuel <= 20 && S.fuelWarn < 1) { S.fuelWarn = 1; toast('LOW FUEL · EDENFALL FUEL IS ON THE MAP'); }
  }
  /** M map -> "spawn at owned villa": the car appears on the villa's driveway pad, nose to the street */
  function spawnAtVilla(id: number): boolean {
    const d = VILLAS[id - 1];
    if (S.mode !== 'play' || !d || !villaStore.owns(id)) return false;
    const p = d.spawn;
    refuel.on = false;
    recovery.reset();
    Object.assign(S, { x: p.x, z: p.z, yaw: p.yaw, vx: 0, vz: 0, speed: 0, vf: 0, vl: 0, steer: 0, steerN: 0, grip: spec.grip, throttle: 0, parking: false, skid: 0, hs: 0 });
    S.gy = city.groundH(p.x, p.z); S.pitch = 0;
    S.camYaw = S.yaw;
    walker.despawn();
    S.onFoot = false;
    dealerZone = null; villaZone = null; actKey = '';
    sfx(audio, 'coin');
    toast(`WELCOME HOME · ${villaTag(id)} · PALM GROVE VILLAS`);
    return true;
  }
  bridge.ui.spawnVilla = spawnAtVilla;
  function updateActPrompt() {
    villaZone = S.mode === 'play' ? city.villas.zoneAt(act.x, act.z, S.onFoot) : null;
    gasBay = S.mode === 'play' && !S.onFoot ? city.gas.bayAt(S.x, S.z) : -1;
    const dBay = S.mode === 'play' && !S.onFoot ? desert.fuelBayAt(S.x, S.z) : -1;
    if (gasBay < 0 && dBay >= 0) gasBay = 100 + dBay; // the DESERT STOP pumps work exactly like EDENFALL FUEL
    const atStop = S.mode === 'play' && !S.onFoot && inRestStop(S.x, S.z), fuelName = atStop ? 'DESERT STOP' : GAS.name;
    const nearGas = S.mode === 'play' && !S.onFoot && (inGasStation(S.x, S.z) || atStop);
    let key = '', html = '', edge = 'rgba(45,212,191,.6)', glow = 'rgba(45,212,191,.35)';
    const E = '<b style="color:#fbbf24">[E]</b>';
    rentalZone = S.mode === 'play' && nearRentalBooth(act.x, act.z) && !recovery.holds;
    if (rentalZone) {
      key = 'rental';
      html = `Press ${E} · <b style="color:#fdba74">DUNES 4X4 RENTALS</b> · 65 – 85 CC`;
      edge = 'rgba(251,146,60,.7)'; glow = 'rgba(249,115,22,.38)';
    } else if (villaZone) {
      const owned = villaStore.owns(villaZone.id);
      key = `v${villaZone.id}${owned ? 'o' : ''}`;
      html = owned
        ? `${villaTag(villaZone.id)} · <b style="color:#fbbf24">OWNED</b> · Press ${E} for details`
        : `Press ${E} · Buy ${villaTag(villaZone.id)} · <b style="color:#ff7ac8">${VILLA_PRICE} CC</b>`;
      if (owned) { edge = 'rgba(251,191,36,.6)'; glow = 'rgba(251,191,36,.3)'; }
    } else if (refuel.on) {
      key = '';
    } else if (gasBay >= 0) {
      const full = S.fuel >= 99.5, still = S.speed < 1.2;
      key = full ? 'gfull' : still ? 'gok' : 'gmove';
      html = full ? fuelName + ' · <b style="color:#6ee7b7">TANK FULL</b>'
        : still ? `Press ${E} · Refuel · <b style="color:#ff7ac8">20 CC</b> — FULL TANK`
        : fuelName + ' · <b style="color:#fcd34d">STOP</b> IN THE BAY TO REFUEL';
      edge = 'rgba(52,211,153,.7)'; glow = 'rgba(16,185,129,.38)';
    } else if (nearGas) {
      key = 'gnear';
      html = fuelName + ' · pull into a <b style="color:#6ee7b7">PUMP BAY</b> · 20 CC — FULL TANK';
      edge = 'rgba(52,211,153,.5)'; glow = 'rgba(16,185,129,.25)';
    } else if (S.mode === 'play' && S.onFoot && inDesert(walker.x, walker.z)) {
      const G = '<b style="color:#fb923c">[G]</b>', nd = dcamps.nearest(walker.x, walker.z, CAMP_NEAR);
      if (nd >= 0) { key = 'dpk' + dcamps.list.length; html = `Press ${G} to Pack Up Desert Camp · <b style="color:#fcd34d">${dcamps.list.length}/${MAX_DESERT_CAMPS}</b>`; }
      else if (dcamps.nearMain(walker.x, walker.z, 58)) { key = 'dmain'; html = 'AL BADAYER DESERT CAMP · <b style="color:#fcd34d">warm up by the bonfire</b>'; }
      else if (dcamps.list.length >= MAX_DESERT_CAMPS) { key = 'dfull'; html = `${MAX_DESERT_CAMPS}/${MAX_DESERT_CAMPS} desert camps · walk to a camp &amp; press ${G} to pack it up`; }
      else { key = 'dcmp'; html = `Press ${G} to Set Up Gulf Desert Camp`; }
      edge = 'rgba(251,146,60,.7)'; glow = 'rgba(249,115,22,.38)';
    } else if (S.mode === 'play' && S.onFoot && inWild(walker.x, walker.z)) {
      const G = '<b style="color:#fb923c">[G]</b>', near = camps.nearest(walker.x, walker.z, CAMP_NEAR);
      if (near >= 0) { key = 'cpk' + camps.list.length; html = `Press ${G} to Pack Up Camp · <b style="color:#fcd34d">${camps.list.length}/${MAX_CAMPS}</b>`; }
      else if (camps.list.length >= MAX_CAMPS) { key = 'cfull'; html = `${MAX_CAMPS}/${MAX_CAMPS} camps · walk to a camp &amp; press ${G} to pack it up`; }
      else { key = 'cmp'; html = `Press ${G} to Pitch Camp &amp; Light Fire`; }
      edge = 'rgba(251,146,60,.7)'; glow = 'rgba(249,115,22,.38)';
    }
    if (key !== actKey) {
      actKey = key;
      if (key) { H.act.innerHTML = '<span>' + html + '</span>'; H.act.style.borderColor = edge; H.act.style.boxShadow = `0 0 22px ${glow}`; }
      H.act.style.opacity = key ? '1' : '0';
      H.act.style.transform = key ? 'translate(-50%,0)' : 'translate(-50%,8px)';
    }
  }
  function updatePrompt() {
    updateActPrompt();
    // dealership interaction zone (only while walking)
    dealerZone = S.mode === 'play' && S.onFoot ? city.dealer.zoneAt(walker.x, walker.z) : null;
    const dk = dealerZone ? (dealerZone.kind === 'desk' ? 'desk' : dealerZone.car) : '';
    if (dk !== dealerKey) {
      dealerKey = dk ?? '';
      if (dealerZone) {
        const c = dealerZone.car ? CARS[dealerZone.car] : null;
        H.deal.innerHTML = '<span>' + (c
          ? `Press <b style="color:#ffb020">[E]</b> · ${c.name} · <b style="color:#ff7ac8">${c.price} CC</b>`
          : 'Press <b style="color:#ffb020">[E]</b> · Talk to the owner · <b style="color:#ff7ac8">APEX MOTORS</b>') + '</span>';
      }
      H.deal.style.opacity = dealerZone ? '1' : '0';
      H.deal.style.transform = dealerZone ? 'translate(-50%,0)' : 'translate(-50%,8px)';
    }
    const on = S.mode === 'play' && S.onFoot && doorDist() < 3.0 && !dealerZone;
    if (on !== promptOn) {
      promptOn = on;
      promptEl.style.opacity = on ? '1' : '0';
      promptEl.style.transform = on ? 'translate(-50%,0)' : 'translate(-50%,8px)';
    }
    if (renderer.domElement.style.cursor !== (S.onFoot ? 'grab' : 'default') && dragId < 0) renderer.domElement.style.cursor = S.onFoot ? 'grab' : 'default';
  }

  /* ------------------------------------------------------------------ stuck / tow, rental 4x4 animation, Abu Fanous */
  function updateRecovery(dt: number) {
    recovery.update(dt, recoveryCtx());
    player.position.y -= recovery.sink;
    player.rotation.x += recovery.sink * 0.22;
    player.rotation.z += recovery.wobble;
    const r = ride.rental;
    if (r) {
      const spin = recovery.isStuck ? S.throttle * 14 : S.vf / r.wheelR;
      for (const w of r.wheels) w.rotation.x -= spin * dt;
      r.whips.update(clamp(-S.vl * 0.04 + S.steerN * S.speed * 0.004, -0.6, 0.6), 0.06 + clamp(S.vf * 0.011, -0.3, 0.6), performance.now() / 1000);
    }
  }
  function abuBanner(text: string) {
    const d = document.createElement('div');
    d.className = 'pop';
    d.style.cssText = 'color:#ffd36b;font-size:24px;white-space:nowrap;animation-duration:3.5s;text-shadow:0 0 16px #ff9d00,0 0 34px #ff7a00';
    d.textContent = text;
    $('centerPops').appendChild(d);
    setTimeout(() => d.remove(), 3500);
  }
  function updateDunes(dt: number) {
    rentalHub.update(act.x, act.z, ENV.lamp, performance.now() / 1000);
    const ev = abu.update(dt, { hour: mod(time.t, 1) * 24, px: act.x, pz: act.z, pSpeed: S.onFoot ? walker.speed : S.speed, playing: S.mode === 'play', groundH: city.groundH });
    if (ev?.type === 'sighted') toast('A LANTERN GLIDES OVER THE DUNES… DO YOU DARE FOLLOW?');
    else if (ev?.type === 'vanished') {
      sfx(audio, 'coin');
      if (ev.reward) { economy.earn(ev.reward, 'abuFanous'); abuBanner(`DESERT LEGEND: ABU FANOUS (+${ev.reward} CC)`); }
      else abuBanner('ABU FANOUS VANISHES INTO THE NIGHT…');
    }
  }

  /* ------------------------------------------------------------------ main loop */
  traffic.reset(S);
  let last = performance.now();
  let raf = 0;
  const frame = (now: number) => {
    const dt = Math.max(0, Math.min(0.05, (now - last) / 1000)); // (the first rAF timestamp can precede `last`)
    last = now;
    if (bridge.paused) {
      // full-screen map is open: freeze the simulation, keep rendering the (static) scene
      for (const k in keys) keys[k] = false;
      renderer.shadowMap.needsUpdate = false;
      composer.render();
      raf = requestAnimationFrame(frame);
      return;
    }
    S.sigT += dt;
    updateTime(dt);
    applyEnvironment();
    applyCaveLight();
    city.setSignals(signalState(S.sigT).ns, signalState(S.sigT).ew);
    updatePlayer(dt);
    updateRecovery(dt);
    updateFuel(dt);
    updateEffects(dt);
    updateWalker(dt);
    updatePeds(dt);
    updateTraffic(dt);
    updateWorld();
    updateDunes(dt);
    updateCamera(dt);
    updateCockpit(dt);
    updatePrompt();
    bridge.player.x = act.x; bridge.player.z = act.z; bridge.player.yaw = act.yaw;
    bridge.player.speed = S.onFoot ? walker.speed : S.speed; bridge.player.onFoot = S.onFoot;
    bridge.car.x = S.x; bridge.car.z = S.z; bridge.car.yaw = S.yaw;
    if (S.mode === 'play' && Math.floor(now / 2000) !== Math.floor((now - dt * 1000) / 2000)) saveBest();
    const info = updateHUD(dt);
    if (info)
      updateAudio(audio, {
        throttle: S.throttle, gear: info.gear, kmh: info.kmh, playing: S.mode === 'play' && !S.onFoot,
        speed: S.speed, maxSpeed: spec.maxSpeed, skid: Math.max(S.skid, driftAmt * 0.9), gearKmh: spec.gearKmh, voice: spec.engine,
      });
    headlights.update(player, (ride.model.userData.lamps as LampMount | undefined) ?? DEFAULT_LAMPS, S.onFoot ? ENV.head * (1 - cave.state.light) : ENV.head, !S.onFoot && S.camMode === 2);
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
    skids.dispose(); smoke.dispose(); dust.dispose(); spray.dispose(); camps.clear();
    sandPlume.dispose(); sandGrain.dispose(); dcamps.dispose(); desert.terrain.dispose();
    musicPlayer.detach();
    audio?.ctx.close().catch(() => null);
    composer.dispose();
    ibl.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  };
}
