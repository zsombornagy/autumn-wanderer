import Foundation
import Metal
import simd

final class Renderer {
    let g: GPU, world: World, hero: Hero, env: Environment
    var exposure: Float = 1; private var shadowedDir = V3()
    private(set) var outW = 0, outH = 0, rw = 0, rh = 0; var scale: Float = 0.6
    private var frame = 0, ring = 0, time: Float = 0, prevVP = matrix_identity_float4x4, prevCam = V3(), prevPlayer = V3(), prevTime: Float = 0
    private let sem = DispatchSemaphore(value: 3); var gpuMs: Double = 0; var profile: [String: Double]? = nil
    // targets
    private var depth, g0, g1, g2, motion, ao, lit, litCopy, depthCopy, hdr, dofT: MTLTexture!; private var hist: [MTLTexture] = [], bd: [MTLTexture] = [], bu: [MTLTexture] = []
    private let shadow: MTLTexture, shadowViews: [MTLTexture]; private let trans, multi, skyV, clouds, fxI: MTLTexture; private let fx: [MTLTexture]; private let shBuf, expBuf: MTLBuffer
    private let impA, impB: MTLTexture
    // pipelines
    private var pTerrain, pGrass, pPlume, pMesh, pMeshFade, pTree, pLeaf, pImp, pPart, pSkin, pCape, pWater, pPrec, pSplash, pBolt, shMesh, shTree, shLeaf, shSkin, shCape, pFinal, pDebug: MTLRenderPipelineState!
    private let dsWrite, dsTest, dsShadow: MTLDepthStencilState; private var precip: MTLTexture!; private let noPrecip: MTLTexture; private var boltBuf: [MTLBuffer] = []; private let gridIB: MTLBuffer; private let gridCount: Int
    // grass
    private struct Ring { var spacing, r0, r1, f0, f1: Float; var cap, seg, kind: Int }
    private let rings = [Ring(spacing: 0.085, r0: 0, r1: 15, f0: 0, f1: 4, cap: 60000, seg: 6, kind: 0), Ring(spacing: 0.14, r0: 11, r1: 38, f0: 4, f1: 8, cap: 80000, seg: 4, kind: 0), Ring(spacing: 0.30, r0: 30, r1: 95, f0: 8, f1: 18, cap: 90000, seg: 3, kind: 0), Ring(spacing: 0.72, r0: 77, r1: 235, f0: 18, f1: 55, cap: 90000, seg: 2, kind: 0), Ring(spacing: 0.42, r0: 0, r1: 120, f0: 0, f1: 30, cap: 24000, seg: 8, kind: 1), Ring(spacing: 0.30, r0: 0, r1: 55, f0: 0, f1: 15, cap: 24000, seg: 8, kind: 2)]
    private let blades, grassArgs, grassCaps: MTLBuffer
    // per-frame ring buffers
    private var instBuf: [MTLBuffer] = [], capeVB: [MTLBuffer] = [], capePB: [MTLBuffer] = [], skinBuf: [MTLBuffer] = []; private var instN = 0; private let instCap = 60000
    private var treeClass: [UInt8] = []

    init(_ g: GPU, _ w: World, _ h: Hero, _ env: Environment) {
        self.g = g; world = w; hero = h; self.env = env; let sz = 2048
        shadow = g.tex(.depth32Float, sz, sz, layers: 4, usage: [.renderTarget, .shaderRead]); let s = shadow; shadowViews = (0..<4).map { s.makeTextureView(pixelFormat: .depth32Float, textureType: .type2D, levels: 0..<1, slices: $0..<($0 + 1))! }
        trans = g.tex(.rgba16Float, 256, 64); multi = g.tex(.rgba16Float, 32, 32); skyV = g.tex(.rgba16Float, 256, 192); clouds = g.tex(.rgba16Float, 3072, 768); fxI = g.tex(.rgba16Float, Int(FROXEL_W), Int(FROXEL_H), depth: Int(FROXEL_D)); fx = (0..<2).map { _ in g.tex(.rgba16Float, Int(FROXEL_W), Int(FROXEL_H), depth: Int(FROXEL_D)) }; shBuf = g.buffer(16 * 9); expBuf = g.buffer(16)
        func ds(_ f: MTLCompareFunction, _ wr: Bool) -> MTLDepthStencilState { let d = MTLDepthStencilDescriptor(); d.depthCompareFunction = f; d.isDepthWriteEnabled = wr; return g.device.makeDepthStencilState(descriptor: d)! }; dsWrite = ds(.greaterEqual, true); dsTest = ds(.greaterEqual, false); noPrecip = g.tex(.rgba16Float, 1, 1, usage: [.shaderRead, .renderTarget]); dsShadow = ds(.greater, true)
        var ix: [UInt32] = []; for y in 0..<UInt32(32) { for x in 0..<UInt32(32) { let a = y * 33 + x; ix += (x + y) % 2 == 0 ? [a, a + 33, a + 34, a, a + 34, a + 1] : [a, a + 33, a + 1, a + 1, a + 33, a + 34] } }; gridIB = g.device.makeBuffer(bytes: ix, length: ix.count * 4)!; gridCount = ix.count
        let total = rings.reduce(0) { $0 + $1.cap }; blades = g.device.makeBuffer(length: total * MemoryLayout<GrassBlade>.stride, options: .storageModePrivate)!; grassArgs = g.buffer(rings.count * 20); grassCaps = g.buffer(rings.count * 16); for (i, r) in rings.enumerated() { grassCaps.contents().assumingMemoryBound(to: SIMD4<UInt32>.self)[i] = SIMD4(UInt32(r.cap), 0, 0, 0) }
        for _ in 0..<3 { instBuf.append(g.buffer(instCap * MemoryLayout<Instance>.stride)); capeVB.append(g.buffer(h.cape.count * MemoryLayout<MeshVertex>.stride)); capePB.append(g.buffer(h.cape.count * 16)); skinBuf.append(g.buffer(MemoryLayout<Skin>.stride)); boltBuf.append(g.buffer(4096 * MemoryLayout<BoltSeg>.stride)) }
        impA = g.tex(.rgba8Unorm, 2048, 256 * w.models.count, mips: 6, usage: [.renderTarget, .shaderRead]); impB = g.tex(.rgba8Unorm, 2048, 256 * w.models.count, mips: 6, usage: [.renderTarget, .shaderRead]); pipelines(); bakeImpostors()
        g.once { cb in let rp = MTLRenderPassDescriptor(); rp.colorAttachments[0].texture = noPrecip; rp.colorAttachments[0].loadAction = .clear; rp.colorAttachments[0].storeAction = .store; rp.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0); cb.makeRenderCommandEncoder(descriptor: rp)!.endEncoding() }
        g.once { cb in let e = cb.makeComputeCommandEncoder()!; e.textures([trans]); e.run(g.kernel("atm_transmittance"), 256, 64); e.textures([multi, trans]); e.run(g.kernel("atm_multiscatter"), 32, 32); e.endEncoding() }
    }
    private func pipelines() {
        let gb: [MTLPixelFormat] = [.rgba8Unorm, .rg16Snorm, .rgba8Unorm, .rg16Float]; func r(_ v: String, _ f: String) -> MTLRenderPipelineState { g.render(v, f, colors: gb) }
        pTerrain = r("terrain_vs", "terrain_fs"); pGrass = r("grass_vs", "grass_fs"); pPlume = r("grass_vs", "plume_fs"); pMesh = r("mesh_vs", "mesh_fs"); pMeshFade = r("mesh_vs", "mesh_fade_fs"); pTree = r("tree_vs", "mesh_fade_fs"); pLeaf = r("tree_vs", "leaf_fs"); pImp = r("imp_vs", "imp_fs"); pPart = r("leaf_part_vs", "leaf_part_fs"); pSkin = r("skin_vs", "hero_fs"); pCape = r("cape_vs", "cloth_fs"); pWater = g.render("water_vs", "water_fs", colors: [.rgba16Float, .rg16Float])
        pPrec = g.render("precip_vs", "precip_fs", colors: [.rgba16Float], depth: .invalid, blend: true); pSplash = g.render("splash_vs", "splash_fs", colors: [.rgba16Float], depth: .invalid, blend: true); pBolt = g.render("bolt_vs", "bolt_fs", colors: [.rgba16Float], blend: true)
        shMesh = g.render("sh_mesh_vs", nil, colors: []); shTree = g.render("sh_tree_vs", nil, colors: []); shLeaf = g.render("sh_tree_vs", "sh_leaf_fs", colors: []); shSkin = g.render("sh_skin_vs", nil, colors: []); shCape = g.render("sh_cape_vs", nil, colors: []); pDebug = g.render("fs_vs", "debug_fs", colors: [.bgra8Unorm], depth: .invalid); pFinal = g.render("fs_vs", "final_fs", colors: [.bgra8Unorm], depth: .invalid)
    }
    /// Intermediate results that can be shown instead of the final image (key V, --view)
    static let views = ["final", "albedo", "normals", "material", "depth", "motion", "occlusion", "lighting", "fog", "cascades", "clouds", "shadowmap", "sky"]
    var debugView = 0
    private func bakeImpostors() {
        let p = g.render("bake_vs", "bake_fs", colors: [.rgba8Unorm, .rgba8Unorm]), d = g.tex(.depth32Float, 2048, 256 * world.models.count, usage: .renderTarget)
        g.once { cb in
            let rp = MTLRenderPassDescriptor(); for (i, t) in [impA, impB].enumerated() { rp.colorAttachments[i].texture = t; rp.colorAttachments[i].loadAction = .clear; rp.colorAttachments[i].storeAction = .store; rp.colorAttachments[i].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0) }; rp.depthAttachment.texture = d; rp.depthAttachment.loadAction = .clear; rp.depthAttachment.clearDepth = 0; rp.depthAttachment.storeAction = .dontCare
            let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.setRenderPipelineState(p); e.setDepthStencilState(dsWrite); e.setFragmentTexture(world.matColor, index: 3); e.setFragmentTexture(world.fol0, index: 5); e.setFragmentTexture(world.fol1, index: 6)
            for (row, m) in world.models.enumerated() { let s = max(m.size.x * 2, m.size.y); for k in 0..<8 { let a = Float(k) / 8 * 2 * .pi, dir = V3(cos(a), 0, sin(a)); e.setViewport(MTLViewport(originX: Double(k) * 256, originY: Double(row) * 256, width: 256, height: 256, znear: 0, zfar: 1)); let vp = M4.ortho(s / 2, s / 2, 0.1, 200) * M4.view(eye: dir * 100 + V3(0, s / 2, 0), fwd: -dir); e.vbytes(vp, 2); for x in [m.wood[0], m.leaf[0]] { e.setVertexBuffer(x.vb, offset: 0, index: 1); e.drawIndexedPrimitives(type: .triangle, indexCount: x.count, indexType: .uint32, indexBuffer: x.ib, indexBufferOffset: 0) } } }
            e.endEncoding(); let b = cb.makeBlitCommandEncoder()!; b.generateMipmaps(for: impA); b.generateMipmaps(for: impB); b.endEncoding()
        }
    }
    func resize(_ w: Int, _ h: Int, scale s: Float) {
        let nw = max(64, Int(Float(w) * s) & ~1), nh = max(64, Int(Float(h) * s) & ~1)
        if w != outW || h != outH { outW = w; outH = h; hist = (0..<2).map { _ in g.tex(.rgba16Float, w, h) }; dofT = g.tex(.rgba16Float, w, h); precip = g.tex(.rgba16Float, w, h, usage: [.renderTarget, .shaderRead]); bd = []; bu = []; for i in 1...7 { let a = max(2, w >> i), b = max(2, h >> i); bd.append(g.tex(.rgba16Float, a, b)); bu.append(g.tex(.rgba16Float, a, b)) }; frame = 0 }
        if nw == rw && nh == rh { return }; rw = nw; rh = nh; scale = s; let rt: MTLTextureUsage = [.renderTarget, .shaderRead]
        depth = g.tex(.depth32Float, nw, nh, usage: rt); depthCopy = g.tex(.depth32Float, nw, nh, usage: rt); g0 = g.tex(.rgba8Unorm, nw, nh, usage: rt); g1 = g.tex(.rg16Snorm, nw, nh, usage: rt); g2 = g.tex(.rgba8Unorm, nw, nh, usage: rt); motion = g.tex(.rg16Float, nw, nh, usage: rt); ao = g.tex(.rg16Float, nw / 2, nh / 2); lit = g.tex(.rgba16Float, nw, nh, usage: [.renderTarget, .shaderRead, .shaderWrite]); litCopy = g.tex(.rgba16Float, nw, nh); hdr = g.tex(.rgba16Float, nw, nh, usage: [.renderTarget, .shaderRead, .shaderWrite])
    }
    /// Forget the past: used on camera cuts, so sky, exposure and history start fresh instead of fading in
    func cut() { frame = 0 }
    private static func halton(_ i: Int, _ b: Int) -> Float { var f: Float = 1, r: Float = 0, k = i; while k > 0 { f /= Float(b); r += f * Float(k % b); k /= b }; return r }

    private struct Cull { var planes: [V4]; func sphere(_ c: V3, _ r: Float) -> Bool { for p in planes where p.x * c.x + p.y * c.y + p.z * c.z + p.w < -r { return false }; return true } }
    private struct Draw { var mesh: Mesh; var off: Int; var n: Int }
    private func push(_ list: [Instance], _ bi: Int) -> Int? { if list.isEmpty || instN + list.count > instCap { return nil }; let o = instN; list.withUnsafeBufferPointer { instBuf[bi].contents().advanced(by: o * MemoryLayout<Instance>.stride).copyMemory(from: $0.baseAddress!, byteCount: list.count * MemoryLayout<Instance>.stride) }; instN += list.count; return o }
    @inline(__always) private func inst(_ p: Placed, _ fade: Float = 0) -> Instance { Instance(posScale: V4(p.pos, p.scale), quat: p.q.vector, tint: V4(p.tint, fade)) }

    /// Encodes one frame. target: bgra8 texture. done is called on completion
    func render(_ cam: Camera, dt: Float, target: MTLTexture, present: ((MTLCommandBuffer) -> Void)? = nil) {
        sem.wait(); let bi = ring % 3; ring += 1; instN = 0; time += dt; var cb = g.queue.makeCommandBuffer()!; let prof = profile != nil
        func flush(_ name: String) { if prof { cb.commit(); cb.waitUntilCompleted(); if let e = cb.error { fail("\(name): \(e)") }; profile![name, default: 0] += (cb.gpuEndTime - cb.gpuStartTime) * 1000; cb = g.queue.makeCommandBuffer()! } }
        func compute(_ name: String, _ f: (MTLComputeCommandEncoder) -> Void) { let e = cb.makeComputeCommandEncoder()!; e.label = name; f(e); e.endEncoding(); flush(name) }

        // ---- frame constants
        let asp = Float(outW) / Float(outH), near: Float = 0.1, proj = M4.perspective(fovy: cam.fov, aspect: asp, near: near), view = M4.view(eye: cam.pos, fwd: cam.fwd), vpNJ = proj * view; let nj = 32, j = V2(Renderer.halton(frame % nj + 1, 2) - 0.5, Renderer.halton(frame % nj + 1, 3) - 0.5) * 2 / V2(Float(rw), Float(rh)); var jm = matrix_identity_float4x4; jm.columns.3 = V4(j.x, j.y, 0, 1); let vp = jm * vpNJ
        if frame == 0 { prevVP = vpNJ; prevCam = cam.pos; prevPlayer = hero.pos; prevTime = time }
        var u = Frame(); u.viewProj = vp; u.viewProjNJ = vpNJ; u.prevViewProjNJ = prevVP; u.invViewProj = vp.inverse; u.view = view; u.camPos = V4(cam.pos, time); u.prevCamPos = V4(prevCam, prevTime); let ty = tan(cam.fov / 2), fwd = normalize(cam.fwd), right = normalize(cross(fwd, up)), upv = cross(right, fwd); u.camRight = V4(right * ty * asp, 0); u.camUp = V4(upv * ty, 0); u.camFwd = V4(fwd, 0); u.sunDir = V4(env.keyDir, 0); let sunDir = env.keyDir, wx = env.now
        u.jitter = V4(j.x, j.y, 0, 0); u.renderSize = V4(Float(rw), Float(rh), 1 / Float(rw), 1 / Float(rh)); u.outSize = V4(Float(outW), Float(outH), 1 / Float(outW), 1 / Float(outH)); u.wind = V4(cos(env.windDir), sin(env.windDir), wx.wind, 0); u.player = V4(hero.pos, 0.7); u.prevPlayer = V4(prevPlayer, 0); u.params = V4(Float(frame), near, exposure, dt); u.post = V4(cam.focus, cam.dof, wx.fog, 0)
        u.sunColor = V4(env.keyColor, 0); u.skySun = V4(env.sunDir, env.night); let nl = env.night; u.moon = V4(env.moon, lerp(14, 1.6, nl)); u.weather = V4(wx.rain, wx.snow, env.snowCover, env.wet); u.weather2 = V4(wx.overcast, 0, length(env.wind), 0); u.rainOff = V4(env.rainOff, 0); u.snowOff = V4(env.snowOff, 0); u.leafOff = V4(env.leafOff.x, env.leafOff.y, env.prevLeafOff.x, env.prevLeafOff.y)
        if let s = env.strike { u.flash = V4(normalize(s.pos + V3(0, 260, 0) - cam.pos), s.intensity) }; u.flashCol = V4(env.flashColor, 0)
        let ls = world.lights.sorted { length_squared($0.0 - cam.pos) < length_squared($1.0 - cam.pos) }.prefix(Int(MAX_LIGHTS)); u.counts = SIMD4(UInt32(ls.count), UInt32(hero.steps.count), env.flashIsKey ? 1 : 0, 0); withUnsafeMutableBytes(of: &u.steps) { a in let p = a.bindMemory(to: V4.self); for (i, s) in hero.steps.enumerated() { p[i] = s } }; withUnsafeMutableBytes(of: &u.lightPos) { a in let p = a.bindMemory(to: V4.self); for (i, l) in ls.enumerated() { p[i] = V4(l.0, l.1 * lerp(1, 1.7, nl)) } }; withUnsafeMutableBytes(of: &u.lightCol) { a in let p = a.bindMemory(to: V4.self); for (i, l) in ls.enumerated() { let fl = 0.9 + 0.1 * vnoise(V3(time * 5, l.0.x, l.0.z)); p[i] = V4(l.2 * fl * lerp(1, 0.30, nl), 0) } }
        // cascades
        let split: [Float] = [9, 34, 110, 330]; var cvp: [M4] = [], csz: [Float] = [], cc: [V3] = []; let lz = sunDir, lx = normalize(cross(up, lz)), ly = cross(lz, lx)
        for c in 0..<4 { let n: Float = c == 0 ? near : split[c-1] * 0.9, f = split[c], k = sqrt(1 + ty * ty * (1 + asp * asp)), m = min((n + f) / 2 * k * k, f), rad = sqrt(pow(f - m, 2) + f * f * (k * k - 1)); let tex = 2 * rad / 2048; var ctr = cam.pos + fwd * m; let x = (dot(ctr, lx) / tex).rounded() * tex, y = (dot(ctr, ly) / tex).rounded() * tex; ctr = lx * x + ly * y + lz * dot(ctr, lz); let back: Float = rad + 90 + rad * 0.4; cvp.append(M4.ortho(rad, rad, 0, back + rad + 30) * M4.view(eye: ctr + lz * back, fwd: -lz)); csz.append(tex); cc.append(ctr) }
        u.cascadeVP = (cvp[0], cvp[1], cvp[2], cvp[3]); u.cascadeSplit = V4(split[0], split[1], split[2], split[3]); u.cascadeTexel = V4(csz[0], csz[1], csz[2], csz[3])
        prevVP = vpNJ; prevCam = cam.pos; prevPlayer = hero.pos; prevTime = time

        // ---- culling
        let t = vpNJ.transpose, pl = [t.columns.3 + t.columns.0, t.columns.3 - t.columns.0, t.columns.3 + t.columns.1, t.columns.3 - t.columns.1].map { $0 / length(V3($0.x, $0.y, $0.z)) } + [V4(fwd, -dot(fwd, cam.pos) - near)], fr = Cull(planes: pl)
        var fru = Frustum(); fru.planes = (pl[0], pl[1], pl[2], pl[3], pl[4], V4()); let aspK = ty / tan(25 * .pi / 180)
        var dWood: [Draw] = [], dLeaf: [Draw] = [], dImp: [(Int, Int, Int)] = [], shW = [[Draw]](repeating: [], count: 4), shL = shW, shM = shW, dMesh: [Draw] = [], dRock: [Draw] = []
        func inCascade(_ c: Int, _ p: V3, _ r: Float) -> Bool { let d = p - cc[c], R = csz[c] * 1024 + r; return abs(dot(d, lx)) < R && abs(dot(d, ly)) < R && dot(d, lz) > -csz[c] * 1024 - r - 20 && dot(d, lz) < csz[c] * 1024 * 1.4 + 90 + r }
        for (k, m) in world.models.enumerated() {
            var l: [[Instance]] = [[], [], []], s: [[Instance]] = [[], [], [], []]; let big = m.kind != 3, r0: Float = (big ? (m.kind == 2 ? 48 : 64) : 22) / aspK, r1: Float = (big ? (m.kind == 2 ? 135 : 170) : 60) / aspK, b0: Float = big ? 6 : 3, b1: Float = big ? 16 : 8, rMax: Float = big ? 1700 : 300
            for tr in world.trees[k] { let d = length(tr.p.pos - cam.pos); if d > rMax { continue }; let c = tr.p.pos + V3(0, tr.height * 0.5, 0), R = max(tr.height * 0.55, tr.radius * 1.2)
                if fr.sphere(c, R) { if d < r0 { l[0].append(inst(tr.p, d > r0 - b0 ? (r0 - d) / b0 : 0)) }; if d > r0 - b0 && d < r1 { l[1].append(inst(tr.p, d < r0 ? -(r0 - d) / b0 : (d > r1 - b1 ? (r1 - d) / b1 : 0))) }; if d > r1 - b1 { l[2].append(inst(tr.p, d < r1 ? -(r1 - d) / b1 : 0)) } }
                if d < 420 { for q in 0..<4 where (big || q < 3) && inCascade(q, c, R) { s[q].append(inst(tr.p)) } } }
            for q in 0..<2 { if let o = push(l[q], bi) { dWood.append(Draw(mesh: m.wood[q], off: o, n: l[q].count)); dLeaf.append(Draw(mesh: m.leaf[q], off: o, n: l[q].count)) } }; if let o = push(l[2], bi) { dImp.append((k, o, l[2].count)) }
            for q in 0..<4 { let lod = q < 3 ? 1 : 2; if let o = push(s[q], bi) { shW[q].append(Draw(mesh: m.wood[lod], off: o, n: s[q].count)); shL[q].append(Draw(mesh: m.leaf[lod], off: o, n: s[q].count)) } }
        }
        for k in 0..<6 { var a: [Instance] = [], b: [Instance] = [], s: [[Instance]] = [[], [], [], []]; for r in world.rocks[k] { let d = length(r.p.pos - cam.pos); if d > r.radius * 230 + 12 { continue }; if fr.sphere(r.p.pos, r.radius) { if d < r.radius * 16 { a.append(inst(r.p)) } else { b.append(inst(r.p)) } }; for q in 0..<4 where r.radius > csz[q] * 5 && inCascade(q, r.p.pos, r.radius) { s[q].append(inst(r.p)) } }
            if let o = push(a, bi) { dRock.append(Draw(mesh: world.rockHi[k], off: o, n: a.count)) }; if let o = push(b, bi) { dRock.append(Draw(mesh: world.rockLo[k], off: o, n: b.count)) }; for q in 0..<4 { if let o = push(s[q], bi) { shM[q].append(Draw(mesh: world.rockLo[k], off: o, n: s[q].count)) } } }
        for (m, ps) in world.props { var a: [Instance] = [], s: [[Instance]] = [[], [], [], []]; for p in ps { let R = m.radius * p.scale, d = length(p.pos - cam.pos); if d > R * 260 { continue }; if fr.sphere(p.pos, R) { a.append(inst(p)) }; for q in 0..<4 where R > csz[q] * 4 && inCascade(q, p.pos, R) { s[q].append(inst(p)) } }; if let o = push(a, bi) { dMesh.append(Draw(mesh: m, off: o, n: a.count)) }; for q in 0..<4 { if let o = push(s[q], bi) { shM[q].append(Draw(mesh: m, off: o, n: s[q].count)) } } }
        hero.cape.write(capeVB[bi].contents().assumingMemoryBound(to: MeshVertex.self), capePB[bi].contents().assumingMemoryBound(to: V4.self)); skinBuf[bi].contents().copyMemory(from: &hero.skin, byteCount: MemoryLayout<Skin>.stride)
        // terrain quadtree
        var nodes: [TerrainNode] = []; func visit(_ x: Float, _ z: Float, _ s: Float, _ l: Int) { let R = 44 * Float(1 << l), c = V3(x + s / 2, 0, z + s / 2); let dx = max(abs(cam.pos.x - c.x) - s / 2, 0), dz = max(abs(cam.pos.z - c.z) - s / 2, 0); let hc = world.heightAt(c.x, c.z); if !fr.sphere(V3(c.x, hc, c.z), s * 0.72 + (l > 2 ? s * 0.45 : 8)) { return }
            let dy = l < 4 ? max(abs(cam.pos.y - hc) - s * 0.8 - 4, 0) : 0; if l > 0 && sqrt(dx * dx + dz * dz + dy * dy) < 44 * Float(1 << (l - 1)) { for a in 0..<4 { visit(x + Float(a & 1) * s / 2, z + Float(a >> 1) * s / 2, s / 2, l - 1) } } else { nodes.append(TerrainNode(origin: V4(x, z, s, R))) } }
        visit(-2048, -2048, 4096, 8); nodes.sort { length_squared(V2($0.origin.x - cam.pos.x, $0.origin.y - cam.pos.z)) < length_squared(V2($1.origin.x - cam.pos.x, $1.origin.y - cam.pos.z)) }; let nodeBuf = g.device.makeBuffer(bytes: nodes, length: max(16, nodes.count * 16))!

        // ---- sky, clouds, ambient
        if !env.flashIsKey && dot(shadowedDir, sunDir) < cos(0.0025) { compute("mountain shadow") { e in e.textures([world.height, world.sunHeight]); e.bytes(u.sunDir, 0); e.run(g.kernel("gen_sun_height"), 1024, 1024) }; shadowedDir = sunDir }
        compute("sky") { e in e.bytes(u, 0); e.textures([skyV, trans, multi]); e.run(g.kernel("atm_skyview"), 256, 192) }
        compute("clouds") { e in e.textures([clouds, world.noise3D, world.noise2D, skyV, trans]); let k = frame == 0 ? 16 : 1; for i in 0..<k { var v = u; if k > 1 { v.params.x = Float(i) }; e.bytes(v, 0); e.run(g.kernel("render_clouds"), 768, 192) } }
        compute("ambient") { e in e.bytes(u, 0); e.setBuffer(shBuf, offset: 0, index: 1); e.textures([skyV, clouds]); e.run(g.kernel("sky_sh"), 1) }

        // ---- grass generation and culling
        let args = grassArgs.contents(); _ = args
        compute("grass cull") { e in
            e.bytes(u, 0); e.setBuffer(blades, offset: 0, index: 3); e.setBuffer(grassArgs, offset: 0, index: 4); e.textures([world.height, world.normal, world.noise2D, world.ctrl, world.treeMap]); var first = 0
            e.setComputePipelineState(g.kernel("grass_reset")); var cnt = rings.map { UInt32($0.kind == 0 ? $0.seg * 2 + 1 : $0.seg * 2 + 2) }; e.setBytes(&cnt, length: cnt.count * 4, index: 5); e.dispatchThreads(MTLSize(width: rings.count, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: rings.count, height: 1, depth: 1)); e.bytes(fru, 2)
            for (i, r) in rings.enumerated() { let n = Int(ceil(r.r1 / r.spacing)) * 2 + 2, ox = floor(cam.pos.x / r.spacing) - Float(n / 2), oz = floor(cam.pos.z / r.spacing) - Float(n / 2)
                // restrict the dispatch to the bounding rectangle of the visible wedge
                var lo = V2(cam.pos.x, cam.pos.z), hi = lo; for sx in [Float(-1), 0, 1] { for sy in [Float(-1), 1] { let d = fwd + right * sx * ty * asp + upv * sy * ty; let h = V2(d.x, d.z), L = length(h); if L > 1e-3 { let q = V2(cam.pos.x, cam.pos.z) + h / L * r.r1 * 1.18; lo = min(lo, q); hi = max(hi, q) } } }; if abs(fwd.y) > 0.55 { lo = V2(cam.pos.x - r.r1, cam.pos.z - r.r1); hi = lo + 2 * r.r1 }
                let x0 = max(ox, floor(lo.x / r.spacing) - 8), z0 = max(oz, floor(lo.y / r.spacing) - 8), x1 = min(ox + Float(n), ceil(hi.x / r.spacing) + 8), z1 = min(oz + Float(n), ceil(hi.y / r.spacing) + 8)
                if x1 > x0 && z1 > z0 { e.bytes(GrassRing(grid: V4(x0, z0, r.spacing, Float(r.kind)), range: V4(r.r0, r.r1, r.f0, r.f1), ids: SIMD4(UInt32(i), UInt32(r.cap), UInt32(first), 0)), 1); e.run(g.kernel("grass_cull"), Int(x1 - x0), Int(z1 - z0)) }; first += r.cap }
            e.setBuffer(grassArgs, offset: 0, index: 0); e.setBuffer(grassCaps, offset: 0, index: 1); e.run(g.kernel("grass_args"), rings.count)
        }

        // ---- shadows
        let IB = instBuf[bi]; let IS = MemoryLayout<Instance>.stride
        for c in 0..<4 { let rp = MTLRenderPassDescriptor(); rp.depthAttachment.texture = shadowViews[c]; rp.depthAttachment.loadAction = .clear; rp.depthAttachment.clearDepth = 0; rp.depthAttachment.storeAction = .store; let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.label = "shadow \(c)"; e.setDepthStencilState(dsShadow); e.setDepthClipMode(.clamp); e.setDepthBias(-0.5, slopeScale: -1.6, clamp: -0.01); e.setCullMode(.none); e.vbytes(cvp[c], 0); e.vbytes(u, 3); e.setVertexTexture(world.noise2D, index: 2); e.setFragmentTexture(world.fol0, index: 5)
            func go(_ d: [Draw]) { for x in d { e.setVertexBuffer(x.mesh.vb, offset: 0, index: 1); e.setVertexBuffer(IB, offset: x.off * IS, index: 2); e.drawIndexedPrimitives(type: .triangle, indexCount: x.mesh.count, indexType: .uint32, indexBuffer: x.mesh.ib, indexBufferOffset: 0, instanceCount: x.n) } }
            e.setRenderPipelineState(shMesh); go(shM[c]); e.setRenderPipelineState(shTree); go(shW[c]); e.setRenderPipelineState(shLeaf); go(shL[c])
            if c < 3 { e.setRenderPipelineState(shSkin); e.setVertexBuffer(hero.vb, offset: 0, index: 1); e.setVertexBuffer(skinBuf[bi], offset: 0, index: 2); e.drawIndexedPrimitives(type: .triangle, indexCount: hero.count, indexType: .uint32, indexBuffer: hero.ib, indexBufferOffset: 0); e.setRenderPipelineState(shCape); e.setVertexBuffer(capeVB[bi], offset: 0, index: 1); e.drawIndexedPrimitives(type: .triangle, indexCount: hero.cape.idx.count, indexType: .uint32, indexBuffer: hero.capeIB, indexBufferOffset: 0) }
            e.endEncoding(); flush("shadows") }

        // ---- g-buffer
        do { let rp = MTLRenderPassDescriptor(); for (i, x) in [g0, g1, g2, motion].enumerated() { rp.colorAttachments[i].texture = x; rp.colorAttachments[i].loadAction = .dontCare; rp.colorAttachments[i].storeAction = .store }; rp.depthAttachment.texture = depth; rp.depthAttachment.loadAction = .clear; rp.depthAttachment.clearDepth = 0; rp.depthAttachment.storeAction = .store
            let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.label = "gbuffer"; e.setDepthStencilState(dsWrite); e.setFrontFacing(.counterClockwise); e.vbytes(u, 0); e.fbytes(u, 0)
            for (i, x) in [world.normal, world.noise2D, world.matColor, world.matNormal].enumerated() { e.setFragmentTexture(x, index: i + 1) }; e.setVertexTexture(world.noise2D, index: 2); e.setFragmentTexture(world.fol0, index: 5); e.setFragmentTexture(world.fol1, index: 6)
            func go(_ d: [Draw]) { for x in d { e.setVertexBuffer(x.mesh.vb, offset: 0, index: 1); e.setVertexBuffer(IB, offset: x.off * IS, index: 2); e.drawIndexedPrimitives(type: .triangle, indexCount: x.mesh.count, indexType: .uint32, indexBuffer: x.mesh.ib, indexBufferOffset: 0, instanceCount: x.n) } }
            e.setCullMode(.back); e.setRenderPipelineState(pSkin); e.setVertexBuffer(hero.vb, offset: 0, index: 1); e.setVertexBuffer(skinBuf[bi], offset: 0, index: 2); e.setCullMode(.none); e.drawIndexedPrimitives(type: .triangle, indexCount: hero.count, indexType: .uint32, indexBuffer: hero.ib, indexBufferOffset: 0)
            e.setRenderPipelineState(pCape); e.setVertexBuffer(capeVB[bi], offset: 0, index: 1); e.setVertexBuffer(capePB[bi], offset: 0, index: 2); e.drawIndexedPrimitives(type: .triangle, indexCount: hero.cape.idx.count, indexType: .uint32, indexBuffer: hero.capeIB, indexBufferOffset: 0)
            e.setRenderPipelineState(pMesh); go(dMesh); go(dRock); e.setRenderPipelineState(pTree); go(dWood); e.setRenderPipelineState(pLeaf); go(dLeaf)
            // blades
            e.setVertexBuffer(blades, offset: 0, index: 1); e.setVertexTexture(world.noise2D, index: 0); e.setVertexTexture(world.normal, index: 1); var first = 0
            for (i, r) in rings.enumerated() { e.setRenderPipelineState(r.kind == 0 ? pGrass : pPlume); e.vbytes(SIMD4<UInt32>(UInt32(r.seg), UInt32(first), 0, 0), 2); e.drawPrimitives(type: .triangleStrip, indirectBuffer: grassArgs, indirectBufferOffset: i * 20); first += r.cap }
            e.setRenderPipelineState(pTerrain); e.setVertexTexture(world.height, index: 0); e.setVertexBuffer(nodeBuf, offset: 0, index: 1); e.setFragmentTexture(world.ctrl, index: 5); e.setFragmentTexture(world.treeMap, index: 6); if !nodes.isEmpty { e.drawIndexedPrimitives(type: .triangle, indexCount: gridCount, indexType: .uint32, indexBuffer: gridIB, indexBufferOffset: 0, instanceCount: nodes.count) }
            e.setRenderPipelineState(pImp); e.setFragmentTexture(impA, index: 0); e.setFragmentTexture(impB, index: 1); e.vbytes(Float(world.models.count), 4); for (k, o, n) in dImp { let m = world.models[k]; e.vbytes(V4(m.size.x, m.size.y, Float(k), Float(m.kind)), 3); e.setVertexBuffer(IB, offset: o * IS, index: 2); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: n) }
            e.setRenderPipelineState(pPart); e.setVertexTexture(world.height, index: 0); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: 900); e.endEncoding(); flush("gbuffer") }

        // ---- lighting
        compute("ssao") { e in e.bytes(u, 0); e.textures([ao, depth, g1]); e.run(g.kernel("ssao"), rw / 2, rh / 2) }
        compute("lighting") { e in e.bytes(u, 0); e.setBuffer(shBuf, offset: 0, index: 1); e.textures([lit, depth, g0, g1, g2, ao, shadow, world.sunHeight, world.noise2D, skyV, clouds]); e.run(g.kernel("lighting"), rw, rh) }
        compute("volumetrics") { e in e.bytes(u, 0); e.setBuffer(shBuf, offset: 0, index: 1); e.textures([fx[frame % 2], fx[(frame + 1) % 2], shadow, world.sunHeight, world.noise2D, world.noise3D]); e.run(g.kernel("froxel_inject"), Int(FROXEL_W), Int(FROXEL_H), Int(FROXEL_D)); e.textures([fxI, fx[frame % 2]]); e.run(g.kernel("froxel_integrate"), Int(FROXEL_W), Int(FROXEL_H)) }
        do { let b = cb.makeBlitCommandEncoder()!; b.copy(from: lit, to: litCopy); b.copy(from: depth, to: depthCopy); b.endEncoding()
            let rp = MTLRenderPassDescriptor(); for (i, x) in [lit, motion].enumerated() { rp.colorAttachments[i].texture = x; rp.colorAttachments[i].loadAction = .load; rp.colorAttachments[i].storeAction = .store }; rp.depthAttachment.texture = depth; rp.depthAttachment.loadAction = .load; rp.depthAttachment.storeAction = .store; let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.label = "water"; e.setRenderPipelineState(pWater); e.setDepthStencilState(dsWrite); e.vbytes(u, 0); e.fbytes(u, 0); e.setFragmentBuffer(shBuf, offset: 0, index: 1); for (i, x) in [litCopy, depthCopy, world.waves, skyV, clouds, world.sunHeight, world.noise2D, shadow].enumerated() { e.setFragmentTexture(x, index: i) }; e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6); e.endEncoding(); flush("water") }
        compute("composite") { e in e.bytes(u, 0); e.setBuffer(shBuf, offset: 0, index: 1); e.textures([hdr, lit, depth, fxI, skyV, clouds, world.noise2D]); e.run(g.kernel("composite"), rw, rh) }
        if let s = env.strike { let n = min(s.segments.count, 4096), p = boltBuf[bi].contents().assumingMemoryBound(to: BoltSeg.self); for i in 0..<n { p[i] = BoltSeg(a: s.segments[i].0, b: s.segments[i].1) }
            let rp = MTLRenderPassDescriptor(); rp.colorAttachments[0].texture = hdr; rp.colorAttachments[0].loadAction = .load; rp.colorAttachments[0].storeAction = .store; rp.depthAttachment.texture = depth; rp.depthAttachment.loadAction = .load; rp.depthAttachment.storeAction = .store; let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.label = "lightning"; e.setRenderPipelineState(pBolt); e.setDepthStencilState(dsTest); e.vbytes(u, 0); e.setVertexBuffer(boltBuf[bi], offset: 0, index: 1); e.vbytes(V4(s.intensity, s.reveal, s.pos.y, 0), 2); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: n); e.endEncoding(); flush("lightning") }

        // ---- post
        let H = hist[frame % 2], Hp = hist[(frame + 1) % 2]; compute("taa") { e in e.bytes(u, 0); e.textures([H, hdr, Hp, motion, depth]); e.run(g.kernel("taa"), outW, outH) }
        var src: MTLTexture = H; if cam.dof > 0.001 { compute("dof") { e in e.bytes(u, 0); e.textures([H, depth, dofT]); e.run(g.kernel("dof"), outW, outH) }; src = dofT }
        compute("bloom") { e in for i in 0..<bd.count { e.textures([i == 0 ? src : bd[i-1], bd[i]]); e.bytes(Float(i == 0 ? 1 : 0), 0); e.run(g.kernel("bloom_down"), bd[i].width, bd[i].height) }; for i in stride(from: bd.count - 2, through: 0, by: -1) { e.textures([i == bd.count - 2 ? bd[i+1] : bu[i+1], bd[i], bu[i]]); e.run(g.kernel("bloom_up"), bu[i].width, bu[i].height) }; e.bytes(u, 0); e.setBuffer(expBuf, offset: 0, index: 1); e.textures([bd[4]]); e.run(g.kernel("auto_exposure"), 1) }
        let falling = max(wx.rain, wx.snow) > 0.01
        if falling { let rp = MTLRenderPassDescriptor(); rp.colorAttachments[0].texture = precip; rp.colorAttachments[0].loadAction = .clear; rp.colorAttachments[0].storeAction = .store; rp.colorAttachments[0].clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 0); let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.label = "precipitation"; e.vbytes(u, 0); e.fbytes(u, 0); e.setVertexBuffer(shBuf, offset: 0, index: 2); e.setFragmentTexture(depth, index: 0); e.setVertexTexture(world.height, index: 0)
            if wx.rain > 0.01 { e.setRenderPipelineState(pSplash); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: 2600) }
            e.setRenderPipelineState(pPrec); for (k, a) in [(Float(0), wx.rain), (1, wx.snow)] where a > 0.01 { let n = k == 0 ? (9000, 26000) : (9000, 30000); e.vbytes(V4(Float(n.0), k, 0, 0), 1); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 6, instanceCount: n.1) }; e.endEncoding(); flush("precipitation") }
        do { let rp = MTLRenderPassDescriptor(); rp.colorAttachments[0].texture = target; rp.colorAttachments[0].loadAction = .dontCare; rp.colorAttachments[0].storeAction = .store; let e = cb.makeRenderCommandEncoder(descriptor: rp)!; e.setRenderPipelineState(pFinal); e.fbytes(u, 0); e.setFragmentBuffer(expBuf, offset: 0, index: 1); e.setFragmentTexture(src, index: 0); e.setFragmentTexture(bu[0], index: 1); e.setFragmentTexture(falling ? precip : noPrecip, index: 2); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
            if debugView > 0 { e.setRenderPipelineState(pDebug); e.fbytes(UInt32(debugView), 1); for (i, t) in [g0, g1, g2, motion, depth, ao, lit, fxI, clouds, shadow, skyV].enumerated() { e.setFragmentTexture(t, index: i) }; e.setFragmentBuffer(expBuf, offset: 0, index: 2); e.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3) }; e.endEncoding() }
        present?(cb); cb.addCompletedHandler { [weak self] b in if let e = b.error { print("gpu error: \(e)") }; let ms = (b.gpuEndTime - b.gpuStartTime) * 1000; DispatchQueue.main.async { self?.gpuMs = ms }; self?.sem.signal() }; cb.commit(); if prof { cb.waitUntilCompleted() }; last = cb; frame += 1
        lastStats = "terrain \(nodes.count) nodes, instances \(instN)"
    }
    private(set) var last: MTLCommandBuffer?; private(set) var lastStats = ""
}
