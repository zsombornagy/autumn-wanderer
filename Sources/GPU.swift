import Foundation
import Metal

func fail(_ s: String) -> Never { FileHandle.standardError.write(("error: " + s + "\n").data(using: .utf8)!); exit(1) }

/// Thin wrapper: device, shader library compiled from source at launch, pipeline cache
final class GPU {
    let device: MTLDevice, queue: MTLCommandQueue
    private(set) var lib: MTLLibrary
    private var compute: [String: MTLComputePipelineState] = [:]
    let shaderDir: String

    init() {
        guard let d = MTLCreateSystemDefaultDevice(), let q = d.makeCommandQueue() else { fail("no Metal device") }
        device = d; queue = q
        let exe = URL(fileURLWithPath: Bundle.main.executablePath ?? CommandLine.arguments[0]).deletingLastPathComponent()
        let c: [String] = [Bundle.main.resourceURL?.appendingPathComponent("Shaders").path, exe.appendingPathComponent("Shaders").path, FileManager.default.currentDirectoryPath + "/Shaders"].compactMap { $0 }
        guard let dir = c.first(where: { FileManager.default.fileExists(atPath: $0 + "/ShaderTypes.h") }) else { fail("Shaders folder not found") }
        shaderDir = dir
        do { lib = try GPU.compile(d, dir) } catch { fail("shader compilation failed:\n\(error)") }
    }
    static func compile(_ d: MTLDevice, _ dir: String) throws -> MTLLibrary {
        let files = try FileManager.default.contentsOfDirectory(atPath: dir).filter { $0.hasSuffix(".metal") }.sorted()
        var src = "#include <metal_stdlib>\nusing namespace metal;\n" + (try String(contentsOfFile: dir + "/ShaderTypes.h", encoding: .utf8))
        for f in files { src += "\n#line 1 \"\(f)\"\n" + (try String(contentsOfFile: dir + "/" + f, encoding: .utf8)) }
        let o = MTLCompileOptions(); o.mathMode = .fast
        return try d.makeLibrary(source: src, options: o)
    }
    func kernel(_ n: String) -> MTLComputePipelineState {
        if let p = compute[n] { return p }
        guard let f = lib.makeFunction(name: n) else { fail("missing kernel \(n)") }
        do { let p = try device.makeComputePipelineState(function: f); compute[n] = p; return p } catch { fail("\(n): \(error)") }
    }
    func render(_ vs: String, _ fs: String?, colors: [MTLPixelFormat], depth: MTLPixelFormat = .depth32Float, blend: Bool = false) -> MTLRenderPipelineState {
        let d = MTLRenderPipelineDescriptor(); d.label = vs
        guard let v = lib.makeFunction(name: vs) else { fail("missing \(vs)") }; d.vertexFunction = v
        if let fs { guard let f = lib.makeFunction(name: fs) else { fail("missing \(fs)") }; d.fragmentFunction = f }
        for (i, c) in colors.enumerated() { d.colorAttachments[i].pixelFormat = c }
        if blend { let c = d.colorAttachments[0]!; c.isBlendingEnabled = true; c.sourceRGBBlendFactor = .one; c.sourceAlphaBlendFactor = .one; c.destinationRGBBlendFactor = .oneMinusSourceAlpha; c.destinationAlphaBlendFactor = .oneMinusSourceAlpha }     // premultiplied; alpha 0 adds
        d.depthAttachmentPixelFormat = depth
        do { return try device.makeRenderPipelineState(descriptor: d) } catch { fail("\(vs)/\(fs ?? "-"): \(error)") }
    }
    func tex(_ f: MTLPixelFormat, _ w: Int, _ h: Int, depth: Int = 1, layers: Int = 1, mips: Int = 1, type: MTLTextureType? = nil, usage: MTLTextureUsage = [.shaderRead, .shaderWrite], label: String = "") -> MTLTexture {
        let d = MTLTextureDescriptor(); d.textureType = type ?? (depth > 1 ? .type3D : (layers > 1 ? .type2DArray : .type2D)); d.pixelFormat = f; d.width = w; d.height = h; d.depth = depth; d.arrayLength = layers; d.mipmapLevelCount = mips; d.usage = usage; d.storageMode = .private
        guard let t = device.makeTexture(descriptor: d) else { fail("texture \(label) \(w)x\(h)") }; t.label = label; return t
    }
    func buffer(_ n: Int) -> MTLBuffer { device.makeBuffer(length: n, options: .storageModeShared)! }
    func once(_ f: (MTLCommandBuffer) -> Void) { let cb = queue.makeCommandBuffer()!; f(cb); cb.commit(); cb.waitUntilCompleted(); if let e = cb.error { fail("gpu: \(e)") } }
}
extension MTLComputeCommandEncoder {
    func run(_ p: MTLComputePipelineState, _ w: Int, _ h: Int = 1, _ d: Int = 1) {
        setComputePipelineState(p)
        let tw = min(w, h > 1 ? 8 : p.threadExecutionWidth), th = h > 1 ? min(h, 8) : 1
        dispatchThreads(MTLSize(width: w, height: h, depth: d), threadsPerThreadgroup: MTLSize(width: tw, height: th, depth: d > 1 ? min(4, d) : 1))
    }
    func textures(_ t: [MTLTexture?]) { for (i, x) in t.enumerated() { setTexture(x, index: i) } }
    func bytes<T>(_ v: T, _ i: Int) { var x = v; setBytes(&x, length: MemoryLayout<T>.stride, index: i) }
}
extension MTLRenderCommandEncoder {
    func vbytes<T>(_ v: T, _ i: Int) { var x = v; setVertexBytes(&x, length: MemoryLayout<T>.stride, index: i) }
    func fbytes<T>(_ v: T, _ i: Int) { var x = v; setFragmentBytes(&x, length: MemoryLayout<T>.stride, index: i) }
}
