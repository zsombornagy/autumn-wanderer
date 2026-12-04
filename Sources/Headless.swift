import Foundation
import Metal
import AVFoundation
import ImageIO
import UniformTypeIdentifiers
import simd

func arg(_ n: String) -> String? { let a = CommandLine.arguments; if let i = a.firstIndex(of: n), i + 1 < a.count { return a[i + 1] }; return nil }
func floats(_ s: String) -> [Float] { s.split(separator: ",").compactMap { Float($0) } }

func sharedTarget(_ g: GPU, _ w: Int, _ h: Int) -> MTLTexture { let d = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .bgra8Unorm, width: w, height: h, mipmapped: false); d.usage = [.renderTarget, .shaderRead]; d.storageMode = .shared; return g.device.makeTexture(descriptor: d)! }
func savePNG(_ t: MTLTexture, _ path: String) {
    var b = [UInt8](repeating: 0, count: t.width * t.height * 4); t.getBytes(&b, bytesPerRow: t.width * 4, from: MTLRegionMake2D(0, 0, t.width, t.height), mipmapLevel: 0)
    let c = CGContext(data: &b, width: t.width, height: t.height, bitsPerComponent: 8, bytesPerRow: t.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue)!, img = c.makeImage()!
    let type: UTType = path.hasSuffix("jpg") ? .jpeg : .png; let d = CGImageDestinationCreateWithURL(URL(fileURLWithPath: path) as CFURL, type.identifier as CFString, 1, nil)!; CGImageDestinationAddImage(d, img, [kCGImageDestinationLossyCompressionQuality: 0.93] as CFDictionary); if !CGImageDestinationFinalize(d) { fail("could not write \(path)") }
}

/// --shot out.png [--cam x,y,z,yaw,pitch[,fov]] [--follow yaw,pitch,dist] [--size WxH] [--frames N] [--walk speed] [--profile]
func runShot(_ game: Game) {
    let out = arg("--shot")!, sz = (arg("--size") ?? "1600x900").split(separator: "x").compactMap { Int($0) }, n = Int(arg("--frames") ?? "60")!, r = game.renderer; r.resize(sz[0], sz[1], scale: Float(arg("--scale") ?? "0.667")!); let t = sharedTarget(game.g, sz[0], sz[1])
    if CommandLine.arguments.contains("--profile") { r.profile = [:] }; var total = 0.0, cpu = 0.0
    for i in 0..<n { let dt: Float = 1 / 60, c0 = Date()
        if let s = arg("--walk") { game.autoMove = Float(s)! }; game.update(dt); if let b = arg("--bolt"), i == n - Int(floats(b)[3]) { let v = floats(b); game.env.lightning(at: V3(v[0], v[1], v[2])) }; if let c = arg("--cam") { let v = floats(c); let cp = cos(v[4] * .pi / 180); game.camera.pos = V3(v[0], v[1] + (CommandLine.arguments.contains("--rel") ? max(0, game.world.ground(v[0], v[2])) : 0), v[2]); game.camera.fwd = V3(sin(v[3] * .pi / 180) * cp, sin(v[4] * .pi / 180), -cos(v[3] * .pi / 180) * cp); game.camera.fov = (v.count > 5 ? v[5] : 50) * .pi / 180; game.camera.dof = 0 }
        r.render(game.camera, dt: dt, target: t); cpu += Date().timeIntervalSince(c0); r.last!.waitUntilCompleted(); if i >= n / 2 { total += (r.last!.gpuEndTime - r.last!.gpuStartTime) * 1000 } }
    savePNG(t, out); print("\(out): internal \(r.rw)x\(r.rh), gpu \(String(format: "%.1f", total / Double(n - n / 2))) ms, cpu \(String(format: "%.1f", cpu * 1000 / Double(n))) ms, \(r.lastStats)")
    if let p = r.profile { for (k, v) in p.sorted(by: { $0.value > $1.value }) { print(String(format: "  %-14@ %6.2f ms", k as NSString, v / Double(n))) } }
}

/// --record out.mp4 [--seconds S] [--size WxH] [--fps F]: renders the cinematic tour offline at full quality
func runRecord(_ game: Game) {
    let out = arg("--record")!, sz = (arg("--size") ?? "1920x1080").split(separator: "x").compactMap { Int($0) }, fps = Int(arg("--fps") ?? "60")!, url = URL(fileURLWithPath: out), total = Float(arg("--seconds") ?? "\(Cinematic.duration)")!
    try? FileManager.default.removeItem(at: url); guard let w = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { fail("cannot write \(out)") }
    let inp = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: sz[0], AVVideoHeightKey: sz[1], AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: Int((arg("--mbps").flatMap { Double($0) } ?? Double(sz[0] * sz[1] * fps) / 1e7) * 1e6), AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel]]); inp.expectsMediaDataInRealTime = false
    let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: inp, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: sz[0], kCVPixelBufferHeightKey as String: sz[1]]); w.add(inp); guard w.startWriting() else { fail("writer: \(w.error.map { "\($0)" } ?? "?")") }; w.startSession(atSourceTime: .zero)
    let r = game.renderer; r.resize(sz[0], sz[1], scale: Float(arg("--scale") ?? "0.8")!); let t = sharedTarget(game.g, sz[0], sz[1]); game.cinematic = true; let n = Int(total * Float(fps)); let t0 = Date()
    for i in 0..<n { game.update(1 / Float(fps)); r.render(game.camera, dt: 1 / Float(fps), target: t); r.last!.waitUntilCompleted(); while !inp.isReadyForMoreMediaData { if w.status == .failed { fail("writer: \(w.error!)") }; usleep(1000) }
        var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb); CVPixelBufferLockBaseAddress(pb!, []); t.getBytes(CVPixelBufferGetBaseAddress(pb!)!, bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), from: MTLRegionMake2D(0, 0, sz[0], sz[1]), mipmapLevel: 0); CVPixelBufferUnlockBaseAddress(pb!, []); if !ad.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: CMTimeScale(fps))) { fail("append: \(String(describing: w.error))") }
        if i % 60 == 0 { print("\r\(i)/\(n) frames", terminator: ""); fflush(stdout) } }
    inp.markAsFinished(); let s = DispatchSemaphore(value: 0); w.finishWriting { s.signal() }; s.wait(); print("\r\(out): \(n) frames in \(Int(Date().timeIntervalSince(t0))) s, status \(w.status == .completed ? "ok" : "failed \(String(describing: w.error))")")
}

/// --test-camera [--frames N]: walks and looks around at random and reports every frame in which something solid touches the near plane
func runCameraTest(_ game: Game) {
    let n = Int(arg("--frames") ?? "120000")!, w = game.world, rig = game.rig, hero = game.hero, dt: Float = 1 / 60; var rng = RNG(5), bad = 0, worst: Float = 9, closest: Float = 9, spin = V2(), dir: Float = 0, pace: Float = 0, jump: Float = 0, prev = V3()
    for i in 0..<n {
        if i % 600 == 0 { while true { let x = rng.r(-230, 120), z = rng.r(-290, 240); if w.heightAt(x, z) > 0.2 && !w.blocked(V3(x, w.ground(x, z) + 1, z), 0.6) { hero.teleport(V2(x, z), rng.r(0, 6.28), w); rig.reset(hero.pos); break } } }
        if i % 45 == 0 { spin = V2(rng.r(-1, 1), rng.r(-1, 1)) * (rng.f() < 0.25 ? 40 : 8); dir = rng.r(0, 6.28); pace = [0, 1.75, 5.6][Int(rng.f() * 3)]; rig.dist = rng.r(1.6, 12) }
        rig.look(spin.x, spin.y); hero.update(dt, move: V2(sin(dir), cos(dir)) * pace, world: w, env: game.env, lookYaw: rig.yaw); let c = rig.update(dt, hero: hero, world: w), p = c.pos
        // near plane corners lie 0.14 m from the eye
        var clear: Float = 9; for a in 0..<8 { let o = V2(cos(Float(a) * .pi / 4), sin(Float(a) * .pi / 4)) * 0.14; clear = min(clear, p.y - max(w.ground(p.x + o.x, p.z + o.y), 0)) }; if w.blocked(p, 0.14) { clear = min(clear, 0) }
        if clear < 0.14 { bad += 1 }; worst = min(worst, clear); closest = min(closest, length(p - hero.pos - V3(0, 1.5, 0))); if i % 600 > 1 { jump = max(jump, length(p - prev)) }; prev = p
    }
    print("camera test: \(n) frames, \(bad) touching the near plane, smallest clearance \(worst) m, closest to the hero \(closest) m, largest step \(jump) m")
}
