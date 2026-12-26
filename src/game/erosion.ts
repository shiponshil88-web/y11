import { mulberry32 } from './math';

/**
 * Particle-based HYDRAULIC + THERMAL erosion on a regular height grid (pure maths, runs once at load).
 * Returns the height DELTA (eroded - original) as a bilinear sampler, so the analytic terrain function, the render
 * mesh, vegetation and car physics all see exactly the same gullies, ridges and alluvial fans.
 */
export function erodeRegion(
  x0: number, z0: number, x1: number, z1: number, cell: number,
  heightFn: (x: number, z: number) => number,
  maskFn: (x: number, z: number) => number,
): (x: number, z: number) => number {
  const nx = Math.ceil((x1 - x0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1, N = nx * nz;
  const orig = new Float32Array(N);
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) orig[j * nx + i] = heightFn(x0 + i * cell, z0 + j * cell);
  const h = orig.slice();
  const rnd = mulberry32(8080);

  /* ---- erosion brush (radius 2 cells, linear falloff) */
  const brush: { o: number; w: number }[] = [];
  let sum = 0;
  for (let dy = -2; dy <= 2; dy++)
    for (let dx = -2; dx <= 2; dx++) {
      const w = 1 - Math.hypot(dx, dy) / 2.4;
      if (w > 0) { brush.push({ o: dy * nx + dx, w }); sum += w; }
    }
  brush.forEach((b) => (b.w /= sum));

  /* ---- hydraulic: rain droplets pick up sediment where they accelerate and drop it where they slow */
  const DROPS = 30000, LIFE = 42;
  for (let d = 0; d < DROPS; d++) {
    let px = 2 + rnd() * (nx - 5), py = 2 + rnd() * (nz - 5);
    let dx = 0, dy = 0, speed = 1, water = 1, sed = 0;
    for (let life = 0; life < LIFE; life++) {
      const ix = px | 0, iy = py | 0, u = px - ix, v = py - iy, k = iy * nx + ix;
      const a = h[k], b = h[k + 1], c = h[k + nx], e = h[k + nx + 1];
      const gx = (b - a) * (1 - v) + (e - c) * v, gy = (c - a) * (1 - u) + (e - b) * u;
      const old = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + e * u * v;
      dx = dx * 0.08 - gx * 0.92; dy = dy * 0.08 - gy * 0.92;
      const len = Math.hypot(dx, dy);
      if (len < 1e-6) break;
      dx /= len; dy /= len; px += dx; py += dy;
      if (px < 2 || py < 2 || px >= nx - 3 || py >= nz - 3) break;
      const jx = px | 0, jy = py | 0, s = px - jx, t = py - jy, m = jy * nx + jx;
      const now = h[m] * (1 - s) * (1 - t) + h[m + 1] * s * (1 - t) + h[m + nx] * (1 - s) * t + h[m + nx + 1] * s * t;
      const dh = now - old;
      const cap = Math.max(-dh, 0.05) * speed * water * 0.7;
      if (sed > cap || dh > 0) {
        const amt = dh > 0 ? Math.min(dh, sed) : Math.min((sed - cap) * 0.2, 0.3);
        sed -= amt;
        h[k] += amt * (1 - u) * (1 - v); h[k + 1] += amt * u * (1 - v); h[k + nx] += amt * (1 - u) * v; h[k + nx + 1] += amt * u * v;
      } else {
        const amt = Math.min((cap - sed) * 0.1, -dh * 0.5, 0.16); // per-step limit: steep faces gully instead of collapsing
        for (const br of brush) h[k + br.o] -= amt * br.w;
        sed += amt;
      }
      speed = Math.sqrt(Math.max(0.1, speed * speed - dh * 0.8));
      if (speed > 4) speed = 4;
      water *= 0.975;
    }
  }

  /* ---- thermal: material above the talus angle slumps downhill (scree fans under the cliffs) */
  const talus = cell * 1.05;
  const nb = [1, -1, nx, -nx];
  for (let it = 0; it < 10; it++)
    for (let j = 1; j < nz - 1; j++)
      for (let i = 1; i < nx - 1; i++) {
        const k = j * nx + i;
        let best = 0, bo = 0;
        for (const o of nb) { const diff = h[k] - h[k + o]; if (diff > best) { best = diff; bo = o; } }
        if (best > talus) { const m = (best - talus) * 0.25; h[k] -= m; h[k + bo] += m; }
      }

  /* ---- delta, lightly filtered to remove single-cell pits, masked to the massif */
  const raw = new Float32Array(N);
  for (let k = 0; k < N; k++) raw[k] = h[k] - orig[k];
  const delta = new Float32Array(N);
  for (let j = 1; j < nz - 1; j++)
    for (let i = 1; i < nx - 1; i++) {
      const k = j * nx + i;
      const v = raw[k] * 0.6 + (raw[k - 1] + raw[k + 1] + raw[k - nx] + raw[k + nx]) * 0.1;
      const edge = Math.min(1, Math.min(i, j, nx - 1 - i, nz - 1 - j) / 6);
      delta[k] = Math.max(-7, Math.min(4.5, v * 1.05)) * maskFn(x0 + i * cell, z0 + j * cell) * edge;
    }

  return (x, z) => {
    const fx = (x - x0) / cell, fz = (z - z0) / cell;
    if (fx < 0 || fz < 0 || fx >= nx - 1 || fz >= nz - 1) return 0;
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, k = j * nx + i;
    return (delta[k] * (1 - u) + delta[k + 1] * u) * (1 - v) + (delta[k + nx] * (1 - u) + delta[k + nx + 1] * u) * v;
  };
}
