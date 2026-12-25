/**
 * Deterministic lattice noise + FBM (fractional Brownian motion) helpers shared by the terrain height function,
 * the mountain massif, the vertex-colour biome blend and the procedural texture generators.
 */
export const hash2 = (ix: number, iz: number) => {
  let h = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** smooth value noise, 0..1 */
export function vnoise(x: number, z: number): number {
  const ix = Math.floor(x), iz = Math.floor(z), fx = x - ix, fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
  const a = hash2(ix, iz), b = hash2(ix + 1, iz), c = hash2(ix, iz + 1), d = hash2(ix + 1, iz + 1);
  const t0 = a + (b - a) * ux, t1 = c + (d - c) * ux;
  return t0 + (t1 - t0) * uz;
}

const RC = 0.8, RS = 0.6; // per-octave domain rotation hides the square lattice

/** FBM: `oct` octaves of rotated value noise, lacunarity ~2.03, normalised to 0..1 (mean ~0.5) */
export function fbm(x: number, z: number, oct = 5, gain = 0.5): number {
  let a = 0.5, sum = 0, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += a * vnoise(x, z);
    norm += a;
    const nx = (x * RC - z * RS) * 2.03 + 17.3, nz = (x * RS + z * RC) * 2.03 - 9.1;
    x = nx; z = nz; a *= gain;
  }
  return sum / norm;
}

/** ridged multifractal: sharp crests and creases (0..1, mean ~0.3) - the backbone of the craggy ridges */
export function ridged(x: number, z: number, oct = 5, gain = 0.5): number {
  let a = 0.5, sum = 0, norm = 0, w = 1;
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(vnoise(x, z) * 2 - 1);
    n *= n;
    sum += n * a * w;
    norm += a;
    w = Math.min(1, Math.max(0, n * 2));
    const nx = (x * RC - z * RS) * 2.07 + 5.7, nz = (x * RS + z * RC) * 2.07 + 31.9;
    x = nx; z = nz; a *= gain;
  }
  return sum / norm;
}
