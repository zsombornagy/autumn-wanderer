import Foundation
import Metal
import simd

struct Placed { var pos: V3; var scale: Float; var q: Quat; var tint: V3 }
struct TreeInst { var p: Placed; var radius: Float; var height: Float }
struct RockInst { var p: Placed; var radius: Float }

/// Everything generated once at start-up: terrain, materials, vegetation and building placement
final class World {
    let g: GPU
    let height, normal, ctrl, treeMap, sunHeight, noise2D, noise3D, waves: MTLTexture
    let matColor, matNormal, fol0, fol1: MTLTexture
    private(set) var h: [Float] = []
    private(set) var path: [V4] = []
    var trees: [[TreeInst]] = []              // per model
    var models: [TreeModel] = []
    var rocks: [[RockInst]] = []
    var rockHi: [Mesh] = [], rockLo: [Mesh] = []
    var props: [(Mesh, [Placed])] = []
    var lights: [(V3, Float, V3)] = []
    var colliders: [V3] = []                  // x, z, radius
    let pagoda = V3(-130, 46, -262)
    let toriiPos = V3(13, 0, 44)
    private var colGrid: [Int: [V3]] = [:]
    private var camGrid: [Int: [V4]] = [:]    // camera obstacles. Spheres: xyz, radius. Cylinders: x, top, z, -radius
    private(set) var obstacles: [V4] = []
    private func obstacle(_ o: V4) { obstacles.append(o); let r = abs(o.w) + 0.5; for x in Int(floor((o.x - r) / 8))...Int(floor((o.x + r) / 8)) { for z in Int(floor((o.z - r) / 8))...Int(floor((o.z + r) / 8)) { camGrid[x * 100003 + z, default: []].append(o) } } }

    init(_ g: GPU, sunDir: V3) {
        self.g = g
        let N = Int(HEIGHT_RES), t0 = Date()
        func log(_ s: String) { if CommandLine.arguments.contains("--verbose") { print(String(format: "[%.2fs] %@", Date().timeIntervalSince(t0), s)) } }
        let hA = g.tex(.r32Float, N, N), hB = g.tex(.r32Float, N, N); height = g.tex(.r32Float, N, N, label: "height"); normal = g.tex(.rg16Snorm, N, N); ctrl = g.tex(.rgba8Unorm, N, N)
        sunHeight = g.tex(.r32Float, 1024, 1024); noise2D = g.tex(.rgba16Unorm, 512, 512, mips: 10); noise3D = g.tex(.rgba8Unorm, 128, 128, depth: 128); waves = g.tex(.rgba16Float, 512, 512, mips: 10)
        let R = 1024, L = Int(MAT_COUNT)
        matColor = g.tex(.rgba8Unorm, R, R, layers: L, mips: 11); matNormal = g.tex(.rgba8Unorm, R, R, layers: L, mips: 11)
        fol0 = g.tex(.rgba8Unorm, 1024, 1024, layers: 4, mips: 8); fol1 = g.tex(.rgba8Unorm, 1024, 1024, layers: 4, mips: 8)
        let td = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rg8Unorm, width: 1024, height: 1024, mipmapped: false); td.usage = .shaderRead; td.storageMode = .shared; treeMap = g.device.makeTexture(descriptor: td)!

        let az = normalize(V2(sunDir.x, sunDir.z))
        g.once { cb in
            let e = cb.makeComputeCommandEncoder()!
            e.textures([noise2D]); e.run(g.kernel("gen_noise2d"), 512, 512); e.textures([waves]); e.run(g.kernel("gen_waves"), 512, 512); e.textures([noise3D]); e.run(g.kernel("gen_cloud_noise"), 128, 128, 128)
            e.textures([hA]); e.bytes((V4(az.x, az.y, 0, 0), V4()), 0); e.run(g.kernel("gen_height_base"), N, N)
            e.textures([hA, hB]); e.run(g.kernel("gen_height_erode"), N, N); e.endEncoding()
            let b = cb.makeBlitCommandEncoder()!; b.generateMipmaps(for: noise2D); b.generateMipmaps(for: waves); b.endEncoding()
        }
        log("noise + terrain")
        h = World.readback(g, hB, N); buildPath()
        var pads: [V4] = [V4(pagoda.x, pagoda.z, 17, pagoda.y)]
        g.once { cb in
            let e = cb.makeComputeCommandEncoder()!; e.textures([hB, height, ctrl]); e.setBuffer(g.device.makeBuffer(bytes: path, length: path.count * 16)!, offset: 0, index: 0); e.bytes(UInt32(path.count), 1); e.setBytes(&pads, length: 16 * pads.count, index: 2); e.bytes(UInt32(pads.count), 3); e.run(g.kernel("gen_height_final"), N, N)
            e.textures([height, normal]); e.run(g.kernel("gen_normals"), N, N); e.endEncoding()
        }
        h = World.readback(g, height, N); log("path")
        g.once { cb in
            let e = cb.makeComputeCommandEncoder()!
            for l in 0..<L { e.textures([matColor]); e.bytes(UInt32(l), 0); e.run(g.kernel("gen_material_color"), R, R) }
            for l in 0..<4 { e.textures([fol0, fol1]); e.bytes(UInt32(l), 0); e.run(g.kernel("gen_foliage"), 1024, 1024) }; e.endEncoding()
            let e2 = cb.makeComputeCommandEncoder()!; for l in 0..<L { e2.textures([matNormal, matColor]); e2.bytes(UInt32(l), 0); e2.run(g.kernel("gen_material_normal"), R, R) }
            for m in 1..<8 { let s = fol0.makeTextureView(pixelFormat: .rgba8Unorm, textureType: .type2DArray, levels: (m - 1)..<m, slices: 0..<4)!, d = fol0.makeTextureView(pixelFormat: .rgba8Unorm, textureType: .type2DArray, levels: m..<(m + 1), slices: 0..<4)!
                for l in 0..<4 { e2.textures([s, d]); e2.bytes(SIMD4<UInt32>(UInt32(l), 0, 0, 0), 0); e2.run(g.kernel("foliage_mip"), 1024 >> m, 1024 >> m) } }
            e2.endEncoding(); let b = cb.makeBlitCommandEncoder()!; b.generateMipmaps(for: matColor); b.generateMipmaps(for: matNormal); b.generateMipmaps(for: fol1); b.endEncoding()
        }
        log("materials"); buildModels(); log("models"); place(); log("placement"); updateSun(sunDir)
    }

    func updateSun(_ s: V3) { g.once { cb in let e = cb.makeComputeCommandEncoder()!; e.textures([height, sunHeight]); e.bytes(V4(s, 0), 0); e.run(g.kernel("gen_sun_height"), 1024, 1024); e.endEncoding() } }

    static func readback(_ g: GPU, _ t: MTLTexture, _ n: Int) -> [Float] {
        let b = g.buffer(n * n * 4); g.once { cb in let e = cb.makeBlitCommandEncoder()!; e.copy(from: t, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(), sourceSize: MTLSize(width: n, height: n, depth: 1), to: b, destinationOffset: 0, destinationBytesPerRow: n * 4, destinationBytesPerImage: n * n * 4); e.endEncoding() }
        return Array(UnsafeBufferPointer(start: b.contents().assumingMemoryBound(to: Float.self), count: n * n))
    }
    /// Same cubic B-spline as heightAt() in the shaders
    func heightAt(_ x: Float, _ z: Float) -> Float {
        let n = Int(HEIGHT_RES), sx = (x / Float(WORLD_SIZE) + 0.5) * Float(n) - 0.5, sz = (z / Float(WORLD_SIZE) + 0.5) * Float(n) - 0.5, ix = Int(floor(sx)), iz = Int(floor(sz)), fx = sx - floor(sx), fz = sz - floor(sz)
        func w(_ f: Float) -> V4 { let g = 1 - f; return V4(g * g * g, 4 - 6 * f * f + 3 * f * f * f, 4 - 6 * g * g + 3 * g * g * g, f * f * f) / 6 }
        let wx = w(fx), wz = w(fz); var r: Float = 0
        return h.withUnsafeBufferPointer { p in for j in 0..<4 { let z = min(max(iz + j - 1, 0), n - 1); var s: Float = 0; for i in 0..<4 { s += wx[i] * p[z * n + min(max(ix + i - 1, 0), n - 1)] }; r += s * wz[j] }; return r }
    }
    func normalAt(_ x: Float, _ z: Float) -> V3 { let e: Float = 1.5; return normalize(V3(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e))) }

    private func buildPath() {
        let c: [V2] = [V2(30, 420), V2(12, 330), V2(5, 262), V2(1.5, 205), V2(-1, 160), V2(-5, 128), V2(-19, 106), V2(-58, 105), V2(-112, 100), V2(-160, 70), V2(-192, 20), V2(-205, -45), V2(-196, -112), V2(-172, -170), V2(-146, -212), V2(-130, -247)]
        var p: [V2] = []
        for k in 1..<(c.count - 2) { for s in 0..<14 { let t = Float(s) / 14, a = c[k-1], b = c[k], d = c[k+1], e = c[k+2]; let x0 = b * 2, x1 = (d - a) * t, x2 = (a * 2 - b * 5 + d * 4 - e) * (t * t), x3 = (b * 3 - a - d * 3 + e) * (t * t * t); p.append((x0 + x1 + x2 + x3) * 0.5) } }
        for s in 0...10 { p.append(c[c.count - 2] + (c[c.count - 1] - c[c.count - 2]) * Float(s) / 10) }
        var hs = p.map { max(heightAt($0.x, $0.y), 1.15) }
        for _ in 0..<26 { var n = hs; for i in 1..<(hs.count - 1) { n[i] = (hs[i-1] + 2 * hs[i] + hs[i+1]) / 4 }; hs = n }
        hs[hs.count - 1] = pagoda.y; for i in 0..<9 { hs[hs.count - 1 - i] = lerp(pagoda.y, hs[hs.count - 1 - i], sstep(3, 9, Float(i))) }
        path = zip(p, hs).map { V4($0.x, $1, $0.y, 1.75) }
    }
    func pathDist(_ p: V2) -> Float { var b: Float = 1e9; for i in 0..<(path.count - 1) { let a = V2(path[i].x, path[i].z), c = V2(path[i+1].x, path[i+1].z), d = c - a, t = sat(dot(p - a, d) / max(dot(d, d), 1e-4)); b = min(b, length(p - a - d * t)) }; return b }

    private func buildModels() {
        var m = [TreeModel?](repeating: nil, count: 10)
        m.withUnsafeMutableBufferPointer { b in let p = UncheckedBox(b)
            DispatchQueue.concurrentPerform(iterations: 10) { i in
                switch i { case 0: p.v[i] = makeBroadleaf(11, kind: 0, height: 10, spread: 1.15); case 1: p.v[i] = makeBroadleaf(23, kind: 0, height: 8, spread: 1.3); case 2: p.v[i] = makeBroadleaf(37, kind: 0, height: 11.5, spread: 1.05)
                case 3: p.v[i] = makeBroadleaf(41, kind: 1, height: 13, spread: 0.92); case 4: p.v[i] = makeBroadleaf(59, kind: 1, height: 11, spread: 1.0)
                case 5: p.v[i] = makeCedar(61, height: 21); case 6: p.v[i] = makeCedar(73, height: 25); case 7: p.v[i] = makeCedar(89, height: 17)
                default: p.v[i] = makeShrub(90 + i) } } }
        models = m.map { $0! }; for t in models { for k in 0..<3 { t.wood[k].upload(g.device); t.leaf[k].upload(g.device) } }
        for k in 0..<6 { let f: Float = [0.75, 0.6, 0.95, 0.5, 1.2, 0.7][k]; let a = makeRock(100 + k * 7, subdiv: 5, flat: f), b = makeRock(100 + k * 7, subdiv: 3, flat: f); a.upload(g.device); b.upload(g.device); rockHi.append(a); rockLo.append(b) }
    }

    private func place() {
        trees = Array(repeating: [], count: models.count); rocks = Array(repeating: [], count: 6); var ao = [Float](repeating: 0, count: 1024 * 1024), kindMap = [Float](repeating: 0.2, count: 1024 * 1024); var rng = RNG(2024)
        func paint(_ p: V2, _ r: Float, _ k: Float, _ gold: Float) { let s = Float(WORLD_SIZE) / 1024, c = (p / Float(WORLD_SIZE) + 0.5) * 1024, n = Int(r / s) + 1; for y in -n...n { for x in -n...n { let X = Int(c.x) + x, Y = Int(c.y) + y; if X < 0 || Y < 0 || X > 1023 || Y > 1023 { continue }; let d = length(V2(Float(X) + 0.5, Float(Y) + 0.5) - c) * s, w = k * (1 - sstep(r * 0.35, r, d)); let i = Y * 1024 + X; if w > 0.05 { kindMap[i] = lerp(kindMap[i], gold, w) }; ao[i] = 1 - (1 - ao[i]) * (1 - w) } } }
        func yaw(_ a: Float) -> Quat { Quat(angle: a, axis: up) }
        func addTree(_ m: Int, _ x: Float, _ z: Float, _ s: Float, _ tint: V3) {
            let y = heightAt(x, z), k = models[m]; trees[m].append(TreeInst(p: Placed(pos: V3(x, y - 0.05, z), scale: s, q: yaw(rng.r(0, 6.28)), tint: tint), radius: k.size.x * s, height: k.size.y * s))
            paint(V2(x, z), k.size.x * s * (m >= 8 ? 0.9 : 1.05), m >= 8 ? 0.3 : (m >= 5 ? 0.85 : 0.75), m < 3 ? 0.08 : (m < 5 ? 0.95 : 0.45)); if m < 8 { colliders.append(V3(x, z, 0.032 * k.size.y * s * 0.6 + 0.25)); obstacle(V4(x, y + k.size.y * s * 0.8, z, -(0.032 * k.size.y * s * 0.6 + 0.05))) }
        }
        func maple() -> V3 { let t = rng.f(); return t < 0.62 ? lerp(V3(0.62, 0.052, 0.018), V3(0.80, 0.13, 0.022), rng.f()) : lerp(V3(0.86, 0.23, 0.028), V3(0.88, 0.38, 0.045), rng.f()) }
        func ginkgo() -> V3 { lerp(V3(0.92, 0.60, 0.065), V3(0.82, 0.66, 0.11), rng.f()) }; func cedar() -> V3 { lerp(V3(0.100, 0.135, 0.050), V3(0.165, 0.175, 0.062), rng.f()) }
        func shrub() -> V3 { let t = rng.f(); return t < 0.6 ? lerp(V3(0.16, 0.21, 0.06), V3(0.26, 0.26, 0.07), rng.f()) : (t < 0.85 ? V3(0.55, 0.13, 0.04) : V3(0.62, 0.36, 0.07)) }
        // hand-placed trees that frame the opening shot
        let hero: [(Int, Float, Float, Float, V3)] = [(0, -13, 139, 1.12, V3(0.74, 0.085, 0.018)), (1, -21, 152, 1.15, V3(0.82, 0.16, 0.022)), (2, -27, 132, 1.0, V3(0.66, 0.055, 0.018)), (3, 17, 121, 1.0, V3(0.92, 0.60, 0.065)), (1, 25, 135, 1.1, V3(0.86, 0.25, 0.03)), (4, 31, 117, 1.05, V3(0.88, 0.63, 0.085)), (0, 12, 176, 0.95, V3(0.72, 0.08, 0.018)), (2, -13, 185, 0.95, V3(0.84, 0.2, 0.025)), (0, -152, -262, 1.0, V3(0.74, 0.085, 0.018)), (3, -110, -280, 1.0, V3(0.92, 0.60, 0.065)), (1, -108, -250, 1.1, V3(0.80, 0.13, 0.022)), (2, -146, -288, 1.0, V3(0.84, 0.2, 0.025))]
        for t in hero { addTree(t.0, t.1, t.2, t.3, t.4) }
        var occ: [Int: [V3]] = [:]; func key(_ x: Float, _ z: Float) -> Int { Int(floor(x / 16)) * 100003 + Int(floor(z / 16)) }
        func free(_ x: Float, _ z: Float, _ r: Float) -> Bool { for a in -1...1 { for b in -1...1 { for o in occ[key(x + Float(a) * 16, z + Float(b) * 16)] ?? [] where length(V2(o.x - x, o.y - z)) < (o.z + r) { return false } } }; return true }
        for t in hero { occ[key(t.1, t.2), default: []].append(V3(t.1, t.2, 3.5)) }
        var tries = 0, conifers = 0
        while tries < 170000 {
            tries += 1; let near = tries < 26000; let R: Float = near ? 520 : 1500, a = rng.r(0, 6.283), rad = sqrt(rng.f()) * R, x = cos(a) * rad, z = sin(a) * rad - 60, y = heightAt(x, z); if y < 1.7 || y > 330 { continue }
            let n = normalAt(x, z); if n.y < 0.74 { continue }; let pd = rad < 560 ? pathDist(V2(x, z)) : 1e9; if pd < 5.5 { continue }; if length(V2(x - pagoda.x, z - pagoda.z)) < 30 { continue }
            if abs(x) < 34 && z > 60 && z < 215 { continue }          // keep the opening view clear
            if x > -160 && x < 60 && z > -225 && z < 110 && y < 8 && pd > 14 && fbm(V3(x / 40, 0, z / 40), 2) < 0.12 { continue }
            let f1 = fbm(V3(x / 130, 3, z / 130), 3), f2 = fbm(V3(x / 70, 9, z / 70), 3); let pgd = length(V2(x - pagoda.x, z - pagoda.z)), vis = pgd < 75 && z > -300; let alt = vis ? 0 : sstep(30, 85, y + f2 * 45)
            if vis && rng.f() < 0.5 { continue }
            if rng.f() < alt || (f1 > 0.22 && !vis) { if f1 < -0.18 + 0.1 * (1 - alt) && alt > 0.3 { continue }; if alt < 0.3 && f1 < 0.2 { continue }; if !free(x, z, 1.9) || conifers > 16000 { continue }; conifers += 1; occ[key(x, z), default: []].append(V3(x, z, 1.9)); addTree(5 + Int(rng.f() * 3), x, z, rng.r(0.7, 1.2) * lerp(1, 0.72, sstep(180, 320, y)), cedar()) }
            else if f2 > -0.04 && rad < 800 { if !free(x, z, 3.6) { continue }; occ[key(x, z), default: []].append(V3(x, z, 3.6)); let gk = fbm(V3(x / 55, 20, z / 55), 2) > 0.1; gk ? addTree(3 + Int(rng.f() * 2), x, z, rng.r(0.75, 1.15), ginkgo()) : addTree(Int(rng.f() * 3), x, z, rng.r(0.75, 1.2), maple()) }
        }
        for _ in 0..<9000 { let a = rng.r(0, 6.283), rad = sqrt(rng.f()) * 420, x = cos(a) * rad, z = sin(a) * rad - 40, y = heightAt(x, z); if y < 1.5 || y > 90 || fbm(V3(x / 16, 40, z / 16), 2) < 0.17 { continue }; if pathDist(V2(x, z)) < 3.6 || normalAt(x, z).y < 0.75 || length(V2(x - pagoda.x, z - pagoda.z)) < 20 { continue }; addTree(8 + Int(rng.f() * 2), x, z, rng.r(0.55, 1.35), shrub()) }
        // rocks: boulders, shore stones, gravel by the path
        func addRock(_ x: Float, _ z: Float, _ s: Float, sink: Float) { let k = Int(rng.f() * 6), n = normalAt(x, z); let q = fromTo(up, normalize(n + up)) * yaw(rng.r(0, 6.28)); let v = rng.r(0.75, 1.1); rocks[k].append(RockInst(p: Placed(pos: V3(x, heightAt(x, z) - s * sink, z), scale: s, q: q, tint: V3(v, v * 0.985, v * 0.96)), radius: s * 1.7)); if s > 0.2 { obstacle(V4(x, heightAt(x, z) - s * sink, z, s * 1.12)) }; if s > 0.45 { colliders.append(V3(x, z, s * 0.95)); paint(V2(x, z), s * 2.2, 0.35, 0.3) } }
        for (x, z, s) in [(Float(7.5), Float(128), Float(1.35)), (9.6, 126.5, 0.75), (-8.5, 121, 0.8), (6.6, 133, 0.42), (-31, 96, 1.7), (24, 86, 1.9), (27, 89, 0.9), (33, 80, 1.3), (-7, 90, 0.7)] { addRock(x, z, s, sink: 0.22) }
        for _ in 0..<16000 { let a = rng.r(0, 6.283), rad = sqrt(rng.f()) * 560, x = cos(a) * rad, z = sin(a) * rad - 50, y = heightAt(x, z); if y < -2.5 || length(V2(x - pagoda.x, z - pagoda.z)) < 19 { continue }; let c = fbm(V3(x / 24, 60, z / 24), 2), pd = pathDist(V2(x, z)); let shore = y < 1.4
            if shore { if c < 0.02 || rng.f() < 0.35 { continue }; let s = pow(rng.f(), 4) * 1.7 + 0.10; if pd < 2.6 + s { continue }; addRock(x, z, s, sink: 0.25) } else { if c < 0.2 { continue }; let s = pow(rng.f(), 5) * 2.9 + 0.12; if pd < 2.3 + s * 1.3 { continue }; addRock(x, z, s, sink: 0.3) } }
        for i in 0..<(path.count - 1) { for _ in 0..<5 { let s = rng.f() < 0.5 ? Float(-1) : 1, p = path[i], q = path[i+1], d = normalize(V2(q.x - p.x, q.z - p.z)), o = V2(-d.y, d.x) * s * rng.r(1.5, 2.5), t = rng.f(); addRock(lerp(p.x, q.x, t) + o.x, lerp(p.z, q.z, t) + o.y, rng.r(0.05, 0.17), sink: 0.3) } }

        // buildings
        props.append((makePagoda(), [Placed(pos: pagoda, scale: 1.0, q: Quat(angle: 0.12, axis: up), tint: V3(1, 1, 1))])); colliders.append(V3(pagoda.x, pagoda.z, 10.5)); obstacle(V4(pagoda.x, pagoda.y + 40, pagoda.z, -8.2))
        props.append((makeTorii(fourLegged: true), [Placed(pos: toriiPos, scale: 1.25, q: yaw(0.14), tint: V3(1, 1, 1))]))
        var small: [Placed] = [], steps: [Placed] = [], lan: [Placed] = []; var acc: Float = 0, since: Float = 99, cnt = 0
        for i in 1..<(path.count - 1) {
            let a = V3(path[i-1].x, path[i-1].y, path[i-1].z), b = V3(path[i].x, path[i].y, path[i].z), d = b - a, L = length(V2(d.x, d.z)); if L < 0.01 { continue }; let ang = atan2(d.x, d.z); since += L
            let slope = d.y / L
            if slope > 0.16 { let n = max(1, Int(L / 0.62)); for k in 0..<n { let t = (Float(k) + 0.5) / Float(n), x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t); steps.append(Placed(pos: V3(x, heightAt(x, z) + 0.07, z), scale: 1, q: yaw(ang + rng.r(-0.02, 0.02)), tint: V3(repeating: rng.r(0.85, 1.05)))) }; if since > 7.5 && length(V2(b.x - pagoda.x, b.z - pagoda.z)) > 19 { since = 0; small.append(Placed(pos: V3(b.x, heightAt(b.x, b.z) + 0.1, b.z), scale: 0.46, q: yaw(ang), tint: V3(1, 1, 1))); let o = V3(cos(ang), 0, -sin(ang)) * 4.3 * 0.46; colliders.append(V3(b.x + o.x, b.z + o.z, 0.45)); colliders.append(V3(b.x - o.x, b.z - o.z, 0.45)) } }
            acc += L; if acc > 23 { acc = 0; cnt += 1; let s: Float = cnt % 2 == 0 ? 1 : -1, o = V2(cos(ang), -sin(ang)) * 2.9 * s, x = b.x + o.x, z = b.z + o.y; lan.append(Placed(pos: V3(x, heightAt(x, z), z), scale: 1, q: yaw(ang + rng.r(-0.1, 0.1)) * Quat(angle: rng.r(-0.03, 0.03), axis: V3(1, 0, 0)), tint: V3(1, 1, 1))) }
        }
        for (x, z) in [(Float(3.4), Float(134)), (-9.6, 107.5)] { lan.append(Placed(pos: V3(x, heightAt(x, z), z), scale: 1, q: yaw(0.2), tint: V3(1, 1, 1))) }
        for s in [Float(-1), 1] { lan.append(Placed(pos: V3(pagoda.x + s * 4.5, pagoda.y, pagoda.z + 15.5), scale: 1.15, q: yaw(0), tint: V3(1, 1, 1))) }
        for l in lan { lights.append((l.pos + V3(0, 1.57 * l.scale, 0), 9, V3(1.0, 0.46, 0.14) * 9)); colliders.append(V3(l.pos.x, l.pos.z, 0.5)); obstacle(V4(l.pos.x, l.pos.y + 2.15 * l.scale, l.pos.z, -0.42 * l.scale)) }
        props.append((makeTorii(fourLegged: false), small)); props.append((makeStep(), steps)); props.append((makeLantern(), lan))
        // pier: start where the beach meets the water below the opening meadow
        var pz: Float = 110; while heightAt(-6, pz) > 0.5 && pz > 40 { pz -= 0.5 }; pier = V3(-6, 0, pz + 1.2); props.append((makePier(), [Placed(pos: pier, scale: 1, q: yaw(0), tint: V3(1, 1, 1))]))
        for (m, _) in props { m.upload(g.device) }
        var px = [UInt8](repeating: 0, count: 1024 * 1024 * 2); for i in 0..<(1024 * 1024) { px[i * 2] = UInt8(sat(ao[i]) * 255); px[i * 2 + 1] = UInt8(sat(kindMap[i]) * 255) }; treeMap.replace(region: MTLRegionMake2D(0, 0, 1024, 1024), mipmapLevel: 0, withBytes: px, bytesPerRow: 2048)
        for c in colliders { colGrid[Int(floor(c.x / 8)) * 100003 + Int(floor(c.y / 8)), default: []].append(c) }
        if CommandLine.arguments.contains("--verbose") { print("trees", trees.map { $0.count }, "rocks", rocks.map { $0.count }.reduce(0, +), "torii", small.count, "steps", steps.count, "lanterns", lan.count, "pier", pier) }
    }
    var pier = V3()
    /// Walkable height: terrain, pier deck and pagoda terrace
    func ground(_ x: Float, _ z: Float) -> Float {
        var y = heightAt(x, z); if abs(x - pier.x) < 1.15 && z < pier.z + 0.2 && z > pier.z - 14 { y = max(y, pier.y + 0.65) }
        let q = Quat(angle: -0.12, axis: up).act(V3(x - pagoda.x, 0, z - pagoda.z)); if max(abs(q.x), abs(q.z)) < 10.9 { y = max(y, pagoda.y + 0.92) } else if abs(q.x) < 2.6 && q.z > 10 && q.z < 13.4 { y = max(y, pagoda.y + 0.94 - (q.z - 10.9) * 0.75) }
        return y
    }
    /// Highest walkable surface within a hand's width, never below the water: what the camera has to stay above
    func floorNear(_ x: Float, _ z: Float) -> Float { let e: Float = 0.22; return max(max(ground(x, z), max(ground(x + e, z), ground(x - e, z))), max(max(ground(x, z + e), ground(x, z - e)), 0)) }
    /// Is a sphere of radius m at p inside a rock, trunk, lantern or building?
    func blocked(_ p: V3, _ m: Float, trunks: Bool = true) -> Bool {
        for o in camGrid[Int(floor(p.x / 8)) * 100003 + Int(floor(p.z / 8))] ?? [] {
            if o.w > 0 { if length_squared(p - V3(o.x, o.y, o.z)) < (o.w + m) * (o.w + m) { return true } }
            else if (trunks || o.w < -2) && p.y < o.y + m { let dx = p.x - o.x, dz = p.z - o.z, r = m - o.w; if dx * dx + dz * dz < r * r { return true } }
        }
        return false
    }
    func collide(_ p: inout V3, _ r: Float) {
        for a in -1...1 { for b in -1...1 { for c in colGrid[(Int(floor(p.x / 8)) + a) * 100003 + Int(floor(p.z / 8)) + b] ?? [] { let d = V2(p.x - c.x, p.z - c.y), l = length(d), m = c.z + r; if l < m && l > 1e-4 { let k = d / l * m; p.x = c.x + k.x; p.z = c.y + k.y } } } }
    }
}
struct UncheckedBox<T>: @unchecked Sendable { let v: T; init(_ v: T) { self.v = v } }
extension UncheckedBox where T == UnsafeMutableBufferPointer<TreeModel?> {}
