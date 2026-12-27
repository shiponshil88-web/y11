import * as THREE from 'three';

/**
 * The player's headlights: two real SpotLights (no shadow maps) plus very faint, gradient-faded air cones.
 * The only SpotLights in the game; AI traffic just has emissive lenses.
 *
 * The rig lives in the scene (not inside the car model) and stays `visible` with intensity 0 by day, so the
 * light count never changes and no material ever has to recompile when headlights switch on or the car blinks.
 */

/** where a car model's lamps sit, in car-local metres (the car faces -z) */
export interface LampMount { x: number; y: number; z: number }
export const DEFAULT_LAMPS: LampMount = { x: 0.62, y: 0.68, z: -2.22 };

const INTENSITY = 4.5;
/** three.js lights are physical (candela) and the asphalt is near-black: this calibrates the 4.5 rig to the scene's exposure */
const CANDELA = 150;
const CONE_LEN = 35;
const CONE_OPACITY = 0.06; // per lamp: the two overlapping cones stay <= 0.12 at the source

function coneMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uOpacity: { value: 0 }, uLampY: { value: DEFAULT_LAMPS.y } },
    vertexShader: /* glsl */ `
      uniform float uLampY;
      varying float vS; varying float vGround; varying vec3 vN; varying vec3 vV;
      void main() {
        vS = -position.z;                 // metres ahead of the lamp
        vGround = position.y + uLampY;    // height above the road, car space
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalMatrix * normal;
        vV = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vS; varying float vGround; varying vec3 vN; varying vec3 vV;
      void main() {
        float fall = 1.0 - clamp(vS / ${CONE_LEN.toFixed(1)}, 0.0, 1.0);
        float soft = pow(abs(dot(normalize(vN), normalize(vV))), 2.5);      // no hard silhouette
        float ground = smoothstep(0.02, 0.6, vGround);                      // no hard line on the road
        float near = smoothstep(0.0, 1.2, vS) * smoothstep(1.0, 5.0, length(vV));
        float a = uOpacity * fall * fall * soft * ground * near;
        gl_FragColor = vec4(1.0, 0.92, 0.79, a);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false,
  });
}

export class HeadlightRig {
  private lights: THREE.SpotLight[] = [];
  private cones = new THREE.Group();
  private mat = coneMaterial();
  private tmp = new THREE.Vector3();

  constructor(scene: THREE.Scene) {
    // open cone along -z, dipping slightly towards the road
    const geo = new THREE.CylinderGeometry(0.07, 3.2, CONE_LEN, 24, 12, true);
    geo.translate(0, -CONE_LEN / 2, 0); // apex at the origin
    geo.rotateX(Math.PI / 2);           // -y -> -z
    geo.scale(1, 0.45, 1);              // flattened, like a low-beam pattern
    geo.rotateX(-0.012);
    for (const s of [-1, 1]) {
      const light = new THREE.SpotLight(0xfff1dc, 0, 150, 0.56, 0.88, 2.0);
      light.name = s < 0 ? 'headlightL' : 'headlightR';
      light.castShadow = false;
      scene.add(light, light.target);
      this.lights.push(light);
      const cone = new THREE.Mesh(geo, this.mat);
      cone.renderOrder = 9;
      cone.frustumCulled = false;
      this.cones.add(cone);
    }
    this.cones.visible = false;
    scene.add(this.cones);
  }

  /** `level` is the environment's lamp value: 0.2 by day, 1.7 at sunset, 3.5 at night */
  update(car: THREE.Object3D, mount: LampMount, level: number, cockpit: boolean) {
    const on = THREE.MathUtils.smoothstep(level, 0.45, 1.6);
    car.updateMatrixWorld(true);
    this.lights.forEach((light, i) => {
      const x = (i ? 1 : -1) * mount.x;
      light.intensity = INTENSITY * CANDELA * on;
      car.localToWorld(light.position.set(x, mount.y, mount.z - 0.12));
      car.localToWorld(light.target.position.copy(this.tmp.set(x * 1.15, 0.05, mount.z - 38)));
      this.cones.children[i].position.set(x, mount.y, mount.z - 0.08);
    });
    this.cones.visible = on > 0.01;
    this.cones.position.copy(car.position);
    this.cones.quaternion.copy(car.quaternion);
    this.mat.uniforms.uLampY.value = mount.y;
    this.mat.uniforms.uOpacity.value = CONE_OPACITY * on * (cockpit ? 0.45 : 1);
  }
}
