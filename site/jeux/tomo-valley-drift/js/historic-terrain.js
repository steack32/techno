// Height profile from StageRoute.land in the original Tomo Valley project.
// Coordinates in original world metres, before any rotation of the circuit.
function smoothstep(low, high, value) {
  const t = Math.max(0, Math.min(1, (value - low) / (high - low)));
  return t * t * (3 - 2 * t);
}

export function archiveGround(x, z) {
  const {sin, cos, sqrt} = Math;
  const base = 2.35 * sin(.018 * x - .009 * z)
    + 1.7 * sin(.024 * z + .006 * x)
    + .55 * sin(.039 * x + .025 * z);
  const r = sqrt((x - 4) ** 2 * .96 + (z + 97) ** 2 * .91);
  const ridge = 23 + 16 * sin(x * .012 + z * .005)
    + 14 * sin(.013 * z - .008 * x)
    + 11 * sin(x * .026 + z * .019)
    + 3.8 * cos(z * .065 - x * .032);
  return base + smoothstep(177, 340, r) *
    (ridge + 3.9 * sin(x * .08 + z * .033) + 2.3 * sin(z * .109 - x * .026))
    + smoothstep(330, 650, r) * (13 + 9 * sin(.008 * x + .012 * z) + 5 * cos(z * .021));
}

export function archiveShoreX(z) {
  const u = Math.max(-50, Math.min(200, -z / 1.32));
  return 1.32 * (21 + .00185 * u * u + .11 * u - 7 * Math.sin(.025 * u));
}
