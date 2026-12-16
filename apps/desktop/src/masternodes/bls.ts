// Pure-TypeScript BLS12-381 G1 compressed public key validator (issue 455).
// Checks the 48-byte compressed G1 format used by Dash operator BLS keys (basic and legacy):
// compression flag set, non-infinity, x < p, on-curve (y^2 = x^3 + 4 mod p), and prime-order-q
// subgroup membership ([q]P = O).

const P = 0x1a0111ea397fe69a4b1ba7b6434bacd764774b84f38512bf6730d2a0f6b0f6241eabfffeb153ffffb9feffffffffaaabn;
const Q = 0x73eda753299d7d483339d80809a1d80553bda402fffe5bfeffffffff00000001n;
const SQRT_EXP = (P + 1n) >> 2n;
const X_MASK = (1n << 381n) - 1n;

function mod(a: bigint): bigint {
  const r = a % P;
  return r >= 0n ? r : r + P;
}

function modPow(base: bigint, exp: bigint): bigint {
  let result = 1n;
  let b = mod(base);
  let e = exp;
  while (e > 0n) {
    if ((e & 1n) === 1n) result = (result * b) % P;
    b = (b * b) % P;
    e >>= 1n;
  }
  return result;
}

type JPoint = [bigint, bigint, bigint]; // Jacobian (X, Y, Z)

/** Point doubling on y^2 = x^3 + 4 (a = 0) in Jacobian coordinates (dbl-2009-l). */
function doubleJ(pt: JPoint): JPoint {
  const [x1, y1, z1] = pt;
  if (z1 === 0n || y1 === 0n) return [0n, 1n, 0n];
  const a = (x1 * x1) % P;
  const b = (y1 * y1) % P;
  const c = (b * b) % P;
  const t = x1 + b;
  const d = mod(2n * ((t * t) % P - a - c));
  const e = (3n * a) % P;
  const f = (e * e) % P;
  const x3 = mod(f - 2n * d);
  const y3 = mod(e * (d - x3) - 8n * c);
  const z3 = (2n * y1 * z1) % P;
  return [x3, y3, z3];
}

/** Mixed addition (Jacobian + affine) on y^2 = x^3 + 4 in Jacobian coordinates. */
function addMixedJ(pt: JPoint, x2: bigint, y2: bigint): JPoint {
  const [x1, y1, z1] = pt;
  if (z1 === 0n) return [x2, y2, 1n];
  const z1z1 = (z1 * z1) % P;
  const u2 = (x2 * z1z1) % P;
  const s2 = (y2 * z1 * z1z1) % P;
  if (x1 === u2) {
    return y1 === s2 ? doubleJ(pt) : [0n, 1n, 0n];
  }
  const h = mod(u2 - x1);
  const hh = (h * h) % P;
  const i = (4n * hh) % P;
  const j = (h * i) % P;
  const r = mod(2n * (s2 - y1));
  const v = (x1 * i) % P;
  const x3 = mod(r * r - j - 2n * v);
  const y3 = mod(r * (v - x3) - 2n * y1 * j);
  const z3 = mod(((z1 + h) * (z1 + h) - z1z1 - hh) % P);
  return [x3, y3, z3];
}

function mulAffineJ(x: bigint, y: bigint, scalar: bigint): JPoint {
  let acc: JPoint = [0n, 1n, 0n];
  for (let bit = scalar.toString(2).length - 1; bit >= 0; bit--) {
    acc = doubleJ(acc);
    if (((scalar >> BigInt(bit)) & 1n) === 1n) acc = addMixedJ(acc, x, y);
  }
  return acc;
}

/** Returns true iff `hex` is a valid, non-infinity compressed BLS12-381 G1 public key. */
export function isValidBlsPublicKey(hex: string): boolean {
  const k = hex.trim();
  if (!/^[0-9a-fA-F]{96}$/.test(k)) return false;
  const firstByte = Number.parseInt(k.slice(0, 2), 16);
  // Compression flag (0x80) must be set; infinity flag (0x40) must be clear.
  if ((firstByte & 0x80) === 0 || (firstByte & 0x40) !== 0) return false;
  const x = BigInt(`0x${k}`) & X_MASK;
  if (x >= P) return false;
  const rhs = ((((x * x) % P) * x) % P + 4n) % P;
  let y = modPow(rhs, SQRT_EXP);
  if ((y * y) % P !== rhs) return false;
  const sortFlag = (firstByte & 0x20) !== 0;
  const negY = y === 0n ? 0n : P - y;
  const yIsLarger = y > negY;
  if (yIsLarger !== sortFlag) y = negY;
  // Prime-order-q subgroup check: [q]P === O.
  const [, , z] = mulAffineJ(x, y, Q);
  return z === 0n;
}
