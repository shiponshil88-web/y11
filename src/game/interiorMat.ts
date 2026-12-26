import * as THREE from 'three';

/**
 * Skyscraper curtain wall with TRUE PARALLAX INTERIOR MAPPING.
 * Each window looks into a virtual box room: the view ray is taken into the facade's tangent space and intersected
 * with the room box (ceiling / floor / side walls / back wall) plus two furniture planes. Rooms span 1-3 window bays,
 * have their own depth, lamp colour and on/off state. The pane itself is reflective dark-tinted glass (#070b14 frame)
 * that mirrors the dynamic sky IBL.
 *
 * Geometry needs: position, normal, uv (8 window cells per uv unit) and a per-building float `aSeed`.
 * `emissiveIntensity` drives how strongly the rooms are lit (near 0 by day, > 1 at night).
 */
export interface InteriorStyle { glass: string; lit: number }

const PARS = /* glsl */ `
  uniform float uLitFrac; uniform vec3 uGlass;
  varying vec3 vFW; varying vec3 vFN; varying vec2 vFUv; varying float vSeed;
  float ih(vec3 p){ p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
  float ibox(vec2 p, vec2 a, vec2 b){ vec2 s = step(a, p) * step(p, b); return s.x * s.y; }
`;

const MAIN = /* glsl */ `
  vec3 fN = normalize(vFN);
  float isWall = 1.0 - step(0.5, abs(fN.y));
  vec2 cellUv = vFUv * 8.0;
  vec2 cid = floor(cellUv), cf = fract(cellUv);
  vec2 cw = fwidth(cellUv) + 1e-5;
  float farK = smoothstep(0.22, 0.75, max(cw.x, cw.y));
  // pane mask: thin mullions + a spandrel band under every window
  float winSharp = smoothstep(0.035 - cw.x, 0.035 + cw.x, cf.x) * (1.0 - smoothstep(0.965 - cw.x, 0.965 + cw.x, cf.x))
                 * smoothstep(0.14 - cw.y, 0.14 + cw.y, cf.y) * (1.0 - smoothstep(0.955 - cw.y, 0.955 + cw.y, cf.y));
  float win = mix(winSharp, 0.76, farK) * isWall;

  // ---- which room is behind this pane
  float seed = floor(vSeed * 997.0);
  float span = 1.0 + floor(ih(vec3(cid.y, seed, 3.0)) * 2.999);
  float shift = floor(ih(vec3(cid.y, seed, 7.0)) * span);
  float rx = cid.x + shift;
  float room = floor(rx / span);
  float lx = (mod(rx, span) + cf.x) / span;
  vec3 key = vec3(room, cid.y, seed);
  float h1 = ih(key + 0.17), h2 = ih(key + 11.3), h3 = ih(key + 23.9), h4 = ih(key + 41.2);
  float floorLit = ih(vec3(cid.y, seed, 19.0));
  float lit = step(h1, uLitFrac * (0.45 + 1.1 * floorLit));
  vec3 lamp = h2 < 0.5 ? mix(vec3(0.55, 0.74, 1.0), vec3(0.85, 0.93, 1.0), h3) : mix(vec3(1.0, 0.54, 0.2), vec3(1.0, 0.8, 0.5), h3);
  float power = lit > 0.5 ? 0.55 + 0.65 * h4 : 0.05;

  // ---- ray / box intersection in the facade's tangent space
  vec3 vd = normalize(vFW - cameraPosition);
  vec3 tanX = normalize(vec3(fN.z, 0.0, -fN.x) + vec3(1e-5, 0.0, 0.0));
  float depth = 3.2 + 3.6 * h3;
  float roomW = 3.0 * span;
  vec3 rd = vec3(dot(vd, tanX) / roomW, vd.y / 3.6, max(-dot(vd, fN), 0.02) / depth);
  rd.x = abs(rd.x) < 1e-5 ? 1e-5 : rd.x;
  rd.y = abs(rd.y) < 1e-5 ? 1e-5 : rd.y;
  vec3 ro = vec3(lx, cf.y, 0.0);
  vec3 tp = (step(vec3(0.0), rd) - ro) / rd;
  float tHit = min(min(tp.x, tp.y), tp.z);
  vec3 p = ro + rd * tHit;
  vec3 roomCol;
  if (tHit == tp.z) {
    // back wall: painted wall, door, shelving or a framed screen
    roomCol = mix(vec3(0.62, 0.55, 0.47), vec3(0.42, 0.5, 0.6), h4) * (0.55 + 0.5 * p.y);
    float mx = p.x * span;
    float doorX = 0.12 + 0.6 * h2;
    roomCol *= 1.0 - 0.65 * ibox(vec2(fract(mx), p.y), vec2(doorX, 0.0), vec2(doorX + 0.22, 0.68));
    float shelf = ibox(vec2(fract(mx + 0.47), p.y), vec2(0.08, 0.12), vec2(0.44, 0.66));
    roomCol *= 1.0 - shelf * step(0.4, h4) * (0.35 + 0.4 * step(0.5, fract(p.y * 11.0)));
    roomCol += vec3(0.15, 0.45, 0.8) * ibox(vec2(fract(mx + 0.13), p.y), vec2(0.55, 0.45), vec2(0.85, 0.68)) * step(0.72, h2) * lit;
  } else if (tHit == tp.y) {
    if (rd.y > 0.0) { // lit ceiling with recessed light panels
      roomCol = vec3(0.42, 0.42, 0.44);
      float panel = ibox(vec2(fract(p.x * span * 1.5), fract(p.z * 2.5)), vec2(0.2, 0.3), vec2(0.8, 0.62));
      roomCol += panel * lit * 1.5;
    } else { // floor / carpet
      roomCol = mix(vec3(0.17, 0.11, 0.08), vec3(0.09, 0.11, 0.15), h2) * (1.25 - 0.5 * p.z);
    }
  } else {
    roomCol = mix(vec3(0.5, 0.44, 0.38), vec3(0.34, 0.4, 0.48), h4) * (0.42 + 0.5 * p.y) * (1.0 - 0.3 * p.z);
  }
  // soft corner occlusion
  roomCol *= 0.72 + 0.28 * smoothstep(0.0, 0.16, min(p.y, 1.0 - p.y) + 0.04);

  // ---- furniture silhouettes on two depth planes (desks, monitors, chairs, people, plants)
  for (int k = 1; k >= 0; k--) {
    float zf = k == 0 ? 0.34 : 0.68;
    float t = zf / rd.z;
    if (t < tHit) {
      vec3 q = ro + rd * t;
      float u = q.x * span * 1.6 + h2 * 3.0 + float(k) * 0.5;
      float slot = floor(u), su = fract(u);
      float kind = ih(vec3(slot, cid.y + float(k) * 13.0, seed + room));
      float desk = ibox(vec2(su, q.y), vec2(0.08, 0.2), vec2(0.92, 0.245)) + ibox(vec2(su, q.y), vec2(0.12, 0.0), vec2(0.17, 0.2)) + ibox(vec2(su, q.y), vec2(0.83, 0.0), vec2(0.88, 0.2));
      float mon = ibox(vec2(su, q.y), vec2(0.34, 0.27), vec2(0.66, 0.41));
      float m = 0.0;
      if (kind < 0.55) m = max(desk, mon);
      else if (kind < 0.7) m = max(step(length((vec2(su, q.y) - vec2(0.5, 0.47)) / vec2(0.1, 0.075)), 1.0), ibox(vec2(su, q.y), vec2(0.36, 0.0), vec2(0.64, 0.39)));
      else if (kind < 0.8) m = max(step(length((vec2(su, q.y) - vec2(0.5, 0.36)) / vec2(0.2, 0.17)), 1.0), ibox(vec2(su, q.y), vec2(0.42, 0.0), vec2(0.58, 0.19)));
      if (m > 0.5) {
        roomCol = vec3(0.028, 0.026, 0.03);
        if (kind < 0.55 && mon > 0.5 && lit > 0.5 && k == 1) roomCol = vec3(0.12, 0.36, 0.55);
        tHit = t;
      }
    }
  }
  roomCol *= lamp * power;
  // blinds pulled part-way down in some rooms (drawn on the glass plane)
  float blindH = ih(key + 77.0);
  if (blindH < 0.2 && cf.y > 0.95 - blindH * 3.2) roomCol = lamp * power * (0.32 + 0.14 * step(0.5, fract(cf.y * 22.0)));
  // distant windows collapse to their average colour (no shimmer)
  roomCol = mix(roomCol, lamp * power * 0.46, farK);

  float cosV = clamp(dot(-vd, fN), 0.0, 1.0);
  float fres = pow(1.0 - cosV, 3.0);
  vec3 interior = roomCol * win * (1.0 - 0.75 * fres);
  // dark frame / spandrel vs tinted reflective glass
  float paneTint = 0.82 + 0.36 * ih(vec3(cid, seed + 5.0));
  diffuseColor.rgb = mix(vec3(0.0023, 0.0033, 0.0070), uGlass * paneTint, win);
  diffuseColor.rgb = mix(vec3(0.022, 0.024, 0.03), diffuseColor.rgb, isWall);
`;

export function makeInteriorMaterial(style: InteriorStyle, env: THREE.Texture | null): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.1, metalness: 0.8, envMap: env, envMapIntensity: 1.1,
  });
  const uniforms = { uLitFrac: { value: style.lit }, uGlass: { value: new THREE.Color(style.glass) } };
  mat.customProgramCacheKey = () => 'parallax-interior-v1';
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float aSeed;\nvarying vec3 vFW; varying vec3 vFN; varying vec2 vFUv; varying float vSeed;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFW = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvFN = normalize(mat3(modelMatrix) * objectNormal);\nvFUv = uv;\nvSeed = aSeed;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>' + PARS)
      .replace('#include <map_fragment>', MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.55, 0.07, win);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = mix(0.15, 0.9, win);')
      .replace('#include <emissivemap_fragment>', `
        // totalEmissiveRadiance arrives as white * emissiveIntensity
        totalEmissiveRadiance = interior * (0.1 + totalEmissiveRadiance.r * 0.9);
      `);
  };
  return mat;
}
