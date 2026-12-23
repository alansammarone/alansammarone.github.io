// Light around a Schwarzschild black hole. Lengths are in units of GM/c^2.
const LIGHT = { impacts: 768, angles: 1024, farthest: 110, radii: 96, inner: 6, outer: 70 };

// One light ray per column: u'' = 3u^2 - u with u = 1/r. Holds b*u for impact parameter b and angle swept.
function traceLight({ impacts, angles, farthest }) {
  const table = new Float32Array(impacts * angles), step = (2 * Math.PI) / (angles - 1);
  const bend = (u) => 3 * u * u - u;
  for (let i = 0; i < impacts; i++) {
    const b = Math.max(0.02, farthest * (i / (impacts - 1)) ** 2);
    let u = 0, v = 1 / b;
    for (let a = 0; a < angles; a++) {
      table[a * impacts + i] = b * u;
      if (u > 1 || u < 0) { u = u < 0 ? -1 : 2; v = 0; continue; }
      const k1 = bend(u), k2 = bend(u + (step * v) / 2), k3 = bend(u + (step * v) / 2 + (step * step * k1) / 4);
      const k4 = bend(u + step * v + (step * step * k2) / 2);
      u += step * v + (step * step * (k1 + k2 + k3)) / 6;
      v += (step * (k1 + 2 * k2 + 2 * k3 + k4)) / 6;
    }
  }
  return table;
}

// The same table read backwards: which b reaches radius r after sweeping a given angle. Radii are spaced evenly in log r.
function invertLight(table, { impacts, angles, farthest, radii, inner, outer }) {
  const inverse = new Float32Array(radii * angles);
  const b = (i) => Math.max(0.02, farthest * (i / (impacts - 1)) ** 2);
  for (let a = 0; a < angles; a++) {
    const u = (i) => table[a * impacts + i] / b(i);
    let i = impacts - 1;
    for (let k = radii - 1; k >= 0; k--) {
      const wanted = 1 / (inner * (outer / inner) ** (k / (radii - 1)));
      while (i > 0 && u(i) < wanted) i--;
      const low = u(i), high = u(Math.min(i + 1, impacts - 1));
      const share = low === high ? 0 : Math.min(1, Math.max(0, (low - wanted) / (low - high)));
      inverse[a * radii + k] = b(i) + (b(Math.min(i + 1, impacts - 1)) - b(i)) * share;
    }
  }
  return inverse;
}
