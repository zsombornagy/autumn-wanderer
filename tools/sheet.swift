// Test helper (macOS): tiles images into one sheet.  Build: swiftc -O tools/sheet.swift -o tools/bin/sheet
// Use: tools/bin/sheet out.png <columns> <width of each> a.png b.png ...
import AppKit
let a = CommandLine.arguments, cols = Int(a[2])!, W = Int(a[3])!, imgs = a[4...].map { NSImage(contentsOfFile: $0)! }
let hs = imgs.map { Int(CGFloat(W) * $0.size.height / $0.size.width) }, rows = (imgs.count + cols - 1) / cols
let rowH = (0..<rows).map { r in (0..<cols).compactMap { r * cols + $0 < imgs.count ? hs[r * cols + $0] : nil }.max()! }, H = rowH.reduce(0, +)
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: W * cols, pixelsHigh: H, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep); var y = H
for r in 0..<rows { y -= rowH[r]; for c in 0..<cols where r * cols + c < imgs.count { let i = r * cols + c; imgs[i].draw(in: NSRect(x: c * W, y: y + rowH[r] - hs[i], width: W, height: hs[i])) } }
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[1]))
