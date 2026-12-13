import { heightAt } from '../world/layout.js';

// Oriented boxes (rotation about Y) in a spatial hash.  Used for buildings,
// walls, piers (walkable), props.  Circles are approximated as boxes.
const CELL = 24;

export class CollisionWorld {
  constructor() {
    this.boxes = [];
    this.grid = new Map();
    this.query = 0;
  }

  key(i, j) { return i * 73856093 ^ j * 19349663; }

  addBox(x, z, hw, hd, ang, y0, y1, tag = 'solid') {
    const b = { x, z, hw, hd, c: Math.cos(ang), s: Math.sin(ang), y0, y1, tag, q: 0 };
    const id = this.boxes.length;
    this.boxes.push(b);
    const R = Math.hypot(hw, hd);
    const i0 = Math.floor((x - R) / CELL), i1 = Math.floor((x + R) / CELL);
    const j0 = Math.floor((z - R) / CELL), j1 = Math.floor((z + R) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const k = this.key(i, j);
      let arr = this.grid.get(k);
      if (!arr) { arr = []; this.grid.set(k, arr); }
      arr.push(id);
    }
    return b;
  }

  near(x, z, r, out = []) {
    out.length = 0;
    this.query++;
    const i0 = Math.floor((x - r) / CELL), i1 = Math.floor((x + r) / CELL);
    const j0 = Math.floor((z - r) / CELL), j1 = Math.floor((z + r) / CELL);
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const arr = this.grid.get(this.key(i, j));
      if (!arr) continue;
      for (const id of arr) {
        const b = this.boxes[id];
        if (b.q === this.query) continue;
        b.q = this.query;
        out.push(b);
      }
    }
    return out;
  }

  // local coords of point in box
  static toLocal(b, x, z) {
    const dx = x - b.x, dz = z - b.z;
    // inverse of rotation used in builder: world = (lx*c + lz*s, -lx*s + lz*c)
    return [dx * b.c - dz * b.s, dx * b.s + dz * b.c];
  }
  static toWorldDir(b, lx, lz) {
    return [lx * b.c + lz * b.s, -lx * b.s + lz * b.c];
  }

  // Ground height at (x,z) for an entity whose feet are at y (allow stepping up `step`).
  groundAt(x, z, y, step = 0.6) {
    let g = heightAt(x, z);
    const list = this.near(x, z, 1, this._tmp || (this._tmp = []));
    for (const b of list) {
      if (b.y1 > y + step || b.y1 <= g) continue;
      const [lx, lz] = CollisionWorld.toLocal(b, x, z);
      if (Math.abs(lx) <= b.hw && Math.abs(lz) <= b.hd) g = b.y1;
    }
    return g;
  }

  // Push a circle out of boxes. Returns {hit, nx, nz} of last contact.
  resolveCircle(pos, r, yFeet, height = 1.8, step = 0.6) {
    let hit = false, nx = 0, nz = 0;
    const list = this.near(pos.x, pos.z, r + 1, this._tmp2 || (this._tmp2 = []));
    for (const b of list) {
      if (b.y1 <= yFeet + step || b.y0 >= yFeet + height) continue;
      const [lx, lz] = CollisionWorld.toLocal(b, pos.x, pos.z);
      const cx = Math.max(-b.hw, Math.min(b.hw, lx));
      const cz = Math.max(-b.hd, Math.min(b.hd, lz));
      let dx = lx - cx, dz = lz - cz;
      let d2 = dx * dx + dz * dz;
      if (d2 > r * r) continue;
      let pushx, pushz;
      if (d2 < 1e-8) {
        // centre inside: push out along smallest penetration axis
        const px = b.hw - Math.abs(lx), pz = b.hd - Math.abs(lz);
        if (px < pz) { pushx = Math.sign(lx || 1) * (px + r); pushz = 0; }
        else { pushx = 0; pushz = Math.sign(lz || 1) * (pz + r); }
        const [wx, wz] = CollisionWorld.toWorldDir(b, pushx, pushz);
        pos.x += wx; pos.z += wz;
        const l = Math.hypot(wx, wz) || 1;
        nx = wx / l; nz = wz / l;
      } else {
        const d = Math.sqrt(d2);
        const pen = r - d;
        dx /= d; dz /= d;
        const [wx, wz] = CollisionWorld.toWorldDir(b, dx, dz);
        pos.x += wx * pen; pos.z += wz * pen;
        nx = wx; nz = wz;
      }
      hit = true;
    }
    return { hit, nx, nz };
  }

  // Ray vs boxes and terrain. Returns distance or Infinity.
  raycast(ox, oy, oz, dx, dy, dz, maxD, opts = {}) {
    let best = maxD, nrm = null, hitBox = null;
    // march along ray in cells
    const steps = Math.ceil(maxD / (CELL * 0.5));
    const seen = new Set();
    for (let s = 0; s <= steps; s++) {
      const t = Math.min(maxD, s * CELL * 0.5);
      if (t > best) break;
      const x = ox + dx * t, z = oz + dz * t;
      const list = this.near(x, z, CELL * 0.5, this._tmp3 || (this._tmp3 = []));
      for (const b of list) {
        if (seen.has(b)) continue;
        seen.add(b);
        if (opts.ignoreTag && b.tag === opts.ignoreTag) continue;
        const r = rayOBB(b, ox, oy, oz, dx, dy, dz);
        if (r && r.t < best && r.t >= 0) { best = r.t; nrm = r.n; hitBox = b; }
      }
    }
    // terrain
    if (!opts.noTerrain) {
      const stepT = 1.0;
      let prevT = 0;
      for (let t = 0; t < best; t += stepT) {
        const y = oy + dy * t;
        const h = heightAt(ox + dx * t, oz + dz * t);
        if (y < h) {
          // refine
          let a = prevT, b2 = t;
          for (let k = 0; k < 6; k++) {
            const m = (a + b2) / 2;
            if (oy + dy * m < heightAt(ox + dx * m, oz + dz * m)) b2 = m; else a = m;
          }
          if (b2 < best) { best = b2; nrm = [0, 1, 0]; hitBox = null; }
          break;
        }
        prevT = t;
      }
    }
    return { t: best, normal: nrm, box: hitBox, hit: best < maxD };
  }
}

function rayOBB(b, ox, oy, oz, dx, dy, dz) {
  // to local
  const rx = ox - b.x, rz = oz - b.z;
  const lox = rx * b.c - rz * b.s, loz = rx * b.s + rz * b.c;
  const ldx = dx * b.c - dz * b.s, ldz = dx * b.s + dz * b.c;
  const cy = (b.y0 + b.y1) / 2, hy = (b.y1 - b.y0) / 2;
  const loy = oy - cy;
  let tmin = -Infinity, tmax = Infinity, axis = -1, sgn = 1;
  const slab = (o, d, h, ax) => {
    if (Math.abs(d) < 1e-9) return o >= -h && o <= h;
    let t1 = (-h - o) / d, t2 = (h - o) / d;
    let s = -1;
    if (t1 > t2) { const tt = t1; t1 = t2; t2 = tt; s = 1; }
    if (t1 > tmin) { tmin = t1; axis = ax; sgn = s; }
    if (t2 < tmax) tmax = t2;
    return tmin <= tmax;
  };
  if (!slab(lox, ldx, b.hw, 0)) return null;
  if (!slab(loy, dy, hy, 1)) return null;
  if (!slab(loz, ldz, b.hd, 2)) return null;
  if (tmax < 0) return null;
  let n;
  if (axis === 0) { const [wx, wz] = CollisionWorld.toWorldDir(b, sgn, 0); n = [wx, 0, wz]; }
  else if (axis === 1) n = [0, sgn, 0];
  else { const [wx, wz] = CollisionWorld.toWorldDir(b, 0, sgn); n = [wx, 0, wz]; }
  return { t: Math.max(0, tmin), n };
}

export const collision = new CollisionWorld();
