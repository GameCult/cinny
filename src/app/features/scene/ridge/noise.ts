// CultMath's hash function on the CPU. Clean-room:
// the algorithm is read from CultMath (`cultmath_hash`).

const frac = (v: number): number => v - Math.floor(v);

/** `cultmath_hash(vec2)`. */
export const hash2 = (x: number, y: number): number =>
  frac(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
