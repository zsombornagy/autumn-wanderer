import Foundation
import Metal
import simd

// ---------------------------------------------------------------- body: signed distance fields meshed with surface nets
private func smin(_ a: Float, _ b: Float, _ k: Float) -> Float { let h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25 }
private func cone(_ p: V3, _ a: V3, _ b: V3, _ ra: Float, _ rb: Float) -> Float { let ab = b - a, t = sat(dot(p - a, ab) / dot(ab, ab)); return length(p - a - ab * t) - lerp(ra, rb, t) }
private func ell(_ p: V3, _ c: V3, _ r: V3) -> Float { let q = (p - c) / r, k = length(q); return k < 1e-5 ? -r.min() : (k - 1) * k / length(q / r) }

enum B { static let pelvis = 0, spine = 1, chest = 2, head = 3, thighL = 4, shinL = 5, footL = 6, thighR = 7, shinR = 8, footR = 9, uarmL = 10, foreL = 11, handL = 12, uarmR = 13, foreR = 14, handR = 15 }
let rest: [V3] = [V3(0, 0.98, 0), V3(0, 1.10, 0), V3(0, 1.28, 0), V3(0, 1.50, 0.005), V3(0.095, 0.94, 0), V3(0.105, 0.50, 0.012), V3(0.11, 0.085, 0), V3(-0.095, 0.94, 0), V3(-0.105, 0.50, 0.012), V3(-0.11, 0.085, 0), V3(0.185, 1.425, 0), V3(0.265, 1.165, -0.01), V3(0.325, 0.93, 0.03), V3(-0.185, 1.425, 0), V3(-0.265, 1.165, -0.01), V3(-0.325, 0.93, 0.03)]
private let boneEnd: [V3] = [V3(0, 1.10, 0), V3(0, 1.28, 0), V3(0, 1.48, 0), V3(0, 1.74, 0.01), rest[5], rest[6], V3(0.11, 0.03, 0.15), rest[8], rest[9], V3(-0.11, 0.03, 0.15), rest[11], rest[12], V3(0.35, 0.83, 0.05), rest[14], rest[15], V3(-0.35, 0.83, 0.05)]

struct SkinMesh { var v: [SkinVertex] = []; var i: [UInt32] = [] }

private func surfaceNet(_ out: inout SkinMesh, lo: V3, hi: V3, h: Float, bones: [Int], mat: Int, part: Int = 0, uv: (V3) -> V2 = { _ in V2() }, color: (V3, V3) -> V3 = { _, _ in V3(1, 1, 1) }, sdf: @escaping (V3) -> Float) {
    let nx = Int((hi.x - lo.x) / h) + 2, ny = Int((hi.y - lo.y) / h) + 2, nz = Int((hi.z - lo.z) / h) + 2; var d = [Float](repeating: 0, count: nx * ny * nz)
    d.withUnsafeMutableBufferPointer { b in let p = UncheckedBox(b.baseAddress!), f = UncheckedBox(sdf); DispatchQueue.concurrentPerform(iterations: nz) { z in for y in 0..<ny { for x in 0..<nx { p.v[(z * ny + y) * nx + x] = f.v(lo + V3(Float(x), Float(y), Float(z)) * h) } } } }
    var idx = [Int32](repeating: -1, count: nx * ny * nz); let base = out.v.count; func I(_ x: Int, _ y: Int, _ z: Int) -> Int { (z * ny + y) * nx + x }
    for z in 0..<(nz - 1) { for y in 0..<(ny - 1) { for x in 0..<(nx - 1) {
        var c = [Float](repeating: 0, count: 8), m = 0; for k in 0..<8 { c[k] = d[I(x + (k & 1), y + (k >> 1 & 1), z + (k >> 2))]; if c[k] < 0 { m |= 1 << k } }; if m == 0 || m == 255 { continue }
        var s = V3(), n: Float = 0; for a in 0..<8 { for ax in 0..<3 { let b = a | (1 << ax); if b == a { continue }; if (c[a] < 0) != (c[b] < 0) { let t = c[a] / (c[a] - c[b]); var p = V3(Float(a & 1), Float(a >> 1 & 1), Float(a >> 2)); p[ax] += t; s += p; n += 1 } } }
        let p = lo + (V3(Float(x), Float(y), Float(z)) + s / n) * h, e: Float = 0.004; let g = normalize(V3(sdf(p + V3(e, 0, 0)) - sdf(p - V3(e, 0, 0)), sdf(p + V3(0, e, 0)) - sdf(p - V3(0, e, 0)), sdf(p + V3(0, 0, e)) - sdf(p - V3(0, 0, e))))
        var w = bones.map { b -> (Int, Float) in let a = rest[b], q = boneEnd[b], ab = q - a, t = sat(dot(p - a, ab) / dot(ab, ab)), l = length(p - a - ab * t); return (b, 1 / pow(l + 0.02, 5)) }.sorted { $0.1 > $1.1 }; w = Array(w.prefix(4)); let ws = w.reduce(0) { $0 + $1.1 }
        var bi: UInt32 = 0, wi: UInt32 = 0; for (k, q) in w.enumerated() { bi |= UInt32(q.0) << (8 * k); wi |= UInt32(q.1 / ws * 255 + 0.5) << (8 * k) }
        let t = uv(p); idx[I(x, y, z)] = Int32(out.v.count); out.v.append(SkinVertex(px: p.x, py: p.y, pz: p.z, nx: g.x, ny: g.y, nz: g.z, u: t.x, v: t.y, color: rgba(color(p, g)), mat: UInt32(mat) | UInt32(part) << 16, bones: bi, weights: wi))
    } } }
    _ = base
    for z in 1..<(nz - 1) { for y in 1..<(ny - 1) { for x in 1..<(nx - 1) { let a = d[I(x, y, z)] < 0
        func q(_ i0: Int, _ i1: Int, _ i2: Int, _ i3: Int, _ flip: Bool) { let v = [idx[i0], idx[i1], idx[i2], idx[i3]]; if v.contains(-1) { return }; let u = v.map { UInt32($0) }; out.i += flip ? [u[0], u[2], u[1], u[0], u[3], u[2]] : [u[0], u[1], u[2], u[0], u[2], u[3]] }
        if a != (d[I(x + 1, y, z)] < 0) { q(I(x, y-1, z-1), I(x, y, z-1), I(x, y, z), I(x, y-1, z), !a) }
        if a != (d[I(x, y + 1, z)] < 0) { q(I(x-1, y, z-1), I(x-1, y, z), I(x, y, z), I(x, y, z-1), !a) }
        if a != (d[I(x, y, z + 1)] < 0) { q(I(x-1, y-1, z), I(x, y-1, z), I(x, y, z), I(x-1, y, z), !a) }
    } } }
}
private func rigid(_ out: inout SkinMesh, _ m: Mesh, _ bone: Int) { let b = UInt32(out.v.count); for v in m.v { out.v.append(SkinVertex(px: v.px, py: v.py, pz: v.pz, nx: v.nx, ny: v.ny, nz: v.nz, u: v.u, v: v.v, color: v.color, mat: v.mat, bones: UInt32(bone), weights: 255)) }; out.i += m.i.map { $0 + b } }

/// Shapes only: colours, patterns, stitching and wrinkles are painted per pixel by hero_fs, selected by `part`
func buildBody() -> SkinMesh {
    var m = SkinMesh(); let CL = Int(MAT_CLOTH) | Int(MATF_TRIPLANAR)
    // big folds that change the silhouette
    let fold = { (p: V3, k: Float) -> Float in (vnoise(V3(p.x * 9, p.y * 3.5, p.z * 9)) * 0.009 + sin(p.y * 34 + vnoise(p * 7) * 5 + p.x * 12) * 0.0028) * k }
    // 1 jacket
    surfaceNet(&m, lo: V3(-0.30, 0.94, -0.22), hi: V3(0.30, 1.56, 0.24), h: 0.0065, bones: [B.pelvis, B.spine, B.chest, B.uarmL, B.uarmR], mat: CL, part: 1) { p in
        var d = ell(p, V3(0, 1.30, -0.008), V3(0.188, 0.20, 0.120)); d = smin(d, ell(p, V3(0, 1.08, 0), V3(0.150, 0.20, 0.112)), 0.11); d = smin(d, cone(p, V3(-0.172, 1.408, -0.014), V3(0.172, 1.408, -0.014), 0.064, 0.064), 0.08); d = smin(d, cone(p, V3(0, 1.42, -0.015), V3(0, 1.505, -0.012), 0.078, 0.062), 0.05)
        // raised lapels, soft overhang above the sash
        if p.z > 0.02 { let e = p.y > 1.285 ? abs(abs(p.x) - (p.y - 1.285) * 0.46) : abs(p.x + (p.y - 1.285) * 0.46); d -= 0.0055 * (1 - sstep(0.014, 0.024, e)) }
        d -= 0.013 * exp(-pow((p.y - 1.125) * 17, 2)); return max(d + fold(p, 1), 0.965 - p.y) }
    // 3 sash with a knot at the side
    surfaceNet(&m, lo: V3(-0.23, 0.96, -0.20), hi: V3(0.23, 1.14, 0.24), h: 0.0085, bones: [B.pelvis, B.spine], mat: CL, part: 3) { p in
        let q = V2(p.x / 0.180, p.z / 0.142), r = (length(q) - 1) * 0.15, a = max(abs(r) - 0.013, abs(p.y - 1.045) - 0.052) - 0.004
        let k = min(ell(p, V3(-0.085, 1.045, 0.140), V3(0.034, 0.026, 0.022)), min(cone(p, V3(-0.085, 1.04, 0.145), V3(-0.125, 0.975, 0.150), 0.013, 0.022), cone(p, V3(-0.080, 1.04, 0.147), V3(-0.072, 0.968, 0.162), 0.013, 0.021))); return smin(a, k, 0.012) }
    // 8 scarf: a loose double wrap that hides the collar of the cape
    surfaceNet(&m, lo: V3(-0.17, 1.42, -0.17), hi: V3(0.17, 1.60, 0.19), h: 0.0075, bones: [B.chest, B.head], mat: CL, part: 8) { p in
        func ring(_ y: Float, _ tilt: Float, _ R: Float, _ r: Float, _ z: Float) -> Float { let q = p - V3(0, y + tilt * p.z, z), l = length(V2(q.x, q.z * 0.93)), an = atan2(q.x, q.z); let rr = r * (1 + 0.16 * sin(an * 3 + y * 40) + 0.08 * sin(an * 7)); return length(V2(l - R, q.y * 0.86)) - rr }
        return smin(ring(1.492, -0.30, 0.094, 0.034, 0.000), ring(1.528, -0.16, 0.083, 0.027, -0.002), 0.012) * 0.85 }
    for s in [Float(1), -1] { let L = s > 0, u = L ? B.uarmL : B.uarmR, f = L ? B.foreL : B.foreR, h = L ? B.handL : B.handR, a = rest[u], b = rest[f], c = rest[h], dir = normalize(c - b), drop = normalize(V3(s * 0.15, -1, -0.15)), end = c - dir * 0.045
        // 2 wide sleeves
        surfaceNet(&m, lo: min(min(a, b), c) - 0.17, hi: max(max(a, b), c) + 0.15, h: 0.0085, bones: [B.chest, u, f], mat: CL, part: 2, uv: { p in V2(max(0, -dot(p - end, dir)), 0) }) { p in
            var d = cone(p, a, b, 0.074, 0.070); d = smin(d, cone(p, b, end, 0.068, 0.078), 0.05); d = smin(d, cone(p, b + drop * 0.05, end + drop * 0.070, 0.036, 0.062), 0.06); d = max(d, dot(p - end, dir) - 0.002); let hollow = cone(p, b + dir * 0.06, end + dir * 0.1 + drop * 0.035, 0.02, 0.078); d = max(d, -hollow); return d + fold(p, 1.2) }
        // 5 hands: relaxed, slightly curled fingers
        surfaceNet(&m, lo: c - V3(0.12, 0.18, 0.11), hi: c + V3(0.12, 0.13, 0.15), h: 0.0052, bones: [f, h], mat: Int(MAT_CLOTH), part: 5, uv: { p in V2(dot(p - c, dir), 0) }) { p in
            var d = cone(p, c - dir * 0.12, c, 0.034, 0.0245); let pl = c + dir * 0.048; d = smin(d, ell(p, pl, V3(0.0185, 0.046, 0.036)), 0.022)
            for k in 0..<4 { let kf = Float(k), o = V3(0, 0, (1.5 - kf) * 0.0178), len: Float = [0.94, 1.06, 1.0, 0.80][k], k1 = pl + dir * (0.030 - 0.004 * abs(kf - 1.2)) + o, k2 = k1 + (dir * 0.034 + V3(-s * 0.006, 0, 0)) * len, k3 = k2 + (dir * 0.020 + V3(-s * 0.013, 0, 0)) * len, k4 = k3 + (dir * 0.009 + V3(-s * 0.017, 0, 0)) * len; d = smin(d, min(cone(p, k1, k2, 0.0100, 0.0088), min(cone(p, k2, k3, 0.0090, 0.0080), cone(p, k3, k4, 0.0080, 0.0068))), 0.005) }
            let t0 = pl + V3(0, 0.018, 0.024), t1 = t0 + dir * 0.030 + V3(-s * 0.010, 0, 0.018), t2 = t1 + dir * 0.026 + V3(-s * 0.010, 0, 0.002); d = smin(d, min(cone(p, t0, t1, 0.0130, 0.0102), cone(p, t1, t2, 0.0102, 0.0080)), 0.010); return d } }
    // 4 hakama: two wide pleated legs that melt into one skirt below the sash
    surfaceNet(&m, lo: V3(-0.32, 0.13, -0.26), hi: V3(0.32, 1.05, 0.27), h: 0.0080, bones: [B.pelvis, B.thighL, B.shinL, B.thighR, B.shinR], mat: CL, part: 4) { p in
        let y = p.y, tt = sat((1.0 - y) / 0.85)
        func leg(_ s: Float, _ inset: Float) -> Float {
            let cx = s * lerp(0.087, 0.120, tt), q = V2(p.x - cx, p.z - 0.004), an = atan2(q.y, q.x * s), r = lerp(0.100, 0.150, pow(tt, 0.95)) * (1 + 0.09 * abs(sin(an)))
            // knife pleats: steep on one side, flat on the other
            let ph = an * 1.75 + 0.3 + 0.10 * vnoise(V3(an, y * 3, s)), saw = ph - floor(ph), pleat = (saw < 0.82 ? saw / 0.82 : (1 - saw) / 0.18) * lerp(0.003, 0.024, tt) + vnoise(V3(an * 2, y * 5, s)) * 0.008
            return (length(q) - r + pleat + inset) * 0.75 }
        let k = 0.004 + 0.15 * sstep(0.60, 0.92, y); var d = smin(leg(1, 0), leg(-1, 0), k); let hem = 0.155 + 0.008 * sin(atan2(p.z, abs(p.x) - 0.12) * 3); d = max(d, max(hem - y, y - 1.02))
        let inner = max(min(leg(1, 0.025), leg(-1, 0.025)), y - 0.42); return max(d, -inner) }
    // 6 feet
    for s in [Float(1), -1] { let f = s > 0 ? B.footL : B.footR, sh = s > 0 ? B.shinL : B.shinR, a = rest[f]
        surfaceNet(&m, lo: a + V3(-0.085, -0.10, -0.10), hi: a + V3(0.095, 0.50, 0.23), h: 0.0068, bones: [sh, f], mat: CL, part: 6) { p in
            var d = cone(p, a + V3(-s * 0.004, 0.44, -0.004), a + V3(0, -0.01, -0.012), 0.068, 0.036); d = smin(d, cone(p, a + V3(0, -0.040, -0.038), a + V3(0, -0.047, 0.115), 0.034, 0.029), 0.035); d = smin(d, ell(p, a + V3(-s * 0.018, -0.046, 0.128), V3(0.021, 0.022, 0.044)), 0.012); d = smin(d, ell(p, a + V3(s * 0.016, -0.048, 0.116), V3(0.033, 0.021, 0.046)), 0.010)
            let q = V3(p.x - a.x, p.y - 0.012, p.z - 0.05), b = V3(abs(q.x) - 0.036 - 0.006 * sstep(-0.05, 0.08, q.z), abs(q.y) - 0.009, abs(q.z) - 0.118); return min(d, length(max(b, V3())) + min(b.max(), 0) - 0.010) } }
    // 7 head
    surfaceNet(&m, lo: V3(-0.13, 1.40, -0.18), hi: V3(0.13, 1.82, 0.16), h: 0.0056, bones: [B.chest, B.head], mat: Int(MAT_CLOTH), part: 7) { p in
        let ax = abs(p.x), q = V3(ax, p.y, p.z); var d = ell(p, V3(0, 1.668, -0.014), V3(0.076, 0.098, 0.097)); d = smin(d, ell(p, V3(0, 1.600, 0.022), V3(0.057, 0.070, 0.064)), 0.045)
        d = smin(d, cone(q, V3(0.052, 1.585, -0.005), V3(0.018, 1.540, 0.066), 0.020, 0.017), 0.030)                  // jaw and chin
        d = smin(d, ell(q, V3(0.043, 1.618, 0.058), V3(0.022, 0.016, 0.018)), 0.022)                                  // cheekbones
        d = smin(d, cone(p, V3(0, 1.42, -0.018), V3(0, 1.57, -0.014), 0.056, 0.050), 0.03)
        d = smin(d, cone(q, V3(0.006, 1.6635, 0.079), V3(0.044, 1.6600, 0.062), 0.011, 0.009), 0.014)                 // brow
        d = max(d, -(ell(q, V3(0.032, 1.641, 0.099), V3(0.021, 0.013, 0.018)))); d = smin(d, ell(q, V3(0.032, 1.640, 0.068), V3(0.0165, 0.0125, 0.0155)), 0.004)        // socket and eyeball
        d = smin(d, cone(p, V3(0, 1.652, 0.084), V3(0, 1.612, 0.103), 0.0075, 0.0105), 0.013); d = smin(d, ell(q, V3(0.011, 1.607, 0.094), V3(0.0085, 0.0070, 0.0090)), 0.007)     // nose
        d = smin(d, cone(q, V3(0, 1.5755, 0.0855), V3(0.017, 1.5725, 0.0785), 0.0062, 0.0045), 0.006); d = smin(d, cone(q, V3(0, 1.5655, 0.0845), V3(0.014, 1.5675, 0.0785), 0.0068, 0.0048), 0.005)   // lips
        d = smin(d, ell(q, V3(0.079, 1.632, -0.010), V3(0.009, 0.029, 0.017)), 0.007); return smin(d, cone(p, V3(0, 1.70, -0.10), V3(0, 1.705, -0.137), 0.022, 0.030), 0.015) }
    // straw hat (kasa)
    let hat = Mesh("hat"), hq = Quat(angle: 0.10, axis: V3(1, 0, 0)), hc = V3(0, 1.655, -0.008); var pr: [V2] = []; for k in 0...14 { let t = Float(k) / 14; pr.append(V2(0.315 * (1 - t) + 0.002, 0.178 * pow(t, 0.86) + 0.010 * sin(t * .pi))) }
    hat.lathe(hc, pr, sides: 56, color: V3(1.0, 0.93, 0.80), mat: Int(MAT_STRAW), q: hq, uv: V2(1, 1.15)); hat.lathe(hc, pr.reversed().map { $0 - V2(0, 0.007) }, sides: 56, color: V3(0.55, 0.48, 0.40), mat: Int(MAT_STRAW), q: hq, uv: V2(1, 1.15))
    var rim: [V3] = []; for k in 0...56 { let a = Float(k) / 56 * 2 * .pi; rim.append(hc + hq.act(V3(cos(a) * 0.316, 0, sin(a) * 0.316))) }; hat.tube(rim, [Float](repeating: 0.0065, count: 57), sides: 6, color: V3(0.7, 0.6, 0.45), mat: Int(MAT_STRAW)); hat.tube([hc + V3(0, 0.17, -0.017), hc + V3(0, 0.19, -0.019)], [0.012, 0.005], sides: 8, color: V3(0.5, 0.1, 0.05), mat: Int(MAT_CLOTH))
    for s in [Float(-1), 1] { hat.tube([V3(s * 0.105, 1.70, 0.0), V3(s * 0.084, 1.60, 0.025), V3(s * 0.05, 1.535, 0.055), V3(0, 1.512, 0.068)], [0.004, 0.004, 0.004, 0.004], sides: 5, color: V3(0.45, 0.04, 0.03), mat: Int(MAT_CLOTH)) }; rigid(&m, hat, B.head)
    // katana and wakizashi worn at the left hip, edge up
    for (len, off, roll) in [(Float(0.72), V3(0.185, 1.045, 0.10), Float(0)), (0.44, V3(0.170, 1.075, 0.125), 0.10)] {
        let k = Mesh("katana"), d = normalize(V3(0.17 + roll, -0.60, -0.78)), x = normalize(cross(d, up)), y = cross(x, d); var pts: [V3] = [], rr: [Float] = []; for j in 0...16 { let t = Float(j) / 16; pts.append(off + d * (t * len) + y * (0.06 * t * t * len * 1.3)); rr.append(0.0165 * (t > 0.97 ? 0.7 : 1)) }
        k.tube(pts, rr, sides: 12, color: V3(0.035, 0.030, 0.034), mat: Int(MAT_WOOD)); k.tube([pts[0] + d * 0.12, pts[0] + d * 0.17], [0.0195, 0.0195], sides: 12, color: V3(0.45, 0.32, 0.10), mat: Int(MAT_CLOTH)); let g = off - d * 0.004; k.tube([g - d * 0.004, g - d * 0.0039, g + d * 0.0039, g + d * 0.004], [0.001, 0.040, 0.040, 0.001], sides: 24, color: V3(0.34, 0.25, 0.11), mat: Int(MAT_WOOD) | Int(MATF_METAL))
        let hl = len * 0.36; var hp: [V3] = [], hr: [Float] = []; for j in 0...28 { let t = Float(j) / 28; hp.append(g - d * (0.005 + t * hl) + y * (-0.02 * t * t)); hr.append(0.0155 + 0.0022 * abs(sin(t * 34))) }; k.tube(hp, hr, sides: 10, color: V3(0.10, 0.085, 0.10), mat: Int(MAT_CLOTH)); k.tube([hp[28], hp[28] - d * 0.014], [0.0185, 0.012], sides: 10, color: V3(0.34, 0.25, 0.11), mat: Int(MAT_WOOD) | Int(MATF_METAL)); rigid(&m, k, B.pelvis)
    }
    return m
}

// ---------------------------------------------------------------- Verlet cloth
final class Cape {
    let W = 27, H = 26, sub = 3; var count: Int { ((W - 1) * sub + 1) * ((H - 1) * sub + 1) }; var p: [V3] = [], q: [V3] = [], last: [V3] = []; var anchors: [V3] = []; private var cons: [(Int, Int, Float, Float)] = []; private var ready = false; let idx: [UInt32]
    private(set) var restP: [V3] = []
    init() {
        var ii: [UInt32] = []
        for j in 0..<26 { for i in 0..<27 { let u = Float(i) / 26, v = Float(j) / 25, a = (u - 0.5) * 2 * 2.35, s = v * 1.12 * (1 - 0.16 * pow(abs(u - 0.5) * 2, 3)); let o = min(s, 0.19), dn = max(s - 0.19, 0); let rx = 0.098 + o * 0.86 + dn * 0.30, rz = 0.088 + o * 0.52 + dn * 0.32; let wav = sin(a * 7.5) * 0.070 * sstep(0.12, 0.8, v); restP.append(V3(sin(a) * (rx + wav), 1.512 - o * 0.42 - dn * 0.93, -cos(a) * (rz + wav) - 0.014)) } }
        let rw = UInt32(26 * 3 + 1); for j in 0..<UInt32(75) { for i in 0..<UInt32(78) { let a = j * rw + i; ii += [a, a + rw, a + rw + 1, a, a + rw + 1, a + 1] } }; idx = ii
        func c(_ a: Int, _ b: Int, _ s: Float) { cons.append((a, b, length(restP[a] - restP[b]), s)) }
        for j in 0..<H { for i in 0..<W { let k = j * W + i; if i + 1 < W { c(k, k + 1, 1) }; if j + 1 < H { c(k, k + W, 1) }; if i + 1 < W && j + 1 < H { c(k, k + W + 1, 0.5); c(k + 1, k + W, 0.5) }; if i + 2 < W { c(k, k + 2, 0.22) }; if j + 2 < H { c(k, k + 2 * W, 0.5) }; if j + 5 < H { c(k, k + 5 * W, 0.22) } } }
        p = restP; q = restP; last = restP
    }
    func step(_ dt: Float, chest: M4, caps: [(V3, V3, Float)], wind: V3, time: Float, ground: Float) {
        func xf(_ v: V3) -> V3 { let r = chest * V4(v, 1); return V3(r.x, r.y, r.z) }
        if !ready || length(xf(restP[0]) - p[0]) > 2 { p = restP.enumerated().map { let k = 1 + 0.32 * sstep(0, 6, Float($0.offset / W)); return xf(V3($0.element.x * k, $0.element.y, $0.element.z * k)) }; q = p;       // start wide, outside the arms
            last = p; ready = true }
        last = p; let sub = max(1, Int(ceil(dt * 240))); let h = dt / Float(sub); let drag = exp(-1.9 * h)
        for s in 0..<sub {
            let old = p[0..<W]; _ = old
            for j in 1..<H { for i in 0..<W { let k = j * W + i; let a = p[k - W], b = p[min(k + W, k + (j + 1 < H ? W : 0))], c = p[i > 0 ? k - 1 : k], d = p[i + 1 < W ? k + 1 : k]; var n = cross(d - c, b - a); let l = length(n); n = l > 1e-6 ? n / l : V3(0, 0, 1)
                let v = (p[k] - q[k]) / h; let gust = 0.75 + 0.55 * vnoise(V3(p[k].x * 0.9 - time * 2.2, p[k].y * 1.4, p[k].z * 0.9 + time * 1.5)) + 0.35 * vnoise(p[k] * 3.5 + V3(time * 4, 0, 0)); var rel = wind * gust - v; let top: Float = 3.3 + max(0, length(wind) - 3.4) * 0.22; rel *= min(1, top / max(length(rel), 1e-3)); rel.y *= 0.4; let f = n * dot(rel, n) * 1.55 + rel * 0.18; let np = p[k] + (p[k] - q[k]) * drag + (V3(0, -9.81, 0) + f) * h * h; q[k] = p[k]; p[k] = np } }
            let t = Float(s + 1) / Float(sub); for i in 0..<W { let tgt = xf(restP[i]); p[i] = last[i] + (tgt - last[i]) * t; q[i] = p[i] }
            for j in 1..<5 { let w: Float = 0.5 - 0.1 * Float(j); for i in 0..<W { let k = j * W + i; let d = (xf(restP[k]) - p[k]) * w; p[k] += d; q[k] += d * 0.8 } }       // keeps the collar on the shoulders
            for _ in 0..<5 {
                for c in cons { let d = p[c.1] - p[c.0], l = length(d); if l < 1e-6 { continue }; let w0: Float = c.0 < W ? 0 : 1, w1: Float = c.1 < W ? 0 : 1; if w0 + w1 == 0 { continue }; let e = d * ((l - c.2) / l * c.3 / (w0 + w1)); p[c.0] += e * w0; p[c.1] -= e * w1 }
                for k in W..<p.count { for c in caps { let ab = c.1 - c.0, t = sat(dot(p[k] - c.0, ab) / dot(ab, ab)), o = p[k] - c.0 - ab * t, l = length(o); if l < c.2 && l > 1e-5 { p[k] += o / l * (c.2 - l); q[k] += (p[k] - q[k]) * 0.25 } }; if p[k].y < ground + 0.03 { p[k].y = ground + 0.03 } }
            }
        }
    }
    /// Bicubic (Catmull-Rom) refinement of the simulation grid: smooth silhouettes without simulating more points
    func write(_ vb: UnsafeMutablePointer<MeshVertex>, _ pb: UnsafeMutablePointer<V4>) {
        let rw = (W - 1) * sub + 1, rh = (H - 1) * sub + 1
        func w(_ t: Float) -> V4 { V4(-0.5 * t + t * t - 0.5 * t * t * t, 1 - 2.5 * t * t + 1.5 * t * t * t, 0.5 * t + 2 * t * t - 1.5 * t * t * t, -0.5 * t * t + 0.5 * t * t * t) }
        func refine(_ src: [V3]) -> [V3] {
            var mid = [V3](repeating: V3(), count: rw * H), out = [V3](repeating: V3(), count: rw * rh)
            for j in 0..<H { for x in 0..<rw { let i = min(x / sub, W - 2), k = w(Float(x - i * sub) / Float(sub)), r = j * W; func g(_ c: Int) -> V3 { c < 0 ? src[r] * 2 - src[r + 1] : (c > W - 1 ? src[r + W - 1] * 2 - src[r + W - 2] : src[r + c]) }; mid[j * rw + x] = g(i - 1) * k.x + g(i) * k.y + g(i + 1) * k.z + g(i + 2) * k.w } }
            for y in 0..<rh { let j = min(y / sub, H - 2), k = w(Float(y - j * sub) / Float(sub)); for x in 0..<rw { func g(_ c: Int) -> V3 { c < 0 ? mid[x] * 2 - mid[rw + x] : (c > H - 1 ? mid[(H - 1) * rw + x] * 2 - mid[(H - 2) * rw + x] : mid[c * rw + x]) }; out[y * rw + x] = g(j - 1) * k.x + g(j) * k.y + g(j + 1) * k.z + g(j + 2) * k.w } }
            return out }
        let a = refine(p), b = refine(last)
        for y in 0..<rh { for x in 0..<rw { let k = y * rw + x, dx = a[y * rw + min(x + 1, rw - 1)] - a[y * rw + max(x - 1, 0)], dy = a[min(y + 1, rh - 1) * rw + x] - a[max(y - 1, 0) * rw + x], n = normalize(cross(dy, dx) + 1e-7), u = Float(x) / Float(rw - 1), v = Float(y) / Float(rh - 1)
            vb[k] = MeshVertex(px: a[k].x, py: a[k].y, pz: a[k].z, nx: n.x, ny: n.y, nz: n.z, u: u * 4.2, v: v * 4, color: rgba(lerp(V3(0.29, 0.021, 0.015), V3(0.19, 0.016, 0.014), v)), mat: UInt32(MAT_CLOTH)); pb[k] = V4(b[k], 1) } }
    }
}
