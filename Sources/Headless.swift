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
        if let s = arg("--walk") { game.autoMove = Float(s)! }; game.update(dt); if let c = arg("--cam") { let v = floats(c); let cp = cos(v[4] * .pi / 180); game.camera.pos = V3(v[0], v[1] + (CommandLine.arguments.contains("--rel") ? max(0, game.world.ground(v[0], v[2])) : 0), v[2]); game.camera.fwd = V3(sin(v[3] * .pi / 180) * cp, sin(v[4] * .pi / 180), -cos(v[3] * .pi / 180) * cp); game.camera.fov = (v.count > 5 ? v[5] : 50) * .pi / 180; game.camera.dof = 0 }
        r.render(game.camera, dt: dt, target: t); cpu += Date().timeIntervalSince(c0); r.last!.waitUntilCompleted(); if i >= n / 2 { total += (r.last!.gpuEndTime - r.last!.gpuStartTime) * 1000 } }
    savePNG(t, out); print("\(out): internal \(r.rw)x\(r.rh), gpu \(String(format: "%.1f", total / Double(n - n / 2))) ms, cpu \(String(format: "%.1f", cpu * 1000 / Double(n))) ms, \(r.lastStats)")
    if let p = r.profile { for (k, v) in p.sorted(by: { $0.value > $1.value }) { print(String(format: "  %-14@ %6.2f ms", k as NSString, v / Double(n))) } }
}

/// --record out.mp4 [--seconds S] [--size WxH] [--fps F]: renders the cinematic tour offline at full quality
func runRecord(_ game: Game) {
    let out = arg("--record")!, sz = (arg("--size") ?? "1920x1080").split(separator: "x").compactMap { Int($0) }, fps = Int(arg("--fps") ?? "60")!, url = URL(fileURLWithPath: out), total = Float(arg("--seconds") ?? "\(Cinematic.duration)")!
    try? FileManager.default.removeItem(at: url); guard let w = try? AVAssetWriter(outputURL: url, fileType: .mp4) else { fail("cannot write \(out)") }
    let inp = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: sz[0], AVVideoHeightKey: sz[1], AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: sz[0] * sz[1] * fps / 10]]); inp.expectsMediaDataInRealTime = false
    let ad = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: inp, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA, kCVPixelBufferWidthKey as String: sz[0], kCVPixelBufferHeightKey as String: sz[1]]); w.add(inp); guard w.startWriting() else { fail("writer: \(w.error.map { "\($0)" } ?? "?")") }; w.startSession(atSourceTime: .zero)
    let r = game.renderer; r.resize(sz[0], sz[1], scale: Float(arg("--scale") ?? "0.8")!); let t = sharedTarget(game.g, sz[0], sz[1]); game.cinematic = true; let n = Int(total * Float(fps)); let t0 = Date()
    for i in 0..<n { game.update(1 / Float(fps)); r.render(game.camera, dt: 1 / Float(fps), target: t); r.last!.waitUntilCompleted(); while !inp.isReadyForMoreMediaData { if w.status == .failed { fail("writer: \(w.error!)") }; usleep(1000) }
        var pb: CVPixelBuffer?; CVPixelBufferPoolCreatePixelBuffer(nil, ad.pixelBufferPool!, &pb); CVPixelBufferLockBaseAddress(pb!, []); t.getBytes(CVPixelBufferGetBaseAddress(pb!)!, bytesPerRow: CVPixelBufferGetBytesPerRow(pb!), from: MTLRegionMake2D(0, 0, sz[0], sz[1]), mipmapLevel: 0); CVPixelBufferUnlockBaseAddress(pb!, []); if !ad.append(pb!, withPresentationTime: CMTime(value: CMTimeValue(i), timescale: CMTimeScale(fps))) { fail("append: \(String(describing: w.error))") }
        if i % 60 == 0 { print("\r\(i)/\(n) frames", terminator: ""); fflush(stdout) } }
    inp.markAsFinished(); let s = DispatchSemaphore(value: 0); w.finishWriting { s.signal() }; s.wait(); print("\r\(out): \(n) frames in \(Int(Date().timeIntervalSince(t0))) s, status \(w.status == .completed ? "ok" : "failed \(String(describing: w.error))")")
}
