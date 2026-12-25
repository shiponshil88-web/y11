import * as THREE from 'three';

/**
 * Cinematic colour-grading pass (runs in linear HDR just before ACES tone-mapping in the OutputPass).
 *  - deep, cool, slightly teal shadows
 *  - warm golden highlights (sun-lit surfaces)
 *  - gentle S-curve contrast around mid-grey, a touch of saturation
 *  - soft vignette
 * One full-screen triangle, no extra render targets.
 */
export const GradeShader = {
  name: 'CinematicGrade',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    contrast: { value: 1.1 },
    saturation: { value: 1.07 },
    shadowTint: { value: new THREE.Vector3(0.9, 0.99, 1.14) },
    highlightTint: { value: new THREE.Vector3(1.1, 1.01, 0.84) },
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
    uniform float vignette;
    varying vec2 vUv;
    void main() {
      vec4 tex = texture2D(tDiffuse, vUv);
      vec3 c = max(tex.rgb, vec3(0.0));
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      // split-toning
      float sh = 1.0 - smoothstep(0.0, 0.32, l);
      float hi = smoothstep(0.45, 1.8, l);
      c *= mix(vec3(1.0), shadowTint, sh * 0.85);
      c *= mix(vec3(1.0), highlightTint, hi * 0.8);
      // rich contrast around linear mid-grey (0.18), hue preserving
      float l2 = max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4);
      float lc = 0.18 * pow(l2 / 0.18, contrast);
      c *= lc / l2;
      // saturation
      float g = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(g), c, saturation);
      // vignette
      vec2 q = vUv - 0.5;
      c *= 1.0 - vignette * smoothstep(0.25, 0.85, dot(q, q) * 2.2);
      gl_FragColor = vec4(c, tex.a);
    }
  `,
};
