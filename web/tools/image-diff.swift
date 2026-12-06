// Test helper (macOS): compares two images of the same size and prints how far apart they are.
// Build: swiftc -O tools/image-diff.swift -o tools/bin/image-diff
// Use:   tools/bin/image-diff a.png b.png  ->  "max 12  mean 0.031  over8 0.0012" (channel values 0..255; over8: share of pixels off by more than 8)
//        with a third argument, also lists where the pixels off by more than 8 are, in a grid of 8 x 8 cells
import AppKit

func pixels(_ path: String) -> (Int, Int, [UInt8]) {
    guard let image = NSImage(contentsOfFile: path), let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("cannot read \(path)"); exit(1) }
    let w = cg.width, h = cg.height; var data = [UInt8](repeating: 0, count: w * h * 4)
    let ctx = CGContext(data: &data, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    ctx.draw(cg, in: CGRect(x: 0, y: 0, width: w, height: h)); return (w, h, data)
}
let a = pixels(CommandLine.arguments[1]), b = pixels(CommandLine.arguments[2])
guard a.0 == b.0 && a.1 == b.1 else { print("sizes differ: \(a.0)x\(a.1) vs \(b.0)x\(b.1)"); exit(1) }
var mx = 0, sum = 0, over = 0
for p in 0..<(a.0 * a.1) {
    var worst = 0
    for c in 0..<3 { let d = abs(Int(a.2[p * 4 + c]) - Int(b.2[p * 4 + c])); sum += d; worst = max(worst, d) }
    mx = max(mx, worst); if worst > 8 { over += 1 }
}
let n = Double(a.0 * a.1)
print(String(format: "max %d  mean %.3f  over8 %.4f", mx, Double(sum) / n / 3, Double(over) / n))
if CommandLine.arguments.count > 3 {
    var cells = [Int](repeating: 0, count: 64)
    for p in 0..<(a.0 * a.1) where (0..<3).contains(where: { abs(Int(a.2[p * 4 + $0]) - Int(b.2[p * 4 + $0])) > 8 }) { cells[(p / a.0) * 8 / a.1 * 8 + (p % a.0) * 8 / a.0] += 1 }
    for r in 0..<8 { print((0..<8).map { String(format: "%6d", cells[r * 8 + $0]) }.joined()) }
}
