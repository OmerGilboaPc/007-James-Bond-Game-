import * as THREE from 'three';

// Accumulates triangles into one BufferGeometry (positions, normals, uvs, colors).
export class MeshBuilder {
  constructor() {
    this.p = []; this.n = []; this.uv = []; this.c = []; this.idx = [];
    this.vcount = 0;
  }

  _v(x, y, z, nx, ny, nz, u, v, col) {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    this.c.push(col ? col.r : 1, col ? col.g : 1, col ? col.b : 1);
    return this.vcount++;
  }

  // quad from 4 corners (counter-clockwise when looking at front), with uvs
  quad(a, b, c, d, uva, uvb, uvc, uvd, col) {
    const e1 = new THREE.Vector3().subVectors(b, a), e2 = new THREE.Vector3().subVectors(d, a);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    const i0 = this._v(a.x, a.y, a.z, n.x, n.y, n.z, uva[0], uva[1], col);
    const i1 = this._v(b.x, b.y, b.z, n.x, n.y, n.z, uvb[0], uvb[1], col);
    const i2 = this._v(c.x, c.y, c.z, n.x, n.y, n.z, uvc[0], uvc[1], col);
    const i3 = this._v(d.x, d.y, d.z, n.x, n.y, n.z, uvd[0], uvd[1], col);
    this.idx.push(i0, i1, i2, i0, i2, i3);
  }

  tri(a, b, c, uva, uvb, uvc, col) {
    const e1 = new THREE.Vector3().subVectors(b, a), e2 = new THREE.Vector3().subVectors(c, a);
    const n = new THREE.Vector3().crossVectors(e1, e2).normalize();
    const i0 = this._v(a.x, a.y, a.z, n.x, n.y, n.z, uva[0], uva[1], col);
    const i1 = this._v(b.x, b.y, b.z, n.x, n.y, n.z, uvb[0], uvb[1], col);
    const i2 = this._v(c.x, c.y, c.z, n.x, n.y, n.z, uvc[0], uvc[1], col);
    this.idx.push(i0, i1, i2);
  }

  /**
   * Oriented box. cx,cz centre; y0..y1; hw (local x half), hd (local z half); ang rotation about Y.
   * uv: 'facade' => walls u = metres / tileW (+uOff), v = (y - vBase)/tileH; top/bottom world.
   */
  box(cx, cz, y0, y1, hw, hd, ang, opt = {}) {
    const { tileW = 1, tileH = 1, vBase = y0, col = null, top = true, bottom = false, sides = [1, 1, 1, 1], topScale = 0.25, uOff = 0 } = opt;
    const c = Math.cos(ang), s = Math.sin(ang);
    const P = (lx, y, lz) => new THREE.Vector3(cx + lx * c + lz * s, y, cz - lx * s + lz * c);
    const corners = [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]];
    // faces: -z (back), +x, +z (front), -x  (each wall from corner i to i+1, outward normal)
    const wallOrder = [[3, 2], [2, 1], [1, 0], [0, 3]];
    // wall lengths for u
    let uStart = uOff;
    for (let w = 0; w < 4; w++) {
      const [i, j] = wallOrder[w];
      const A = corners[i], B = corners[j];
      const len = Math.hypot(B[0] - A[0], B[1] - A[1]);
      if (sides[w]) {
        const a = P(A[0], y0, A[1]), b = P(B[0], y0, B[1]), cc = P(B[0], y1, B[1]), d = P(A[0], y1, A[1]);
        const u0 = uStart / tileW, u1 = (uStart + len) / tileW;
        const v0 = (y0 - vBase) / tileH, v1 = (y1 - vBase) / tileH;
        this.quad(a, b, cc, d, [u0, v0], [u1, v0], [u1, v1], [u0, v1], col);
      }
      uStart += len;
    }
    if (top) {
      const a = P(-hw, y1, hd), b = P(hw, y1, hd), cc = P(hw, y1, -hd), d = P(-hw, y1, -hd);
      const ts = topScale;
      this.quad(a, b, cc, d, [a.x * ts, a.z * ts], [b.x * ts, b.z * ts], [cc.x * ts, cc.z * ts], [d.x * ts, d.z * ts], col);
    }
    if (bottom) {
      const a = P(-hw, y0, -hd), b = P(hw, y0, -hd), cc = P(hw, y0, hd), d = P(-hw, y0, hd);
      this.quad(a, b, cc, d, [0, 0], [1, 0], [1, 1], [0, 1], col);
    }
  }

  // hip roof (pyramid-ish with ridge)
  hipRoof(cx, cz, y0, hw, hd, ang, height, overhang, col, scale = 0.3) {
    const c = Math.cos(ang), s = Math.sin(ang);
    const P = (lx, y, lz) => new THREE.Vector3(cx + lx * c + lz * s, y, cz - lx * s + lz * c);
    hw += overhang; hd += overhang;
    const ridge = Math.max(0, hw - hd);
    const A = P(-hw, y0, -hd), B = P(hw, y0, -hd), Cc = P(hw, y0, hd), D = P(-hw, y0, hd);
    const R1 = P(-ridge, y0 + height, 0), R2 = P(ridge, y0 + height, 0);
    const slopeLen = Math.hypot(hd, height);
    // front (+z) and back (-z) trapezoids, sides triangles
    const uvq = (p) => [p.x * scale, p.z * scale];
    this.quad(D, Cc, R2, R1, [0, 0], [hw * 2 * scale, 0], [(hw + ridge) * scale, slopeLen * scale], [(hw - ridge) * scale, slopeLen * scale], col);
    this.quad(B, A, R1, R2, [0, 0], [hw * 2 * scale, 0], [(hw + ridge) * scale, slopeLen * scale], [(hw - ridge) * scale, slopeLen * scale], col);
    const sl2 = Math.hypot(hw - ridge, height);
    this.tri(Cc, B, R2, [0, 0], [hd * 2 * scale, 0], [hd * scale, sl2 * scale], col);
    this.tri(A, D, R1, [0, 0], [hd * 2 * scale, 0], [hd * scale, sl2 * scale], col);
    void uvq;
  }

  // append an existing geometry transformed by matrix
  geometry(geo, matrix, col) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv;
    const nm = new THREE.Matrix3().getNormalMatrix(matrix);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const base = this.vcount;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(matrix);
      n.fromBufferAttribute(nor, i).applyMatrix3(nm).normalize();
      this._v(v.x, v.y, v.z, n.x, n.y, n.z, uv ? uv.getX(i) : 0, uv ? uv.getY(i) : 0, col);
    }
    for (let i = 0; i < pos.count; i++) this.idx.push(base + i);
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setIndex(this.vcount > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }

  get empty() { return this.vcount === 0; }
}

export function mergeInto(builder, mesh) {
  mesh.updateMatrixWorld(true);
  builder.geometry(mesh.geometry, mesh.matrixWorld);
}
