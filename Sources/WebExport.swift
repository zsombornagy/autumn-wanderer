import Foundation
import Metal
import simd

/// Writes everything the browser version cannot safely regenerate (noise differs slightly between GPUs).
/// Layout: u32 header length, JSON header, then the sections. Integers are delta coded and split into byte planes so that gzip works well
private final class Pack {
    var data = Data(), sections: [[String: Any]] = []
    func add(_ name: String, _ kind: String, _ n: Int, _ extra: [String: Any] = [:], _ bytes: [UInt8]) {
        var s = extra; s["name"] = name; s["kind"] = kind; s["n"] = n; s["at"] = data.count; s["len"] = bytes.count; sections.append(s); data.append(contentsOf: bytes)
    }
    /// Delta + zigzag, stored as byte planes
    static func planes(_ v: [Int32], bytes: Int) -> [UInt8] {
        var out = [UInt8](repeating: 0, count: v.count * bytes), prev: Int32 = 0
        for (i, x) in v.enumerated() { let d = x &- prev; prev = x; let z = UInt32(bitPattern: (d << 1) ^ (d >> 31)); for b in 0..<bytes { out[b * v.count + i] = UInt8((z >> (8 * UInt32(b))) & 255) } }
        return out
    }
    func ints(_ name: String, _ v: [Int32], _ extra: [String: Any] = [:]) {
        var m: UInt32 = 0, prev: Int32 = 0; for x in v { let d = x &- prev; prev = x; m = max(m, UInt32(bitPattern: (d << 1) ^ (d >> 31))) }
        let b = m < 1 << 8 ? 1 : (m < 1 << 16 ? 2 : (m < 1 << 24 ? 3 : 4)); var e = extra; e["bytes"] = b; add(name, "int", v.count, e, Pack.planes(v, bytes: b))
    }
    /// Values rounded to a multiple of `step`, component by component
    func floats(_ name: String, _ v: [Float], comps: Int, step: Float) {
        var o: [Int32] = []; o.reserveCapacity(v.count); for c in 0..<comps { for i in stride(from: c, to: v.count, by: comps) { o.append(Int32((v[i] / step).rounded())) } }
        ints(name, o, ["comps": comps, "step": Double(step)])
    }
    func mesh(_ name: String, _ v: [MeshVertex], _ idx: [UInt32], step: Float = 0.0005) {
        floats(name + ".p", v.flatMap { [$0.px, $0.py, $0.pz] }, comps: 3, step: step); floats(name + ".n", v.flatMap { [$0.nx, $0.ny, $0.nz] }, comps: 3, step: 1.0 / 127)
        floats(name + ".t", v.flatMap { [$0.u, $0.v] }, comps: 2, step: 1.0 / 2048)
        for k in 0..<4 { ints(name + ".c\(k)", v.map { Int32(($0.color >> (8 * UInt32(k))) & 255) }) }
        ints(name + ".m", v.map { Int32(bitPattern: $0.mat) }); ints(name + ".i", idx.map { Int32($0) })
    }
}

func runExport(_ game: Game) {
    let out = arg("--export-web")!, w = game.world, p = Pack(), n = Int(HEIGHT_RES); var meta: [String: Any] = [:]
    func placed(_ q: Placed) -> [Float] { [q.pos.x, q.pos.y, q.pos.z, q.scale, q.q.vector.x, q.q.vector.y, q.q.vector.z, q.q.vector.w, q.tint.x, q.tint.y, q.tint.z] }
    // terrain: 2 mm steps where one can walk, 32 mm in the mountains. Predicted from the left, upper and upper left neighbours
    var q = [Int32](repeating: 0, count: n * n), r = q
    for y in 0..<n { for x in 0..<n { let d = length(V2(Float(x) - 1024, Float(y) - 1024)) * 2, mm = w.h[y * n + x] * 500; q[y * n + x] = d < 700 ? Int32(mm.rounded()) : Int32((mm / 16).rounded()) * 16 } }
    for y in 0..<n { for x in 0..<n { let a = x > 0 ? q[y * n + x - 1] : 0, b = y > 0 ? q[(y - 1) * n + x] : 0, c = x > 0 && y > 0 ? q[(y - 1) * n + x - 1] : 0; r[y * n + x] = q[y * n + x] - (a + b - c) } }
    var hb = [UInt8](repeating: 0, count: n * n * 3); for i in 0..<(n * n) { let z = UInt32(bitPattern: (r[i] << 1) ^ (r[i] >> 31)); precondition(z < 1 << 24); for b in 0..<3 { hb[b * n * n + i] = UInt8((z >> (8 * UInt32(b))) & 255) } }
    p.add("height", "height", n * n, ["step": 0.002], hb)
    func bytes(_ t: MTLTexture, _ bpp: Int) -> [UInt8] { let b = game.g.buffer(t.width * t.height * bpp); game.g.once { cb in let e = cb.makeBlitCommandEncoder()!; e.copy(from: t, sourceSlice: 0, sourceLevel: 0, sourceOrigin: MTLOrigin(), sourceSize: MTLSize(width: t.width, height: t.height, depth: 1), to: b, destinationOffset: 0, destinationBytesPerRow: t.width * bpp, destinationBytesPerImage: t.width * t.height * bpp); e.endEncoding() }; return Array(UnsafeBufferPointer(start: b.contents().assumingMemoryBound(to: UInt8.self), count: t.width * t.height * bpp)) }
    let c = bytes(w.ctrl, 4), tm = bytes(w.treeMap, 2); for (k, nm) in [(0, "ctrl.x"), (1, "ctrl.y"), (3, "ctrl.w")] { p.add(nm, "u8", n * n, [:], stride(from: k, to: c.count, by: 4).map { c[$0] }) }
    for k in 0..<2 { p.add("tree.\(k)", "u8", 1024 * 1024, [:], stride(from: k, to: tm.count, by: 2).map { tm[$0] }) }
    // models and where they stand
    for (k, m) in w.models.enumerated() { for l in 0..<3 { p.mesh("wood\(k).\(l)", m.wood[l].v, m.wood[l].i); p.mesh("leaf\(k).\(l)", m.leaf[l].v, m.leaf[l].i) }; p.floats("trees\(k)", w.trees[k].flatMap { placed($0.p) + [$0.radius, $0.height] }, comps: 13, step: 1.0 / 2048) }
    meta["models"] = w.models.map { ["kind": $0.kind, "w": Double($0.size.x), "h": Double($0.size.y)] as [String: Any] }
    for k in 0..<6 { p.mesh("rockHi\(k)", w.rockHi[k].v, w.rockHi[k].i); p.mesh("rockLo\(k)", w.rockLo[k].v, w.rockLo[k].i); p.floats("rocks\(k)", w.rocks[k].flatMap { placed($0.p) + [$0.radius] }, comps: 12, step: 1.0 / 2048) }
    for (k, x) in w.props.enumerated() { p.mesh("prop\(k)", x.0.v, x.0.i); p.floats("props\(k)", x.1.flatMap(placed), comps: 11, step: 1.0 / 2048) }; meta["props"] = w.props.map { $0.0.name }
    p.floats("lights", w.lights.flatMap { [$0.0.x, $0.0.y, $0.0.z, $0.1, $0.2.x, $0.2.y, $0.2.z] }, comps: 7, step: 1.0 / 2048); p.floats("colliders", w.colliders.flatMap { [$0.x, $0.y, $0.z] }, comps: 3, step: 1.0 / 2048); p.floats("obstacles", w.obstacles.flatMap { [$0.x, $0.y, $0.z, $0.w] }, comps: 4, step: 1.0 / 2048); p.floats("path", w.path.flatMap { [$0.x, $0.y, $0.z, $0.w] }, comps: 4, step: 1.0 / 2048)
    meta["pier"] = [w.pier.x, w.pier.y, w.pier.z].map(Double.init); meta["pagoda"] = [w.pagoda.x, w.pagoda.y, w.pagoda.z].map(Double.init)
    // the wanderer
    let b = buildBody(); p.mesh("hero", b.v.map { MeshVertex(px: $0.px, py: $0.py, pz: $0.pz, nx: $0.nx, ny: $0.ny, nz: $0.nz, u: $0.u, v: $0.v, color: $0.color, mat: $0.mat) }, b.i, step: 0.0001)
    for k in 0..<4 { p.ints("hero.b\(k)", b.v.map { Int32(($0.bones >> (8 * UInt32(k))) & 255) }); p.ints("hero.w\(k)", b.v.map { Int32(($0.weights >> (8 * UInt32(k))) & 255) }) }
    meta["sections"] = p.sections; var head = try! JSONSerialization.data(withJSONObject: meta, options: [.sortedKeys]); while head.count % 4 != 0 { head.append(32) }
    var d = Data(); withUnsafeBytes(of: UInt32(head.count).littleEndian) { d.append(contentsOf: $0) }; d.append(head); d.append(p.data); do { try d.write(to: URL(fileURLWithPath: out)) } catch { fail("\(error)") }
    var by: [String: Int] = [:]; for s in p.sections { let k = String((s["name"] as! String).prefix { $0.isLetter }); by[k, default: 0] += s["len"] as! Int }
    print("\(out): \(d.count / 1024) KB before gzip"); for (k, v) in by.sorted(by: { $0.value > $1.value }) { print("  \(k) \(v / 1024) KB") }
    print("triangles: trees", w.models.map { m in (0..<3).map { (m.wood[$0].count + m.leaf[$0].count) / 3 } }, "hero", b.i.count / 3, "instances", w.trees.map { $0.count }.reduce(0, +), w.rocks.map { $0.count }.reduce(0, +))
}
