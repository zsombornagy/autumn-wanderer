import Metal
import simd

final class Mesh {
    var v: [MeshVertex] = []
    var i: [UInt32] = []
    var vb: MTLBuffer!, ib: MTLBuffer!
    var radius: Float = 0
    var count: Int { i.count }
    let name: String
    init(_ name: String) { self.name = name }

    func upload(_ d: MTLDevice) {
        guard !v.isEmpty, !i.isEmpty else { return }
        vb = d.makeBuffer(bytes: v, length: v.count * MemoryLayout<MeshVertex>.stride, options: .storageModeShared)
        ib = d.makeBuffer(bytes: i, length: i.count * 4, options: .storageModeShared)
        radius = v.reduce(0) { max($0, length(V3($1.px, $1.py, $1.pz))) }
    }
    @discardableResult
    func add(_ p: V3, _ n: V3, _ uv: V2, _ c: UInt32, _ m: Int) -> UInt32 {
        v.append(MeshVertex(px: p.x, py: p.y, pz: p.z, nx: n.x, ny: n.y, nz: n.z, u: uv.x, v: uv.y, color: c, mat: UInt32(m))); return UInt32(v.count - 1)
    }
    func tri(_ a: UInt32, _ b: UInt32, _ c: UInt32) { i.append(a); i.append(b); i.append(c) }
    func quad(_ a: UInt32, _ b: UInt32, _ c: UInt32, _ d: UInt32) { tri(a, b, c); tri(a, c, d) }

    func quad(_ p: (V3, V3, V3, V3), color: V3, mat: Int, uv: V2 = V2(1, 1), ao: Float = 1) {
        let n = normalize(cross(p.1 - p.0, p.2 - p.0)), c = rgba(color, ao)
        let a = add(p.0, n, V2(0, uv.y), c, mat), b = add(p.1, n, V2(uv.x, uv.y), c, mat), d = add(p.2, n, V2(uv.x, 0), c, mat), e = add(p.3, n, V2(0, 0), c, mat)
        quad(a, b, d, e)
    }
    /// Box with chamfered edges (the highlights on the edges are what makes it read as real timber)
    func box(_ c: V3, _ h: V3, _ q: Quat = Quat(ix: 0, iy: 0, iz: 0, r: 1), color: V3, mat: Int, bevel: Float = 0.02, uvScale: Float = 0.5, ao: Float = 1) {
        let b = min(bevel, min(h.x, min(h.y, h.z)) * 0.45), col = rgba(color, ao)
        let axes = [V3(1, 0, 0), V3(0, 1, 0), V3(0, 0, 1)]
        let long = h.x > h.y && h.x > h.z ? 0 : (h.y > h.z ? 1 : 2)
        var corner: [[UInt32]] = Array(repeating: [0, 0, 0], count: 8)
        for a in 0..<3 {
            let u = (a + 1) % 3, w = (a + 2) % 3
            for s in [Float(-1), 1] {
                var ids: [UInt32] = []
                for (su, sw) in [(Float(-1), Float(-1)), (1, -1), (1, 1), (-1, 1)] {
                    var p = V3(); p[a] = s * h[a]; p[u] = su * (h[u] - b); p[w] = sw * (h[w] - b)
                    var sgn = V3(); sgn[a] = s; sgn[u] = su; sgn[w] = sw
                    let t = (long == u) ? V2(p[w], p[u]) : V2(p[u], p[w])       // grain follows the longest side
                    let id = add(c + q.act(p), q.act(axes[a] * s), t * uvScale + V2(c.x + c.z, c.y) * 0.37, col, mat)
                    ids.append(id); corner[(sgn.x > 0 ? 1 : 0) | (sgn.y > 0 ? 2 : 0) | (sgn.z > 0 ? 4 : 0)][a] = id
                }
                if s > 0 { quad(ids[0], ids[1], ids[2], ids[3]) } else { quad(ids[3], ids[2], ids[1], ids[0]) }
            }
        }
        for a in 0..<3 { let u = (a + 1) % 3, w = (a + 2) % 3
            for su in 0...1 { for sw in 0...1 {
                let base = (su << u) | (sw << w), k0 = base, k1 = base | (1 << a)
                let q0 = corner[k0][u], q1 = corner[k1][u], q2 = corner[k1][w], q3 = corner[k0][w]
                if su == sw { quad(q0, q3, q2, q1) } else { quad(q0, q1, q2, q3) }
            } } }
        for k in 0..<8 { let neg = (k & 1) + (k >> 1 & 1) + (k >> 2 & 1); if neg % 2 == 1 { tri(corner[k][0], corner[k][1], corner[k][2]) } else { tri(corner[k][0], corner[k][2], corner[k][1]) } }
    }
    /// Surface of revolution. profile: (radius, y). sides < 10 gives faceted (polygonal) shapes
    func lathe(_ c: V3, _ prof: [V2], sides: Int, color: V3, mat: Int, q: Quat = Quat(ix: 0, iy: 0, iz: 0, r: 1), uv: V2 = V2(1, 1), smooth: Bool = true, phase: Float = 0) {
        let col = rgba(color); var arc: Float = 0
        for k in 0..<(prof.count - 1) {
            let a = prof[k], b = prof[k + 1], d = b - a, L = length(d); if L < 1e-5 { continue }
            let nr = V2(d.y, -d.x) / L
            for s in 0..<sides {
                let a0 = Float(s) / Float(sides) * 2 * .pi + phase, a1 = Float(s + 1) / Float(sides) * 2 * .pi + phase, am = (a0 + a1) / 2
                func n(_ t: Float) -> V3 { let x = smooth ? t : am; return q.act(normalize(V3(cos(x) * nr.x, nr.y, sin(x) * nr.x))) }
                func p(_ r: V2, _ t: Float) -> V3 { c + q.act(V3(cos(t) * r.x, r.y, sin(t) * r.x)) }
                let u0 = Float(s) / Float(sides) * uv.x, u1 = Float(s + 1) / Float(sides) * uv.x
                let i0 = add(p(a, a0), n(a0), V2(u0, arc * uv.y), col, mat), i1 = add(p(a, a1), n(a1), V2(u1, arc * uv.y), col, mat)
                let i2 = add(p(b, a1), n(a1), V2(u1, (arc + L) * uv.y), col, mat), i3 = add(p(b, a0), n(a0), V2(u0, (arc + L) * uv.y), col, mat)
                quad(i0, i3, i2, i1)
            }
            arc += L
        }
    }
    func tube(_ pts: [V3], _ rad: [Float], sides: Int, color: V3, mat: Int, uv: V2 = V2(1, 0.5)) {
        guard pts.count > 1 else { return }
        var t = normalize(pts[1] - pts[0]); var x = normalize(cross(t, abs(t.y) < 0.9 ? up : V3(1, 0, 0))); var arc: Float = 0; let base = UInt32(v.count), col = rgba(color)
        for k in 0..<pts.count {
            let nt = k + 1 < pts.count ? normalize(pts[k + 1] - pts[max(k - 1, 0)]) : normalize(pts[k] - pts[k - 1])
            x = normalize(fromTo(t, nt).act(x)); t = nt; let y = cross(t, x); if k > 0 { arc += length(pts[k] - pts[k - 1]) }
            for s in 0...sides { let a = Float(s) / Float(sides) * 2 * .pi, n = x * cos(a) + y * sin(a); add(pts[k] + n * rad[k], n, V2(Float(s) / Float(sides) * uv.x, arc * uv.y), col, mat) }
        }
        let w = UInt32(sides + 1)
        for k in 0..<UInt32(pts.count - 1) { for s in 0..<UInt32(sides) { let a = base + k * w + s; quad(a, a + 1, a + w + 1, a + w) } }
    }
}

// ---------------------------------------------------------------- rocks
func makeRock(_ seed: Int, subdiv: Int, flat: Float) -> Mesh {
    let m = Mesh("rock"); var rng = RNG(seed); let t: Float = (1 + sqrt(5)) / 2
    var p: [V3] = [V3(-1,t,0),V3(1,t,0),V3(-1,-t,0),V3(1,-t,0),V3(0,-1,t),V3(0,1,t),V3(0,-1,-t),V3(0,1,-t),V3(t,0,-1),V3(t,0,1),V3(-t,0,-1),V3(-t,0,1)].map { normalize($0) }
    var f: [UInt32] = [0,11,5,0,5,1,0,1,7,0,7,10,0,10,11,1,5,9,5,11,4,11,10,2,10,7,6,7,1,8,3,9,4,3,4,2,3,2,6,3,6,8,3,8,9,4,9,5,2,4,11,6,2,10,8,6,7,9,8,1]
    for _ in 0..<subdiv {
        var cache: [UInt64: UInt32] = [:], nf: [UInt32] = []
        func mid(_ a: UInt32, _ b: UInt32) -> UInt32 { let k = UInt64(min(a, b)) << 32 | UInt64(max(a, b)); if let c = cache[k] { return c }; p.append(normalize(p[Int(a)] + p[Int(b)])); cache[k] = UInt32(p.count - 1); return UInt32(p.count - 1) }
        for k in stride(from: 0, to: f.count, by: 3) { let a = f[k], b = f[k+1], c = f[k+2], x = mid(a, b), y = mid(b, c), z = mid(c, a); nf += [a, x, z, b, y, x, c, z, y, x, y, z] }
        f = nf
    }
    var planes: [(V3, Float)] = []; for _ in 0..<15 { planes.append((rng.dir(), rng.r(0.62, 0.95))) }
    let off = rng.dir() * 50, sc = V3(rng.r(0.85, 1.3), flat, rng.r(0.75, 1.05))
    let pts = p.map { d -> V3 in
        var r: Float = 1.15
        for (n, k) in planes { let c = dot(d, n); if c > 0.05 { let x = k / c, h = max(0.05 - abs(r - x), 0) / 0.05; r = min(r, x) - h * h * 0.0125 } }
        r += fbm(d * 1.6 + off, 4) * 0.22 + fbm(d * 6 + off, 3) * 0.065
        return d * r * sc
    }
    var n = [V3](repeating: V3(), count: pts.count)
    for k in stride(from: 0, to: f.count, by: 3) { let a = Int(f[k]), b = Int(f[k+1]), c = Int(f[k+2]), x = cross(pts[b] - pts[a], pts[c] - pts[a]); n[a] += x; n[b] += x; n[c] += x }
    for k in 0..<pts.count { let ao = lerp(0.45, 1, sstep(-0.6, 0.15, pts[k].y / flat)); m.add(pts[k], normalize(n[k]), V2(), rgba(V3(1, 1, 1), ao), Int(MAT_ROCK) | Int(MATF_TRIPLANAR) | Int(MATF_MOSSY)) }
    m.i = f; return m
}

// ---------------------------------------------------------------- architecture
let vermilion = V3(0.62, 0.085, 0.028), darkWood = V3(0.085, 0.052, 0.034), plaster = V3(0.78, 0.74, 0.65), ink = V3(0.045, 0.045, 0.05)
let WOOD = Int(MAT_WOOD), STONE = Int(MAT_MASONRY) | Int(MATF_TRIPLANAR), STONEM = Int(MAT_MASONRY) | Int(MATF_TRIPLANAR) | Int(MATF_MOSSY), TILE = Int(MAT_TILE), ROCKT = Int(MAT_ROCK) | Int(MATF_TRIPLANAR)

func curvedBeam(_ m: Mesh, y: Float, half: Float, h: Float, d: Float, lift: Float, color: V3, mat: Int, slant: Float = 0) {
    let N = 20; var prev: [V3] = []
    for k in 0...N {
        let x = Float(k) / Float(N) * 2 - 1, yy = y + lift * pow(abs(x), 2.6), X = x * half
        let cur = [V3(X - slant * x * 0, yy - h, -d * 0.82), V3(X, yy - h, d * 0.82), V3(X + slant * x, yy + h, d), V3(X + slant * x, yy + h, -d)]
        if k > 0 { for s in 0..<4 { let t = (s + 1) % 4; let a = prev[s], b = cur[s], c = cur[t], e = prev[t]; let n = normalize(cross(c - a, b - a)); let cc = rgba(color)
            let L = half / Float(N) * 2, u0 = Float(k - 1) * L * 0.5, W = length(e - a) * 0.5
            let i0 = m.add(a, n, V2(0, u0), cc, mat), i1 = m.add(b, n, V2(0, u0 + L * 0.5), cc, mat), i2 = m.add(c, n, V2(W, u0 + L * 0.5), cc, mat), i3 = m.add(e, n, V2(W, u0), cc, mat); m.quad(i0, i3, i2, i1) } }
        else { m.quad((cur[0], cur[1], cur[2], cur[3]), color: color, mat: mat) }
        if k == N { m.quad((cur[3], cur[2], cur[1], cur[0]), color: color, mat: mat) }
        prev = cur
    }
}

/// Torii gate. s: overall scale (pillar height 10·s). fourLegged adds the support posts used for gates standing in water
func makeTorii(fourLegged: Bool) -> Mesh {
    let m = Mesh("torii"), W: Float = 4.3, H: Float = 9.2
    for sx in [Float(-1), 1] {
        let lean = Quat(angle: sx * 0.025, axis: V3(0, 0, 1))
        m.lathe(V3(sx * W, -3.4, 0), [V2(0.64, 0), V2(0.60, 3.4), V2(0.55, 8), V2(0.50, H + 3.0)], sides: 28, color: vermilion, mat: WOOD, q: lean, uv: V2(1, 0.4))
        m.lathe(V3(sx * W, -3.4, 0), [V2(0.69, 0), V2(0.69, 4.5), V2(0.60, 4.6)], sides: 28, color: ink, mat: WOOD, q: lean, uv: V2(1, 0.4))
        m.lathe(V3(sx * (W - 0.2), H - 0.72, 0), [V2(0.5, 0), V2(0.68, 0.06), V2(0.68, 0.28), V2(0.5, 0.34)], sides: 28, color: ink, mat: WOOD)
        if fourLegged { for sz in [Float(-1), 1] {
            m.lathe(V3(sx * W, -3.4, sz * 2.5), [V2(0.40, 0), V2(0.37, 7.9)], sides: 20, color: vermilion, mat: WOOD, q: Quat(angle: -sz * 0.03, axis: V3(1, 0, 0)), uv: V2(1, 0.4))
            m.lathe(V3(sx * W, -3.4, sz * 2.5), [V2(0.45, 0), V2(0.45, 4.4), V2(0.38, 4.45)], sides: 20, color: ink, mat: WOOD, uv: V2(1, 0.4))
            m.box(V3(sx * W, 4.62, sz * 2.28), V3(0.52, 0.10, 0.52), color: ink, mat: WOOD)
        }
            for y in [Float(1.9), 3.7] { m.box(V3(sx * W, y, 0), V3(0.14, 0.24, 3.0), color: vermilion, mat: WOOD) } }
    }
    m.box(V3(0, H - 2.25, 0), V3(W + 1.55, 0.36, 0.19), color: vermilion, mat: WOOD)                       // nuki
    for sx in [Float(-1), 1] { m.box(V3(sx * (W + 0.75), H - 1.95, 0), V3(0.22, 0.09, 0.26), color: ink, mat: WOOD); m.box(V3(sx * (W - 0.8), H - 1.95, 0), V3(0.22, 0.09, 0.26), color: ink, mat: WOOD) }
    m.box(V3(0, H - 1.2, 0), V3(0.48, 0.72, 0.14), color: ink, mat: WOOD)                                   // name plaque
    m.box(V3(0, H - 1.2, 0.15), V3(0.36, 0.58, 0.02), color: V3(0.62, 0.42, 0.14), mat: WOOD | Int(MATF_METAL))
    curvedBeam(m, y: H + 0.02, half: W + 2.0, h: 0.34, d: 0.46, lift: 0.55, color: vermilion, mat: WOOD, slant: 0.2)
    curvedBeam(m, y: H + 0.56, half: W + 2.45, h: 0.21, d: 0.66, lift: 0.66, color: ink, mat: WOOD, slant: 0.25)
    // sacred rope with paper streamers
    var pts: [V3] = [], rad: [Float] = []
    for k in 0...36 { let x = Float(k) / 18 - 1; pts.append(V3(x * (W - 0.45), H - 2.75 - 0.85 * (1 - x * x), 0.22)); rad.append(0.07 + 0.11 * (1 - x * x)) }
    m.tube(pts, rad, sides: 10, color: V3(1, 0.95, 0.8), mat: Int(MAT_STRAW), uv: V2(0.2, 0.5))
    for x in [Float(-0.62), -0.22, 0.22, 0.62] { var y = H - 2.95 - 0.85 * (1 - x * x); for z in 0..<4 { let ox = (z % 2 == 0 ? Float(0.07) : -0.07); m.box(V3(x * (W - 0.45) + ox, y - 0.14, 0.24), V3(0.11, 0.16, 0.006), color: V3(0.80, 0.78, 0.72), mat: Int(MAT_CLOTH) | Int(MATF_SKIN), bevel: 0.002); y -= 0.25 } }
    return m
}

func roof(_ m: Mesh, y: Float, eave: Float, top: Float, rise: Float, lift: Float) {
    let NU = 28, NV = 10
    func P(_ s: Int, _ u: Float, _ v: Float, _ dy: Float) -> V3 {
        let w = lerp(eave, top, v) + 0.5 * lift * pow(abs(u), 5) * (1 - v) * (1 - v), yy = y + rise * (0.45 * v + 0.55 * v * v) + lift * pow(abs(u), 3.2) * pow(1 - v, 2) + dy
        let a = Float(s) * .pi / 2; let p = V3(u * w, yy, w); return V3(p.x * cos(a) + p.z * sin(a), p.y, -p.x * sin(a) + p.z * cos(a))
    }
    for s in 0..<4 {
        for (dy, under) in [(Float(0), false), (Float(-0.26), true)] {
            let base = UInt32(m.v.count)
            for j in 0...NV { for k in 0...NU {
                let u = Float(k) / Float(NU) * 2 - 1, v = Float(j) / Float(NV) * (under ? 0.75 : 1), e: Float = 0.01
                let p = P(s, u, v, dy), du = P(s, min(u + e, 1), v, dy) - P(s, max(u - e, -1), v, dy), dv = P(s, u, v + e, dy) - P(s, u, v - e, dy)
                var n = normalize(cross(du, dv)); if (n.y < 0) != under { n = -n }
                let w = lerp(eave, top, v); m.add(p, n, under ? V2(u * w * 0.5, v * 2) : V2(u * w / 2.2, -v * (eave - top) / 1.75), rgba(under ? V3(0.30, 0.065, 0.03) : V3(1, 1, 1), under ? lerp(0.75, 0.25, v) : 1), under ? WOOD : TILE)
            } }
            let w = UInt32(NU + 1)
            for j in 0..<UInt32(NV) { for k in 0..<UInt32(NU) { let a = base + j * w + k; if under { m.quad(a, a + w, a + w + 1, a + 1) } else { m.quad(a, a + 1, a + w + 1, a + w) } } }
        }
        // eave fascia, rafters and hip ridge
        for k in 0..<NU { let u0 = Float(k) / Float(NU) * 2 - 1, u1 = Float(k + 1) / Float(NU) * 2 - 1; m.quad((P(s, u0, 0, -0.26), P(s, u1, 0, -0.26), P(s, u1, 0, 0.04), P(s, u0, 0, 0.04)), color: V3(0.13, 0.12, 0.12), mat: WOOD) }
        let nr = Int(eave * 5.0)
        for k in 0..<nr { let u = (Float(k) + 0.5) / Float(nr) * 1.9 - 0.95; let a = P(s, u, 0.02, -0.33), b = P(s, u, 0.62, -0.33), d = b - a; m.box((a + b) / 2, V3(0.045, 0.06, length(d) / 2), fromTo(V3(0, 0, 1), normalize(d)), color: vermilion * 0.8, mat: WOOD, bevel: 0.008, ao: 0.6)
            m.box(a, V3(0.052, 0.066, 0.02), fromTo(V3(0, 0, 1), normalize(d)), color: V3(0.80, 0.66, 0.34), mat: WOOD, bevel: 0.005) }
        var pts: [V3] = [], r: [Float] = []; for k in 0...12 { let v = Float(k) / 12; pts.append(P(s, 1, v, 0.10)); r.append(0.15) }
        m.tube(pts, r, sides: 8, color: V3(0.8, 0.8, 0.85), mat: TILE); m.lathe(pts[0] + V3(0, -0.1, 0), [V2(0, 0.42), V2(0.16, 0.3), V2(0.2, 0.1), V2(0.14, -0.05)].reversed(), sides: 10, color: V3(0.7, 0.7, 0.75), mat: TILE)
        // wind bell
        let c = P(s, 1, 0, -0.4); m.lathe(c + V3(0, -0.4, 0), [V2(0.13, 0), V2(0.11, 0.2), V2(0.03, 0.3), V2(0.01, 0.45)], sides: 10, color: V3(0.42, 0.33, 0.14), mat: WOOD | Int(MATF_METAL))
    }
}

/// Five-storey pagoda, ~36 m tall, standing on a stone platform
func makePagoda() -> Mesh {
    let m = Mesh("pagoda")
    m.box(V3(0, -1.4, 0), V3(10.5, 2.1, 10.5), color: V3(1, 1, 1), mat: STONEM, bevel: 0.12); m.box(V3(0, 0.78, 0), V3(10.9, 0.14, 10.9), color: V3(1.0, 0.98, 0.94), mat: STONE, bevel: 0.05)
    m.box(V3(0, 1.1, 0), V3(7.2, 0.4, 7.2), color: V3(1, 1, 1), mat: STONE, bevel: 0.08)
    for k in 0..<6 { m.box(V3(0, 0.78 - Float(k) * 0.30, 11.0 + Float(k) * 0.40), V3(2.6, 0.16, 0.42), color: V3(0.95, 0.95, 0.92), mat: STONEM, bevel: 0.03) }
    var y: Float = 1.5, hw: Float = 5.0
    for f in 0..<5 {
        let h: Float = f == 0 ? 4.3 : 3.0, ev = hw + 3.7 - Float(f) * 0.12
        m.box(V3(0, y + h / 2, 0), V3(hw - 0.12, h / 2, hw - 0.12), color: plaster, mat: Int(MAT_CLOTH), bevel: 0.02, uvScale: 0.3, ao: 0.85)
        for s in 0..<4 {
            let q = Quat(angle: Float(s) * .pi / 2, axis: up); func T(_ p: V3) -> V3 { q.act(p) + V3(0, y, 0) }
            for c in 0..<4 { let x = (Float(c) / 3 * 2 - 1) * hw; if c < 3 { m.lathe(T(V3(x, 0, hw)), [V2(0.24, 0), V2(0.23, h)], sides: 16, color: vermilion, mat: WOOD, uv: V2(0.8, 0.4)) } }
            for yy in [Float(0.16), h * 0.62, h - 0.2] { m.box(T(V3(0, yy, hw)), V3(hw, 0.14, 0.13), q, color: vermilion, mat: WOOD) }
            // doors and latticed windows
            let dh = h * 0.28
            for d in [Float(-1), 1] { m.box(T(V3(d * hw / 6.4, dh + 0.25, hw + 0.02)), V3(hw / 6.8, dh, 0.06), q, color: darkWood, mat: WOOD); for r in 0..<4 { m.box(T(V3(d * hw / 6.4, 0.45 + Float(r) * dh * 0.55, hw + 0.085)), V3(hw / 7.4, 0.035, 0.02), q, color: V3(0.55, 0.38, 0.13), mat: WOOD | Int(MATF_METAL), bevel: 0.006) } }
            for d in [Float(-1), 1] {
                m.box(T(V3(d * hw * 0.667, dh + 0.25, hw - 0.02)), V3(hw / 4.4, dh * 0.8, 0.03), q, color: V3(0.95, 0.50, 0.16), mat: WOOD | Int(MATF_EMISSIVE), bevel: 0.004)
                for b in 0..<11 { m.box(T(V3(d * hw * 0.667 + (Float(b) / 10 - 0.5) * hw / 2.25, dh + 0.25, hw + 0.05)), V3(0.045, dh * 0.82, 0.045), q, color: V3(0.07, 0.10, 0.065), mat: WOOD, bevel: 0.008) } }
            // bracket clusters (tokyō) under the eaves
            for c in 0..<4 { let x = (Float(c) / 3 * 2 - 1) * hw
                for t in 0..<3 { let tt = Float(t); m.box(T(V3(x, h + 0.10 + tt * 0.27, hw + 0.12 + tt * 0.42)), V3(0.52 + tt * 0.1, 0.085, 0.11), q, color: vermilion, mat: WOOD, ao: 0.75); m.box(T(V3(x, h - 0.02 + tt * 0.27, hw + 0.25 + tt * 0.36)), V3(0.10, 0.08, 0.40), q, color: vermilion * 0.9, mat: WOOD, ao: 0.7)
                    for e in [Float(-1), 0, 1] { m.box(T(V3(x + e * (0.42 + tt * 0.1), h + 0.21 + tt * 0.27, hw + 0.12 + tt * 0.42)), V3(0.11, 0.055, 0.13), q, color: V3(0.75, 0.62, 0.36), mat: WOOD, ao: 0.75) } } }
            // balcony with railing
            let bw = hw + (f == 0 ? 1.6 : 0.95); m.box(T(V3(0, 0.02, bw - 0.45)), V3(bw, 0.09, 0.5), q, color: darkWood * 1.6, mat: WOOD)
            if f > 0 || s != 0 { for r in [Float(0.38), 0.80] { m.box(T(V3(0, r, bw - 0.06)), V3(bw + 0.18, 0.045, 0.045), q, color: vermilion, mat: WOOD, bevel: 0.012) } }
            let np = 9; for p in 0..<np { if f == 0 && s == 0 && abs(p - 4) < 2 { continue }; let x = (Float(p) / Float(np - 1) * 2 - 1) * (bw - 0.06); m.box(T(V3(x, 0.42, bw - 0.06)), V3(0.05, 0.42, 0.05), q, color: vermilion, mat: WOOD, bevel: 0.01); if p == 0 { m.lathe(T(V3(x, 0.84, bw - 0.06)), [V2(0.06, 0), V2(0.10, 0.08), V2(0.07, 0.18), V2(0, 0.27)], sides: 10, color: V3(0.6, 0.45, 0.18), mat: WOOD | Int(MATF_METAL)) } }
        }
        let last = f == 4; roof(m, y: y + h + 0.72, eave: ev, top: last ? 0.35 : hw - 0.75, rise: last ? 3.5 : 1.85, lift: 0.95)
        y += h + (last ? 4.1 : 2.45); hw -= 0.48
    }
    // sōrin finial with nine rings
    let gold = V3(0.66, 0.48, 0.18), G = WOOD | Int(MATF_METAL)
    m.box(V3(0, y + 0.2, 0), V3(0.65, 0.38, 0.65), color: gold * 0.8, mat: G, bevel: 0.05); m.lathe(V3(0, y + 0.55, 0), [V2(0.6, 0), V2(0.5, 0.3), V2(0.12, 0.5), V2(0.09, 8.4), V2(0, 8.7)], sides: 16, color: gold, mat: G)
    for k in 0..<9 { let r = 0.62 - Float(k) * 0.032; m.lathe(V3(0, y + 1.5 + Float(k) * 0.58, 0), [V2(r - 0.08, 0), V2(r, 0.05), V2(r, 0.14), V2(r - 0.08, 0.19), V2(r - 0.08, 0)], sides: 20, color: gold, mat: G); for a in 0..<4 { m.box(V3(0, y + 1.6 + Float(k) * 0.58, 0), V3(r - 0.04, 0.03, 0.03), Quat(angle: Float(a) * .pi / 4, axis: up), color: gold, mat: G, bevel: 0.005) } }
    m.lathe(V3(0, y + 7.6, 0), [V2(0, 0), V2(0.25, 0.14), V2(0.3, 0.35), V2(0.16, 0.6), V2(0, 0.85)], sides: 16, color: gold, mat: G)
    return m
}

let CARVED = Int(MAT_ROCK) | Int(MATF_TRIPLANAR) | Int(MATF_MOSSY)
func makeLantern() -> Mesh {
    let m = Mesh("lantern"), c = V3(0.95, 0.94, 0.9), ph = Float.pi / 6
    m.lathe(V3(0, -0.4, 0), [V2(0.46, 0), V2(0.46, 0.52), V2(0.40, 0.6), V2(0, 0.6)], sides: 6, color: c, mat: CARVED, smooth: false, phase: ph)
    m.lathe(V3(0, 0.18, 0), [V2(0.24, 0), V2(0.17, 0.10), V2(0.155, 0.42), V2(0.19, 0.46), V2(0.19, 0.52), V2(0.155, 0.56), V2(0.17, 0.88), V2(0.24, 0.96)], sides: 18, color: c, mat: CARVED)
    m.lathe(V3(0, 1.12, 0), [V2(0.16, 0), V2(0.42, 0.14), V2(0.42, 0.24), V2(0.30, 0.26), V2(0, 0.26)], sides: 6, color: c, mat: CARVED, smooth: false, phase: ph)
    for k in 0..<6 { let a = Float(k) * .pi / 3 + ph; m.box(V3(cos(a) * 0.25, 1.57, sin(a) * 0.25), V3(0.045, 0.21, 0.045), Quat(angle: -a, axis: up), color: c, mat: CARVED, bevel: 0.01) }
    m.lathe(V3(0, 1.38, 0), [V2(0.19, 0), V2(0.19, 0.38)], sides: 6, color: V3(1.0, 0.50, 0.15), mat: WOOD | Int(MATF_EMISSIVE), smooth: false, phase: ph)
    m.lathe(V3(0, 1.76, 0), [V2(0, 0), V2(0.5, 0.02), V2(0.56, 0.12), V2(0.38, 0.20), V2(0.20, 0.34), V2(0.12, 0.42)], sides: 6, color: c, mat: CARVED, smooth: false, phase: ph)
    m.lathe(V3(0, 2.16, 0), [V2(0.08, 0), V2(0.14, 0.04), V2(0.13, 0.14), V2(0, 0.30)], sides: 12, color: c, mat: CARVED)
    return m
}
func makeStep() -> Mesh { let m = Mesh("step"); m.box(V3(0, -0.24, 0), V3(2.0, 0.26, 0.34), color: V3(0.95, 0.95, 0.92), mat: CARVED, bevel: 0.035); return m }
/// Wooden pier reaching towards the torii
func makePier() -> Mesh {
    let m = Mesh("pier"); var r = RNG(5); let c = V3(0.36, 0.27, 0.19)
    for k in 0..<52 { m.box(V3(r.r(-0.03, 0.03), 0.62 + r.r(-0.008, 0.008), -Float(k) * 0.272), V3(1.15 + r.r(-0.05, 0.05), 0.03, 0.126), Quat(angle: r.r(-0.012, 0.012), axis: up), color: c * r.r(0.7, 1.15), mat: WOOD, bevel: 0.008) }
    for s in [Float(-1), 1] { m.box(V3(s * 0.9, 0.52, -6.9), V3(0.08, 0.08, 7.1), color: c * 0.7, mat: WOOD)
        for k in 0..<6 { let z = -Float(k) * 2.75 - 0.2; m.lathe(V3(s * 1.08, -3, z), [V2(0.13, 0), V2(0.12, k % 1 == 0 ? 4.25 : 3.7), V2(0.09, 4.3), V2(0, 4.3)], sides: 12, color: c * 0.72, mat: WOOD, uv: V2(0.5, 0.4)); if k < 5 { var p: [V3] = []; for j in 0...10 { let t = Float(j) / 10; p.append(V3(s * 1.08, 1.12 - 0.2 * (1 - pow(2 * t - 1, 2)), z - t * 2.75)) }; m.tube(p, [Float](repeating: 0.022, count: 11), sides: 6, color: V3(1, 0.9, 0.75), mat: Int(MAT_STRAW), uv: V2(0.1, 1)) } } }
    return m
}

// ---------------------------------------------------------------- trees
struct TreeModel { var wood: [Mesh]; var leaf: [Mesh]; var kind: Int; var size: V2 }   // three LODs. kind = foliage layer
private let LEAF = 0x10000

private struct Card { var p: V3, d: V3, n: V3, s: Float, shade: Float, ao: Float }
private func emitCards(_ cards: [Card], kind: Int, crown: V3, crownR: V3, every: Int, scale: Float, seed: Int) -> Mesh {
    let m = Mesh("leaf"); var r = RNG(seed)
    for k in stride(from: 0, to: cards.count, by: every) {
        let c = cards[k], d = normalize(c.d); var sd = cross(d, c.n); if length(sd) < 0.01 { sd = cross(d, V3(0.3, 0.5, 0.8)) }; sd = normalize(sd); let n = normalize(cross(sd, d)), s = c.s * scale
        let col = rgba(V3(repeating: 1) * 0 + V3(c.shade, c.shade * r.r(0.86, 1.06), c.shade), c.ao), flip = r.f() < 0.5; let droop = kind == 2 ? Float(0.16) : 0.10
        var ids: [UInt32] = []
        for (x, y) in [(Float(-0.5), Float(0)), (0.5, 0), (0.5, 1), (-0.5, 1)] {
            let p = c.p + sd * (x * s) + d * (y * s - s * 0.08) - up * (y * y * s * droop) + n * (abs(x) * -0.12 * s)
            let o = normalize((p - crown) / crownR); let bn = normalize(o * (kind == 2 ? 0.65 : 0.85) + n * (dot(n, o) < 0 ? -0.35 : 0.35) + up * 0.12); ids.append(m.add(p, bn, V2(flip ? 0.5 - x : 0.5 + x, 1 - y), col, kind | LEAF))
        }
        m.quad(ids[0], ids[1], ids[2], ids[3])
    }
    return m
}

func makeBroadleaf(_ seed: Int, kind: Int, height H: Float, spread: Float) -> TreeModel {
    var r = RNG(seed); var cards: [Card] = []; let wood = [Mesh("wood"), Mesh("wood"), Mesh("wood")]; let bark = kind == 0 ? V3(0.82, 0.76, 0.72) : V3(1.05, 1.0, 0.92); var ends: [(V3, V3)] = []
    func grow(_ p0: V3, _ d0: V3, _ rad: Float, _ len: Float, _ depth: Int) {
        let segs = depth == 0 ? 9 : (depth == 1 ? 7 : 4); var p = p0, d = normalize(d0), pts = [p0], rr = [rad * (depth == 0 ? 1.55 : 1)]
        let endR = rad * (depth >= 3 ? 0.3 : 0.55); var kids: [(V3, V3, Float)] = []
        for k in 1...segs { let t = Float(k) / Float(segs); d = normalize(d + r.dir() * (depth == 0 ? 0.13 : 0.24) + up * (depth == 0 ? 0.05 : (depth == 1 ? 0.045 : 0.02))); if depth > 0 { d = normalize(V3(d.x, d.y * 0.93, d.z)) }; p += d * (len / Float(segs)); pts.append(p); rr.append(lerp(rad, endR, t) + (depth == 0 ? rad * 0.55 * exp(-t * 14) : 0)); if t > (depth == 0 ? 0.42 : 0.28) { kids.append((p, d, lerp(rad, endR, t))) } }
        let sides = [12, 8, 5, 4][min(depth, 3)]; let col = bark
        wood[0].tube(pts, rr, sides: sides, color: col, mat: Int(MAT_BARK), uv: V2(depth == 0 ? 2 : 1, depth == 0 ? 0.35 : 0.5)); if depth <= 2 { wood[1].tube(pts, rr, sides: max(sides / 2, 3), color: col, mat: Int(MAT_BARK), uv: V2(1, 0.5)) }; if depth <= 1 { wood[2].tube([pts[0], pts[segs / 2], pts[segs]], [rr[0], rr[segs / 2], rr[segs]], sides: 3, color: col, mat: Int(MAT_BARK)) }
        if depth >= 2 { for (q, dd, _) in kids { ends.append((q, dd)) } }
        if depth < 3 {
            let n = depth == 0 ? 8 : (depth == 1 ? 6 : 4); var az = r.r(0, 6.28)
            for c in 0..<n { let k = kids[min(kids.count - 1, c * kids.count / n)]; az += 2.4 + r.r(-0.4, 0.4); let side = normalize(cross(k.1, abs(k.1.y) < 0.9 ? up : V3(1, 0, 0))), o = Quat(angle: az, axis: k.1).act(side); let a: Float = depth == 0 ? r.r(0.75, 1.15) : r.r(0.5, 0.95); var nd = k.1 * cos(a) + o * sin(a); if depth == 0 { nd = normalize(V3(nd.x * spread, nd.y + 0.12, nd.z * spread)) }
                grow(k.0, nd, k.2 * r.r(0.5, 0.68), len * (depth == 0 ? r.r(0.55, 0.78) * spread : r.r(0.45, 0.66)), depth + 1) }
            if depth == 0 { grow(p, d, endR * 0.8, len * 0.5, 1) }
        }
    }
    grow(V3(0, -0.3, 0), normalize(V3(r.r(-0.12, 0.12), 1, r.r(-0.12, 0.12))), H * 0.026, H * 0.58, 0)
    var lo = V3(repeating: 1e9), hi = V3(repeating: -1e9); for e in ends { lo = min(lo, e.0); hi = max(hi, e.0) }; let cc = (lo + hi) / 2 - V3(0, (hi.y - lo.y) * 0.18, 0), cr = (hi - lo) / 2 + 0.5
    let per = max(1, 3400 / max(ends.count, 1) + 1)
    for e in ends { for _ in 0..<per { let o = normalize(e.0 - cc); let p = e.0 + r.dir() * 0.38; let d = normalize(e.1 * 0.7 + r.dir() * 0.9 + o * 0.5 + V3(0, -0.12, 0)); let rel = length((p - cc) / cr); cards.append(Card(p: p, d: d, n: normalize(up * 0.8 + o * 0.5 + r.dir() * 0.75), s: r.r(0.60, 0.95) * (H / 10) * (kind == 1 ? 0.85 : 1), shade: r.r(0.7, 1.0), ao: lerp(0.28, 1, sstep(0.3, 0.95, rel)) * lerp(0.7, 1, sstep(lo.y, hi.y, p.y)))) } }
    for k in stride(from: cards.count - 1, to: 0, by: -1) { cards.swapAt(k, Int(r.f() * Float(k + 1)) % (k + 1)) }
    return TreeModel(wood: wood, leaf: [emitCards(cards, kind: kind, crown: cc, crownR: cr, every: 1, scale: 1, seed: seed), emitCards(cards, kind: kind, crown: cc, crownR: cr, every: 3, scale: 1.55, seed: seed), emitCards(cards, kind: kind, crown: cc, crownR: cr, every: 14, scale: 3.0, seed: seed)], kind: kind, size: V2(max(abs(lo.x), max(hi.x, max(abs(lo.z), hi.z))) + 1, hi.y + 1))
}

func makeCedar(_ seed: Int, height H: Float) -> TreeModel {
    var r = RNG(seed); let wood = [Mesh("wood"), Mesh("wood"), Mesh("wood")]; var cards: [Card] = []; var pts: [V3] = [], rr: [Float] = []; var p = V3(0, -0.4, 0), d = up
    for k in 0...12 { let t = Float(k) / 12; pts.append(p); rr.append(H * 0.0165 * (1 - t * 0.95) + H * 0.011 * exp(-t * 20)); d = normalize(d + r.dir() * 0.022 + up * 0.1); p += d * (H / 12) }
    let col = V3(1.1, 0.80, 0.66); wood[0].tube(pts, rr, sides: 12, color: col, mat: Int(MAT_BARK), uv: V2(2, 0.28)); wood[1].tube(pts, rr, sides: 6, color: col, mat: Int(MAT_BARK), uv: V2(1, 0.28)); wood[2].tube([pts[0], pts[6], pts[12]], [rr[0], rr[6], rr[12]], sides: 3, color: col, mat: Int(MAT_BARK))
    func at(_ t: Float) -> V3 { let x = t * 12, k = min(Int(x), 11); return lerp(pts[k], pts[k + 1], x - Float(k)) }
    var t: Float = r.r(0.15, 0.24), az: Float = 0; let t0 = t, wide = H * r.r(0.17, 0.215)
    while t < 0.985 {
        let u = (t - t0) / (1 - t0), L = wide * (pow(1 - u, 0.8) * 0.94 + 0.06) * (0.55 + 0.45 * sstep(0, 0.14, u)) * r.r(0.72, 1.12); az += 2.4 + r.r(-0.35, 0.35); let o = V3(cos(az), 0, sin(az)), b = at(t); var q: [V3] = [], qr: [Float] = []
        let rise = lerp(-0.22, 0.55, u); for k in 0...4 { let s = Float(k) / 4; q.append(b + o * (L * s) + up * (L * (rise * s - 0.30 * s * s + 0.12 * s * s * s))); qr.append(max(0.012, L * 0.014 * (1 - s * 0.85))) }
        wood[0].tube(q, qr, sides: 4, color: col * 0.8, mat: Int(MAT_BARK)); let n = max(4, Int(L * 3.6))
        for k in 0..<n { let s = (Float(k) + 0.55) / Float(n), kk = min(Int(s * 4), 3), pp = lerp(q[kk], q[kk + 1], s * 4 - Float(kk)), dd = normalize(q[kk + 1] - q[kk]); let sd = normalize(cross(dd, up)) * (k % 2 == 0 ? 1 : -1)
            for j in 0..<2 { let dr = normalize(dd * r.r(0.5, 1.0) + sd * r.r(0.15, 0.85) * (j == 0 ? 1 : -0.6) + up * r.r(-0.32, 0.12)); cards.append(Card(p: pp, d: dr, n: normalize(up + r.dir() * 0.55), s: r.r(0.85, 1.30) * (0.62 + 0.38 * (1 - u)) * H / 20, shade: r.r(0.62, 1.0), ao: lerp(0.26, 1, sstep(0.1, 0.95, s)))) } }
        t += r.r(0.0065, 0.0125) * (1 + 0.25 * (1 - u))
    }
    for k in 0..<6 { cards.append(Card(p: at(0.97), d: normalize(up + r.dir() * 0.25), n: V3(cos(Float(k)), 0, sin(Float(k))), s: H * 0.055, shade: 0.95, ao: 1)) }
    for k in stride(from: cards.count - 1, to: 0, by: -1) { cards.swapAt(k, Int(r.f() * Float(k + 1)) % (k + 1)) }
    let cc = V3(0, H * 0.42, 0), cr = V3(wide, H * 0.75, wide); func e(_ ev: Int, _ s: Float) -> Mesh { emitCards(cards, kind: 2, crown: cc, crownR: cr, every: ev, scale: s, seed: seed) }
    return TreeModel(wood: wood, leaf: [e(1, 1), e(4, 1.8), e(13, 3.0)], kind: 2, size: V2(wide * 1.2, H + 0.9))
}

func makeShrub(_ seed: Int) -> TreeModel {
    var r = RNG(seed); var cards: [Card] = []; let wood = [Mesh("wood"), Mesh("wood"), Mesh("wood")]
    for l in 0..<wood.count { var q = RNG(seed + 3); for _ in 0..<(l == 0 ? 9 : 3) { let a = q.r(0, 6.28), b = V3(cos(a) * 0.5, 0.75, sin(a) * 0.5); wood[l].tube([V3(0, -0.15, 0), b * 0.55, b], [0.035, 0.022, 0.01], sides: 4, color: V3(0.8, 0.75, 0.7), mat: Int(MAT_BARK)) } }
    let cc = V3(0, 0.35, 0), cr = V3(0.95, 0.75, 0.95)
    for _ in 0..<420 { var d = r.dir(); d.y = abs(d.y) * 0.95 - 0.1; let rad = pow(r.f(), 0.33) * (0.82 + 0.2 * vnoise(d * 2.2 + Float(seed))); let p = cc + d * cr * rad; cards.append(Card(p: p, d: normalize(d + r.dir() * 0.6 + up * 0.25), n: normalize(d + r.dir() * 0.7), s: r.r(0.30, 0.50), shade: r.r(0.65, 1), ao: lerp(0.22, 1, sstep(0.45, 0.95, rad)) * lerp(0.55, 1, sat(p.y)))) }
    func e(_ ev: Int, _ s: Float) -> Mesh { emitCards(cards, kind: 3, crown: cc, crownR: cr, every: ev, scale: s, seed: seed) }
    return TreeModel(wood: wood, leaf: [e(1, 1), e(4, 1.8), e(12, 2.8)], kind: 3, size: V2(1.25, 1.5))
}
