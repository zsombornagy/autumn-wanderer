import Foundation
import Metal
import simd

// ---------------------------------------------------------------- body: signed distance fields meshed with surface nets
private func smin(_ a: Float, _ b: Float, _ k: Float) -> Float { let h = max(k - abs(a - b), 0) / k; return min(a, b) - h * h * k * 0.25 }
private func cone(_ p: V3, _ a: V3, _ b: V3, _ ra: Float, _ rb: Float) -> Float { let ab = b - a, t = sat(dot(p - a, ab) / dot(ab, ab)); return length(p - a - ab * t) - lerp(ra, rb, t) }
private func ell(_ p: V3, _ c: V3, _ r: V3) -> Float { let q = (p - c) / r, k = length(q); return k < 1e-5 ? -r.min() : (k - 1) * k / length(q / r) }

enum B { static let pelvis = 0, spine = 1, chest = 2, head = 3, thighL = 4, shinL = 5, footL = 6, thighR = 7, shinR = 8, footR = 9, uarmL = 10, foreL = 11, handL = 12, uarmR = 13, foreR = 14, handR = 15 }
private let rest: [V3] = [V3(0, 0.98, 0), V3(0, 1.10, 0), V3(0, 1.28, 0), V3(0, 1.50, 0.005), V3(0.095, 0.94, 0), V3(0.105, 0.50, 0.012), V3(0.11, 0.085, 0), V3(-0.095, 0.94, 0), V3(-0.105, 0.50, 0.012), V3(-0.11, 0.085, 0), V3(0.185, 1.425, 0), V3(0.265, 1.165, -0.01), V3(0.325, 0.93, 0.03), V3(-0.185, 1.425, 0), V3(-0.265, 1.165, -0.01), V3(-0.325, 0.93, 0.03)]
private let boneEnd: [V3] = [V3(0, 1.10, 0), V3(0, 1.28, 0), V3(0, 1.48, 0), V3(0, 1.74, 0.01), rest[5], rest[6], V3(0.11, 0.03, 0.15), rest[8], rest[9], V3(-0.11, 0.03, 0.15), rest[11], rest[12], V3(0.35, 0.83, 0.05), rest[14], rest[15], V3(-0.35, 0.83, 0.05)]

struct SkinMesh { var v: [SkinVertex] = []; var i: [UInt32] = [] }

private func surfaceNet(_ out: inout SkinMesh, lo: V3, hi: V3, h: Float, bones: [Int], mat: Int, color: (V3, V3) -> V3, sdf: @escaping (V3) -> Float) {
    let nx = Int((hi.x - lo.x) / h) + 2, ny = Int((hi.y - lo.y) / h) + 2, nz = Int((hi.z - lo.z) / h) + 2; var d = [Float](repeating: 0, count: nx * ny * nz)
    d.withUnsafeMutableBufferPointer { b in let p = UncheckedBox(b.baseAddress!), f = UncheckedBox(sdf); DispatchQueue.concurrentPerform(iterations: nz) { z in for y in 0..<ny { for x in 0..<nx { p.v[(z * ny + y) * nx + x] = f.v(lo + V3(Float(x), Float(y), Float(z)) * h) } } } }
    var idx = [Int32](repeating: -1, count: nx * ny * nz); let base = out.v.count; func I(_ x: Int, _ y: Int, _ z: Int) -> Int { (z * ny + y) * nx + x }
    for z in 0..<(nz - 1) { for y in 0..<(ny - 1) { for x in 0..<(nx - 1) {
        var c = [Float](repeating: 0, count: 8), m = 0; for k in 0..<8 { c[k] = d[I(x + (k & 1), y + (k >> 1 & 1), z + (k >> 2))]; if c[k] < 0 { m |= 1 << k } }; if m == 0 || m == 255 { continue }
        var s = V3(), n: Float = 0; for a in 0..<8 { for ax in 0..<3 { let b = a | (1 << ax); if b == a { continue }; if (c[a] < 0) != (c[b] < 0) { let t = c[a] / (c[a] - c[b]); var p = V3(Float(a & 1), Float(a >> 1 & 1), Float(a >> 2)); p[ax] += t; s += p; n += 1 } } }
        let p = lo + (V3(Float(x), Float(y), Float(z)) + s / n) * h, e: Float = 0.004; let g = normalize(V3(sdf(p + V3(e, 0, 0)) - sdf(p - V3(e, 0, 0)), sdf(p + V3(0, e, 0)) - sdf(p - V3(0, e, 0)), sdf(p + V3(0, 0, e)) - sdf(p - V3(0, 0, e))))
        var w = bones.map { b -> (Int, Float) in let a = rest[b], q = boneEnd[b], ab = q - a, t = sat(dot(p - a, ab) / dot(ab, ab)), l = length(p - a - ab * t); return (b, 1 / pow(l + 0.02, 5)) }.sorted { $0.1 > $1.1 }; w = Array(w.prefix(4)); let ws = w.reduce(0) { $0 + $1.1 }
        var bi: UInt32 = 0, wi: UInt32 = 0; for (k, q) in w.enumerated() { bi |= UInt32(q.0) << (8 * k); wi |= UInt32(q.1 / ws * 255 + 0.5) << (8 * k) }
        idx[I(x, y, z)] = Int32(out.v.count); out.v.append(SkinVertex(px: p.x, py: p.y, pz: p.z, nx: g.x, ny: g.y, nz: g.z, u: 0, v: 0, color: rgba(color(p, g)), mat: UInt32(mat), bones: bi, weights: wi))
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

private func buildBody() -> SkinMesh {
    var m = SkinMesh(); let CL = Int(MAT_CLOTH) | Int(MATF_TRIPLANAR), SK = Int(MAT_CLOTH) | Int(MATF_SKIN)
    let kimono = V3(0.026, 0.034, 0.062), lapel = V3(0.62, 0.58, 0.48), hak = V3(0.105, 0.088, 0.078), skin = V3(0.52, 0.32, 0.215), hair = V3(0.018, 0.014, 0.012), tabi = V3(0.50, 0.47, 0.40)
    // jacket
    let fold = { (p: V3, k: Float) -> Float in (vnoise(V3(p.x * 9, p.y * 3.5, p.z * 9)) * 0.010 + sin(p.y * 38 + vnoise(p * 7) * 5 + p.x * 12) * 0.0035) * k }
    surfaceNet(&m, lo: V3(-0.30, 0.80, -0.22), hi: V3(0.30, 1.56, 0.24), h: 0.0065, bones: [B.pelvis, B.spine, B.chest, B.uarmL, B.uarmR], mat: CL, color: { p, n in
        let c = abs(abs(p.x) - max(0, (p.y - 1.14) * 0.26)); let inV = sstep(-0.004, 0.004, (p.y - 1.30) * 0.40 - abs(p.x)), fr = sstep(0.05, 0.2, n.z) * sstep(1.09, 1.11, p.y); let e = p.y > 1.30 ? abs(abs(p.x) - (p.y - 1.30) * 0.40) : abs(p.x + (p.y - 1.30) * 0.40); _ = c; return lerp(kimono, lerp(lerp(kimono, skin, inV), lapel, 1 - sstep(0.011, 0.018, e)), fr) }) { p in
        var d = ell(p, V3(0, 1.30, -0.005), V3(0.185, 0.20, 0.125)); d = smin(d, ell(p, V3(0, 1.06, 0), V3(0.160, 0.20, 0.122)), 0.10); d = smin(d, cone(p, V3(-0.165, 1.415, -0.01), V3(0.165, 1.415, -0.01), 0.070, 0.070), 0.09); d = smin(d, cone(p, V3(0, 1.42, -0.015), V3(0, 1.505, -0.012), 0.078, 0.066), 0.05)
        let sk = cone(p, V3(0, 1.02, 0), V3(0, 0.86, 0), 0.150, 0.178); d = smin(d, max(sk, 0.99 - p.y), 0.05); return d + fold(p, 1) }
    // obi
    surfaceNet(&m, lo: V3(-0.23, 0.96, -0.20), hi: V3(0.23, 1.14, 0.24), h: 0.009, bones: [B.pelvis, B.spine], mat: CL, color: { p, _ in abs(p.y - 1.045) < 0.012 ? V3(0.72, 0.58, 0.28) : V3(0.30, 0.045, 0.030) }) { p in
        let q = V2(p.x / 0.182, (p.z) / 0.146), r = (length(q) - 1) * 0.15; let a = max(abs(r) - 0.013, abs(p.y - 1.045) - 0.050) - 0.004; let k = ell(p, V3(0.02, 1.04, 0.165), V3(0.042, 0.030, 0.026)); return smin(a, k, 0.015) + sin(p.y * 160) * 0.0012 }
    // sleeves and hands
    for s in [Float(1), -1] { let L = s > 0, u = L ? B.uarmL : B.uarmR, f = L ? B.foreL : B.foreR, h = L ? B.handL : B.handR, a = rest[u], b = rest[f], c = rest[h]; let dir = normalize(c - b), drop = normalize(V3(s * 0.15, -1, -0.15))
        surfaceNet(&m, lo: min(min(a, b), c) - 0.17, hi: max(max(a, b), c) + 0.15, h: 0.0095, bones: [B.chest, u, f], mat: CL, color: { p, n in dot(p - c, dir) > -0.045 ? V3(0.24, 0.24, 0.27) : kimono }) { p in
            var d = cone(p, a, b, 0.082, 0.080); let end = c - dir * 0.02; d = smin(d, cone(p, b, end, 0.078, 0.088), 0.05); d = smin(d, cone(p, b + drop * 0.04, end + drop * 0.055, 0.045, 0.075), 0.06); d = max(d, dot(p - end, dir) - 0.004); let hollow = cone(p, b + dir * 0.10, end + dir * 0.1 + drop * 0.025, 0.02, 0.085); d = max(d, -hollow); return d + fold(p, 1.1) }
        surfaceNet(&m, lo: c - V3(0.11, 0.17, 0.10), hi: c + V3(0.11, 0.09, 0.14), h: 0.006, bones: [f, h], mat: SK, color: { p, _ in dot(p - c, dir) < -0.005 ? V3(0.06, 0.06, 0.07) : skin }) { p in
            var d = cone(p, c - dir * 0.08, c, 0.030, 0.025); let pl = c + dir * 0.052; d = smin(d, ell(p, pl, V3(0.021, 0.047, 0.037)), 0.02); for k in 0..<4 { let o = V3(0, 0, (Float(k) - 1.5) * 0.0175), k1 = pl + dir * 0.035 + o, k2 = k1 + dir * 0.030 + V3(-s * 0.008, 0, 0), k3 = k2 + V3(-s * 0.024, -0.012, 0); d = smin(d, min(cone(p, k1, k2, 0.0098, 0.009), cone(p, k2, k3, 0.009, 0.0078)), 0.006) }
            d = smin(d, cone(p, pl + V3(0, 0.01, 0.028), pl + V3(-s * 0.012, -0.035, 0.052), 0.011, 0.009), 0.012); return d } }
    // hakama
    for s in [Float(1), -1] { let L = s > 0, t = L ? B.thighL : B.thighR, sh = L ? B.shinL : B.shinR, hp = rest[t], k = rest[sh]
        surfaceNet(&m, lo: V3(s > 0 ? -0.035 : -0.30, 0.13, -0.24), hi: V3(s > 0 ? 0.30 : 0.035, 1.05, 0.25), h: 0.0085, bones: [B.pelvis, t, sh], mat: CL, color: { p, n in hak * (0.85 + 0.3 * sat(p.y)) }) { p in
            let y = p.y, tt = sat((1.0 - y) / 0.85); let cx = lerp(hp.x * 0.92, k.x * 1.18, tt), q = V2(p.x - cx, p.z - 0.004), an = atan2(q.y, q.x); let r = lerp(0.112, 0.152, pow(tt, 0.9)) * (1 + 0.10 * abs(sin(an))); let pleat = abs(sin(an * 6 + 0.4)) * lerp(0.004, 0.024, tt) + vnoise(V3(an * 2, y * 5, s)) * 0.008
            var d = (length(q) - r + pleat) * 0.8; d = max(d, 0.155 - y); d = max(d, y - 1.03); let inner = (length(q) - r + pleat + 0.027) * 0.8; return max(d, -max(inner, y - 0.42)) } }
    // feet: tabi socks and straw sandals
    for s in [Float(1), -1] { let f = s > 0 ? B.footL : B.footR, sh = s > 0 ? B.shinL : B.shinR, a = rest[f]
        surfaceNet(&m, lo: a + V3(-0.085, -0.10, -0.10), hi: a + V3(0.085, 0.26, 0.23), h: 0.0075, bones: [sh, f], mat: CL, color: { p, _ in p.y < 0.026 ? V3(0.40, 0.29, 0.14) : (abs(p.z - 0.075 - abs(p.x - a.x) * 0.6) < 0.010 ? V3(0.16, 0.035, 0.025) : tabi) }) { p in
            var d = cone(p, a + V3(0, 0.22, -0.01), a + V3(0, -0.01, -0.01), 0.050, 0.037); d = smin(d, cone(p, a + V3(0, -0.040, -0.035), a + V3(0, -0.047, 0.125), 0.036, 0.030), 0.035); d = smin(d, ell(p, a + V3(s * 0.006, -0.045, 0.12), V3(0.047, 0.026, 0.055)), 0.02); let q = V3(p.x - a.x, p.y - 0.012, p.z - 0.05), b = V3(abs(q.x) - 0.040, abs(q.y) - 0.009, abs(q.z) - 0.115); return min(d, length(max(b, V3())) + min(b.max(), 0) - 0.010) } }
    // head
    surfaceNet(&m, lo: V3(-0.13, 1.40, -0.17), hi: V3(0.13, 1.82, 0.16), h: 0.0065, bones: [B.chest, B.head], mat: SK, color: { p, n in let hl = p.y > 1.69 - max(0, -p.z) * 0.9 && p.z < 0.075 || p.z < -0.02 && p.y > 1.56; if hl { return hair }; if p.z > 0.06 && abs(p.y - 1.668) < 0.006 && abs(abs(p.x) - 0.034) < 0.018 { return hair }; if p.z > 0.06 && abs(p.y - 1.640) < 0.006 && abs(abs(p.x) - 0.032) < 0.013 { return V3(0.05, 0.035, 0.03) }; if p.z > 0.07 && abs(p.y - 1.572) < 0.006 && abs(p.x) < 0.024 { return V3(0.36, 0.17, 0.13) }; if p.y < 1.575 && p.z > 0.0 && p.y > 1.50 { return lerp(skin, hair * 4, 0.45) }; return skin }) { p in
        var d = ell(p, V3(0, 1.665, -0.012), V3(0.078, 0.100, 0.098)); d = smin(d, ell(p, V3(0, 1.590, 0.026), V3(0.056, 0.072, 0.066)), 0.05); d = smin(d, cone(p, V3(0, 1.42, -0.018), V3(0, 1.57, -0.010), 0.056, 0.051), 0.03); d = smin(d, cone(p, V3(0, 1.648, 0.084), V3(0, 1.606, 0.106), 0.009, 0.013), 0.016); d = smin(d, cone(p, V3(-0.03, 1.665, 0.070), V3(0.03, 1.665, 0.070), 0.013, 0.013), 0.018)
        for s in [Float(-1), 1] { d = max(d, -(length(p - V3(s * 0.032, 1.640, 0.101)) - 0.016)); d = smin(d, ell(p, V3(s * 0.079, 1.632, -0.008), V3(0.010, 0.029, 0.018)), 0.008) }; d = smin(d, cone(p, V3(-0.016, 1.571, 0.082), V3(0.016, 1.571, 0.082), 0.008, 0.008), 0.01); d = smin(d, cone(p, V3(0, 1.70, -0.10), V3(0, 1.70, -0.135), 0.022, 0.032), 0.015); return d }
    // straw hat (kasa)
    let hat = Mesh("hat"), hq = Quat(angle: 0.10, axis: V3(1, 0, 0)), hc = V3(0, 1.655, -0.008); var pr: [V2] = []; for k in 0...14 { let t = Float(k) / 14; pr.append(V2(0.335 * (1 - t) + 0.002, 0.175 * pow(t, 0.86) + 0.010 * sin(t * .pi))) }
    hat.lathe(hc, pr, sides: 56, color: V3(1.0, 0.93, 0.80), mat: Int(MAT_STRAW), q: hq, uv: V2(1, 1.15)); hat.lathe(hc, pr.reversed().map { $0 - V2(0, 0.007) }, sides: 56, color: V3(0.55, 0.48, 0.40), mat: Int(MAT_STRAW), q: hq, uv: V2(1, 1.15))
    var rim: [V3] = []; for k in 0...56 { let a = Float(k) / 56 * 2 * .pi; rim.append(hc + hq.act(V3(cos(a) * 0.336, 0, sin(a) * 0.336))) }; hat.tube(rim, [Float](repeating: 0.0065, count: 57), sides: 6, color: V3(0.7, 0.6, 0.45), mat: Int(MAT_STRAW)); hat.tube([hc + V3(0, 0.17, -0.017), hc + V3(0, 0.19, -0.019)], [0.012, 0.005], sides: 8, color: V3(0.5, 0.1, 0.05), mat: Int(MAT_CLOTH))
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
    let W = 27, H = 26; var p: [V3] = [], q: [V3] = [], last: [V3] = []; var anchors: [V3] = []; private var cons: [(Int, Int, Float, Float)] = []; private var ready = false; let idx: [UInt32]
    private(set) var restP: [V3] = []
    init() {
        var ii: [UInt32] = []
        for j in 0..<26 { for i in 0..<27 { let u = Float(i) / 26, v = Float(j) / 25, a = (u - 0.5) * 2 * 2.35, s = v * 1.12 * (1 - 0.16 * pow(abs(u - 0.5) * 2, 3)); let o = min(s, 0.19), dn = max(s - 0.19, 0); let rx = 0.098 + o * 0.90 + dn * 0.36, rz = 0.088 + o * 0.55 + dn * 0.36; let wav = sin(a * 7) * 0.055 * sstep(0.2, 1, v); restP.append(V3(sin(a) * (rx + wav), 1.512 - o * 0.42 - dn * 0.93, -cos(a) * (rz + wav) - 0.014)) } }
        for j in 0..<25 { for i in 0..<26 { let a = UInt32(j * 27 + i); ii += [a, a + 27, a + 28, a, a + 28, a + 1] } }; idx = ii
        func c(_ a: Int, _ b: Int, _ s: Float) { cons.append((a, b, length(restP[a] - restP[b]), s)) }
        for j in 0..<H { for i in 0..<W { let k = j * W + i; if i + 1 < W { c(k, k + 1, 1) }; if j + 1 < H { c(k, k + W, 1) }; if i + 1 < W && j + 1 < H { c(k, k + W + 1, 0.5); c(k + 1, k + W, 0.5) }; if i + 2 < W { c(k, k + 2, 0.22) }; if j + 2 < H { c(k, k + 2 * W, 0.5) }; if j + 5 < H { c(k, k + 5 * W, 0.22) } } }
        p = restP; q = restP; last = restP
    }
    func step(_ dt: Float, chest: M4, caps: [(V3, V3, Float)], wind: V3, time: Float, ground: Float) {
        func xf(_ v: V3) -> V3 { let r = chest * V4(v, 1); return V3(r.x, r.y, r.z) }
        if !ready || length(xf(restP[0]) - p[0]) > 2 { p = restP.map(xf); q = p; last = p; ready = true }
        last = p; let sub = max(1, Int(ceil(dt * 240))); let h = dt / Float(sub); let drag = exp(-1.9 * h)
        for s in 0..<sub {
            let old = p[0..<W]; _ = old
            for j in 1..<H { for i in 0..<W { let k = j * W + i; let a = p[k - W], b = p[min(k + W, k + (j + 1 < H ? W : 0))], c = p[i > 0 ? k - 1 : k], d = p[i + 1 < W ? k + 1 : k]; var n = cross(d - c, b - a); let l = length(n); n = l > 1e-6 ? n / l : V3(0, 0, 1)
                let v = (p[k] - q[k]) / h; let gust = 0.75 + 0.55 * vnoise(V3(p[k].x * 0.9 - time * 2.2, p[k].y * 1.4, p[k].z * 0.9 + time * 1.5)) + 0.35 * vnoise(p[k] * 3.5 + V3(time * 4, 0, 0)); var rel = wind * gust - v; rel *= min(1, 3.4 / max(length(rel), 1e-3)); rel.y *= 0.4; let f = n * dot(rel, n) * 1.9 + rel * 0.25; let np = p[k] + (p[k] - q[k]) * drag + (V3(0, -9.81, 0) + f) * h * h; q[k] = p[k]; p[k] = np } }
            let t = Float(s + 1) / Float(sub); for i in 0..<W { let tgt = xf(restP[i]); p[i] = last[i] + (tgt - last[i]) * t; q[i] = p[i] }
            for j in 1..<5 { let w: Float = 0.5 - 0.1 * Float(j); for i in 0..<W { let k = j * W + i; let d = (xf(restP[k]) - p[k]) * w; p[k] += d; q[k] += d * 0.8 } }       // keeps the collar on the shoulders
            for _ in 0..<5 {
                for c in cons { let d = p[c.1] - p[c.0], l = length(d); if l < 1e-6 { continue }; let w0: Float = c.0 < W ? 0 : 1, w1: Float = c.1 < W ? 0 : 1; if w0 + w1 == 0 { continue }; let e = d * ((l - c.2) / l * c.3 / (w0 + w1)); p[c.0] += e * w0; p[c.1] -= e * w1 }
                for k in W..<p.count { for c in caps { let ab = c.1 - c.0, t = sat(dot(p[k] - c.0, ab) / dot(ab, ab)), o = p[k] - c.0 - ab * t, l = length(o); if l < c.2 && l > 1e-5 { p[k] += o / l * (c.2 - l); q[k] += (p[k] - q[k]) * 0.25 } }; if p[k].y < ground + 0.03 { p[k].y = ground + 0.03 } }
            }
        }
    }
    func write(_ vb: UnsafeMutablePointer<MeshVertex>, _ pb: UnsafeMutablePointer<V4>) {
        for j in 0..<H { for i in 0..<W { let k = j * W + i; let dx = p[j * W + min(i + 1, W - 1)] - p[j * W + max(i - 1, 0)], dy = p[min(j + 1, H - 1) * W + i] - p[max(j - 1, 0) * W + i]; let n = normalize(cross(dy, dx) + 1e-7)
            let u = Float(i) / Float(W - 1), v = Float(j) / Float(H - 1); let edge = u < 0.02 || u > 0.98; let wear = 0.85 + 0.15 * vnoise(V3(u * 9, v * 9, 3)); let c = edge ? V3(0.30, 0.20, 0.08) : lerp(V3(0.30, 0.022, 0.016), V3(0.20, 0.018, 0.015), v) * wear
            vb[k] = MeshVertex(px: p[k].x, py: p[k].y, pz: p[k].z, nx: n.x, ny: n.y, nz: n.z, u: u * 4.2, v: v * 4, color: rgba(c), mat: UInt32(MAT_CLOTH)); pb[k] = V4(last[k], 1) } }
    }
}

// ---------------------------------------------------------------- procedural animation
final class Hero {
    var pos: V3, heading: Float = .pi, speed: Float = 0, phase: Float = 0, time: Float = 0; var skin = Skin(); let cape = Cape(); let vb, ib, capeIB: MTLBuffer; let count: Int
    private var slopeY: Float, lean: Float = 0, turn: Float = 0, lastHeading: Float = .pi, accel: Float = 0, fade: Float = 0; private var mats = [M4](repeating: matrix_identity_float4x4, count: Int(MAX_BONES)), prev: [M4] = []
    init(_ g: GPU, _ w: World, at: V2) {
        let m = buildBody(); vb = g.device.makeBuffer(bytes: m.v, length: m.v.count * MemoryLayout<SkinVertex>.stride)!; ib = g.device.makeBuffer(bytes: m.i, length: m.i.count * 4)!; count = m.i.count; capeIB = g.device.makeBuffer(bytes: cape.idx, length: cape.idx.count * 4)!; pos = V3(at.x, w.ground(at.x, at.y), at.y); slopeY = pos.y
        if CommandLine.arguments.contains("--verbose") { print("hero vertices", m.v.count) }
    }
    /// move: desired velocity on the ground plane
    func update(_ dt: Float, move: V2, world w: World, wind: V3) {
        time += dt; let want = length(move)
        if want > 0.05 { var d = atan2(move.x, move.y) - heading; d = atan2(sin(d), cos(d)); heading += d * damp(9, dt) }
        speed += (want - speed) * damp(want > speed ? 5 : 8, dt); let f = V3(sin(heading), 0, cos(heading)); var np = pos + f * speed * dt; w.collide(&np, 0.3)
        let gy = w.ground(np.x, np.z), run = max(length(V2(np.x - pos.x, np.z - pos.z)), 1e-4); if (gy < -0.75 && gy < pos.y) || (gy - pos.y) / run > 1.5 && gy - pos.y > 0.35 || length(V2(np.x, np.z + 60)) > 620 { np = pos; speed *= 0.5 }
        let real = dt > 0 ? length(V2(np.x - pos.x, np.z - pos.z)) / dt : 0; pos.x = np.x; pos.z = np.z; slopeY += (gy - slopeY) * damp(14, dt); pos.y = slopeY
        var dh = heading - lastHeading; dh = atan2(sin(dh), cos(dh)); lastHeading = heading; turn += ((dt > 0 ? dh / dt : 0) - turn) * damp(5, dt)
        let mv = min(real, speed + 0.5), act = sstep(0.1, 1.0, mv), rn = sstep(2.6, 4.8, mv); fade += (act - fade) * damp(8, dt); let stride = lerp(lerp(0.9, 1.5, sat(mv / 1.8)), 2.65, rn); phase += mv / stride * dt; phase -= floor(phase)
        pose(w, mv, fade, rn)
        func P(_ b: Int, _ v: V3) -> V3 { let r = mats[b] * V4(v, 1); return V3(r.x, r.y, r.z) }
        let caps: [(V3, V3, Float)] = [(P(0, V3(0, 0.95, 0)), P(1, V3(0, 1.15, 0)), 0.175), (P(1, V3(0, 1.15, 0)), P(2, V3(0, 1.36, -0.01)), 0.172), (P(2, V3(-0.15, 1.415, -0.01)), P(2, V3(0.15, 1.415, -0.01)), 0.088), (P(4, rest[4]), P(4, rest[5]), 0.165), (P(5, rest[5]), P(5, rest[6]), 0.165), (P(7, rest[7]), P(7, rest[8]), 0.165), (P(8, rest[8]), P(8, rest[9]), 0.165), (P(10, rest[10]), P(10, rest[11]), 0.112), (P(11, rest[11]), P(11, rest[12]), 0.118), (P(13, rest[13]), P(13, rest[14]), 0.112), (P(14, rest[14]), P(14, rest[15]), 0.118), (P(0, V3(0.185, 1.045, 0.10)), P(0, V3(0.31, 0.64, -0.42)), 0.06), (P(0, V3(0.175, 1.075, 0.12)), P(0, V3(0.28, 0.82, -0.20)), 0.06)]
        if dt > 0 { cape.step(min(dt, 0.05), chest: mats[B.chest], caps: caps, wind: wind, time: time, ground: w.ground(pos.x, pos.z)) }
        let pv = prev.isEmpty ? mats : prev; withUnsafeMutableBytes(of: &skin) { r in let m = r.bindMemory(to: M4.self); for i in 0..<Int(MAX_BONES) { m[i] = mats[i]; m[i + Int(MAX_BONES)] = pv[i] } }; prev = mats
    }
    func resetGround() { slopeY = pos.y; lastHeading = heading; turn = 0; prev = [] }
    private func pose(_ w: World, _ v: Float, _ act: Float, _ rn: Float) {
        let qH = Quat(angle: heading, axis: up), tau = 2 * Float.pi, br = sin(time * 1.5), amp = act; let X = V3(1, 0, 0), Z = V3(0, 0, 1)
        let duty = lerp(0.62, 0.40, rn), stride = lerp(lerp(0.9, 1.5, sat(v / 1.8)), 2.65, rn), sl = stride * duty
        // feet in the heading frame
        func foot(_ ph0: Float, _ side: Float) -> (V3, Float) { let ph = ph0 - floor(ph0); var z: Float, y: Float = 0, pitch: Float = 0
            if ph < duty { let t = ph / duty; z = lerp(sl / 2, -sl / 2, t); pitch = lerp(-0.32, 0, sstep(0, 0.22, t)) + lerp(0, 0.75, sstep(0.68, 1, t)); y = 0.07 * sstep(0.68, 1, t) } else { let t = (ph - duty) / (1 - duty), e = t * t * (3 - 2 * t); z = lerp(-sl / 2, sl / 2, e); y = 0.07 * (1 - sstep(0, 0.4, t)) + sin(t * .pi) * lerp(0.085, 0.30, rn); pitch = lerp(0.75 + 0.35 * rn, -0.32, sstep(0.05, 0.85, t)) }
            return (V3(side * lerp(0.125, lerp(0.085, 0.05, rn), amp), y * amp, z * amp + (1 - amp) * (side > 0 ? 0.05 : -0.04)), pitch * amp) }
        var fL = foot(phase, 1), fR = foot(phase + 0.5, -1); func gnd(_ p: V3) -> Float { let q = pos + qH.act(V3(p.x, 0, p.z)); return min(max(w.ground(q.x, q.z) - pos.y, -0.35), 0.35) }
        let gL = gnd(fL.0), gR = gnd(fR.0); fL.0.y += gL; fR.0.y += gR
        let c2 = cos(phase * 2 * tau), bob = lerp(-0.018 * c2, 0.045 * cos((phase - duty * 0.5) * 2 * tau + .pi), rn) * amp; let hip = V3(sin((phase - duty / 2) * tau + .pi / 2) * 0.022 * amp * (1 - rn * 0.5), 0.945 + bob - 0.025 * amp - 0.055 * rn + min(gL, gR) * 0.75 + (1 - amp) * br * 0.003, 0)
        let leanF = 0.03 + 0.045 * amp + 0.19 * rn, roll = max(-0.16, min(0.16, -turn * 0.045 * amp)), tw = sin(phase * tau) * lerp(0.10, 0.17, rn) * amp
        let qP = Quat(angle: tw, axis: up) * Quat(angle: leanF * 0.4, axis: X) * Quat(angle: roll * 0.5 + c2 * 0 + sin(phase * tau) * 0.035 * amp, axis: Z), qS = Quat(angle: leanF * 0.8, axis: X) * Quat(angle: roll, axis: Z), qC = Quat(angle: -tw * 1.15, axis: up) * Quat(angle: leanF + br * 0.010, axis: X) * Quat(angle: roll, axis: Z)
        let look = Quat(angle: sin(time * 0.31) * 0.28 * (1 - amp) + max(-0.35, min(0.35, turn * 0.12)), axis: up) * Quat(angle: 0.09 + leanF * 0.25 + sin(time * 0.5) * 0.03, axis: X)
        var P = [V3](repeating: V3(), count: 16), Q = [Quat](repeating: Quat(ix: 0, iy: 0, iz: 0, r: 1), count: 16); P[0] = hip + (rest[0] - V3(0, 0.945, 0)); P[0].y = hip.y + 0.035; Q[0] = qP; P[1] = P[0] + qP.act(rest[1] - rest[0]); Q[1] = qS; P[2] = P[1] + qS.act(rest[2] - rest[1]); Q[2] = qC; P[3] = P[2] + qC.act(rest[3] - rest[2]); Q[3] = look
        // legs: two-bone IK with a knee pole pointing forward
        for (t, f) in [(B.thighL, fL), (B.thighR, fR)] { let h = P[0] + qP.act(rest[t] - rest[0]); let qF = Quat(angle: f.1, axis: X) * Quat(angle: (t == B.thighL ? 1 : -1) * 0.10, axis: up); let pivot = V3(0, -0.07, f.1 > 0 ? 0.12 : -0.04); let an = f.0 + V3(0, 0.085, 0) + (pivot - qF.act(pivot)); let a = length(rest[t+1] - rest[t]), b = length(rest[t+2] - rest[t+1]); var d = an - h; let L = min(length(d), (a + b) * 0.998); d = normalize(d); let ca = (a * a + L * L - b * b) / (2 * a * L), sa = sqrt(max(0, 1 - ca * ca)); var pole = V3((t == B.thighL ? 1 : -1) * 0.10, 0.1, 1); pole = normalize(pole - d * dot(pole, d)); let k = h + d * (a * ca) + pole * (a * sa), e = h + d * L; P[t] = h; P[t+1] = k; P[t+2] = e; Q[t] = fromTo(normalize(rest[t+1] - rest[t]), normalize(k - h)); Q[t+1] = fromTo(normalize(rest[t+2] - rest[t+1]), normalize(e - k)); Q[t+2] = qF }
        // arms
        for (u, s) in [(B.uarmL, Float(1)), (B.uarmR, Float(-1))] { let sw = sin(phase * tau + (s > 0 ? -1 : 1) * .pi / 2 + .pi) ; let hold: Float = s > 0 ? (1 - rn) : 0             // left hand rests on the scabbard unless running
            let swing = sw * lerp(0.42, 0.85, rn) * amp * (1 - hold * 0.85) + 0.06, el = lerp(0.18 + 0.12 * amp, 1.45, rn) + max(0, -sw) * 0.2 * amp; let qu = qC * Quat(angle: -swing + hold * 0.30, axis: X) * Quat(angle: s * (-0.10 + 0.05 * rn) + s * hold * 0.22, axis: Z); let qf = qu * Quat(angle: -el - hold * 0.95, axis: X) * Quat(angle: -s * (0.12 + 0.35 * rn + hold * 0.35), axis: Z); P[u] = P[2] + qC.act(rest[u] - rest[2]); P[u+1] = P[u] + qu.act(rest[u+1] - rest[u]); P[u+2] = P[u+1] + qf.act(rest[u+2] - rest[u+1]); Q[u] = qu; Q[u+1] = qf; Q[u+2] = qf * Quat(angle: hold * 0.2, axis: X) }
        for b in 0..<16 { mats[b] = M4.rigid(qH, pos) * M4.rigid(Q[b], P[b]) * M4.translate(-rest[b]) }
    }
}
