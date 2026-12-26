import * as THREE from 'three';

/**
 * Cinematic colour-grading pass (runs in linear HDR just before ACES tone-mapping in the OutputPass).
 *  - deep, cool, slightly teal shadows (with a tiny blue lift so night never crushes to pure black)
 *  - warm golden highlights, pushed further during golden hour
 *  - rich S-curve contrast around mid-grey, a touch of saturation
 *  - soft vignette
 * One full-screen triangle, no extra render targets.
 */
export const GradeShader = {
  name: 'CinematicGrade',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    contrast: { value: 1.13 },
    saturation: { value: 1.11 },
    shadowTint: { value: new THREE.Vector3(0.84, 0.98, 1.2) },
    highlightTint: { value: new THREE.Vector3(1.13, 1.02, 0.83) },
    golden: { value: 0 },
    vignette: { value: 0.16 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float contrast;
    uniform float saturation;
    uniform vec3 shadowTint;
    uniform vec3 highlightTint;
    uniform float golden;
    uniform float vignette;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = max(tex.rgb, vec3(0.0));
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // split-toning
      float sh = 1.0 - smoothstep(0.0, 0.3, l);
      float hi = smoothstep(0.35, 1.5, l);
      c *= mix(vec3(1.0), shadowTint, sh * 0.85);
      c *= mix(vec3(1.0), highlightTint, hi * 0.8);
      c *= mix(vec3(1.0), vec3(1.12, 0.99, 0.86), golden * smoothstep(0.06, 0.6, l));
      // rich contrast around linear mid-grey (0.18), hue preserving
      float l2 = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
      float lc = 0.18 * pow(l2 / 0.18, contrast);
      c *= lc / l2;
      // saturation
      float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = max(mix(vec3(g), c, saturation), vec3(0.0));
      c += vec3(0.0006, 0.0011, 0.0028) * (1.0 - smoothstep(0.0, 0.1, g));
      // vignette
      vec2 q = vUv - 0.5;
      c *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
      gl_FragColor = vec4(c, tex.a);
    }
  `,
};
