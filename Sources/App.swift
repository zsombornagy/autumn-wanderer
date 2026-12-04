import AppKit
import MetalKit

final class GameView: MTKView {
    var onKey: ((String, Bool) -> Void)?, onMouse: ((Float, Float) -> Void)?, onZoom: ((Float) -> Void)?, onClick: (() -> Void)?
    override var acceptsFirstResponder: Bool { true }
    private func name(_ e: NSEvent) -> String { switch e.keyCode { case 53: return "esc"; case 126: return "w"; case 125: return "s"; case 123: return "a"; case 124: return "d"; case 13: return "w"; case 0: return "a"; case 1: return "s"; case 2: return "d"
        // by position, so these work on every keyboard layout
        case 12: return "q"; case 14: return "e"; case 33: return "["; case 30: return "]"; case 18: return "1"; case 19: return "2"; case 20: return "3"; case 21: return "4"; case 23: return "5"; case 22: return "6"; case 29: return "0"; default: return e.charactersIgnoringModifiers?.lowercased() ?? "" } }
    override func keyDown(with e: NSEvent) { if !e.isARepeat { onKey?(name(e), true) } }
    override func keyUp(with e: NSEvent) { onKey?(name(e), false) }
    override func flagsChanged(with e: NSEvent) { onKey?("shift", e.modifierFlags.contains(.shift)) }
    override func mouseMoved(with e: NSEvent) { onMouse?(Float(e.deltaX), Float(e.deltaY)) }
    override func mouseDragged(with e: NSEvent) { onMouse?(Float(e.deltaX), Float(e.deltaY)) }
    override func scrollWheel(with e: NSEvent) { onZoom?(Float(e.scrollingDeltaY)) }
    override func mouseDown(with e: NSEvent) { onClick?() }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, MTKViewDelegate {
    var win: NSWindow!, view: GameView!, game: Game?, hud = NSTextField(labelWithString: "Generating world…"), captured = false, last = CACurrentMediaTime(), avg = 0.0, slow = 0, fast = 0, showHUD = true, scale: Float = 0.6, autoScale = true, fpsAvg = 60.0, hudT = 0.0
    static let scales: [Float] = [0.42, 0.5, 0.6, 0.72, 0.85, 1.0]; var noticeT = 0.0, toast = NSTextField(labelWithString: "")
    let help = "WASD walk   Shift run   Mouse look   Scroll zoom   C cinematic   F fullscreen   H hide HUD   Esc release mouse\nQ E clock (tap or hold)   T next time of day   N night   R weather   L lightning   V render passes   1-6 resolution   0 auto"
    func applicationDidFinishLaunching(_ n: Notification) {
        let menu = NSMenu(), item = NSMenuItem(); menu.addItem(item); let sub = NSMenu(); sub.addItem(withTitle: "Quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"); item.submenu = sub; NSApp.mainMenu = menu
        win = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 810), styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false); win.title = "Autumn Wanderer"; win.delegate = self; win.collectionBehavior = .fullScreenPrimary; win.backgroundColor = .black; win.isReleasedWhenClosed = false
        hud.font = .monospacedSystemFont(ofSize: 11, weight: .medium); hud.textColor = NSColor.white.withAlphaComponent(0.85); hud.maximumNumberOfLines = 4; hud.translatesAutoresizingMaskIntoConstraints = false; let sh = NSShadow(); sh.shadowColor = .black; sh.shadowBlurRadius = 3; hud.shadow = sh
        view = GameView(frame: win.contentView!.bounds, device: MTLCreateSystemDefaultDevice()); view.autoresizingMask = [.width, .height]; view.colorPixelFormat = .bgra8Unorm; view.framebufferOnly = true; view.preferredFramesPerSecond = 60; view.colorspace = CGColorSpace(name: CGColorSpace.sRGB); view.isPaused = true; view.autoResizeDrawable = false; win.contentView = view; view.addSubview(hud); hud.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: 14).isActive = true; hud.bottomAnchor.constraint(equalTo: view.bottomAnchor, constant: -12).isActive = true
        toast.font = .systemFont(ofSize: 26, weight: .light); toast.textColor = .white; toast.shadow = sh; toast.alphaValue = 0; toast.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(toast); toast.centerXAnchor.constraint(equalTo: view.centerXAnchor).isActive = true; toast.topAnchor.constraint(equalTo: view.topAnchor, constant: 46).isActive = true
        win.center(); win.makeKeyAndOrderFront(nil); win.acceptsMouseMovedEvents = true; win.makeFirstResponder(view); NSApp.activate(ignoringOtherApps: true)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [self] in let g = Game(); game = g; view.delegate = self; wire(g); last = CACurrentMediaTime(); view.isPaused = false }
    }
    func wire(_ g: Game) {
        view.onClick = { [self] in if !captured { capture(true) } }; view.onMouse = { [self] x, y in if captured && !g.cinematic { g.rig.look(x, y) } }; view.onZoom = { d in g.rig.dist = max(1.6, min(12, g.rig.dist - d * 0.04)) }
        g.onNotice = { [self] s in toast.stringValue = s; noticeT = CACurrentMediaTime() }
        view.onKey = { [self] k, down in if down { g.keys.insert(k) } else { g.keys.remove(k); return }; g.press(k)
            switch k { case "esc": capture(false); case "h": showHUD.toggle(); hud.isHidden = !showHUD; case "f": win.toggleFullScreen(nil); case "0": autoScale = true; case "1", "2", "3", "4", "5", "6": autoScale = false; scale = AppDelegate.scales[Int(k)! - 1]; default: break } }
    }
    func capture(_ on: Bool) { if on == captured { return }; captured = on; CGAssociateMouseAndMouseCursorPosition(on ? 0 : 1); if on { NSCursor.hide() } else { NSCursor.unhide() } }
    func windowDidResignKey(_ n: Notification) { capture(false); game?.keys.removeAll() }
    func applicationShouldTerminateAfterLastWindowClosed(_ s: NSApplication) -> Bool { true }
    func mtkView(_ v: MTKView, drawableSizeWillChange s: CGSize) {}
    func draw(in v: MTKView) {
        let b = v.convertToBacking(v.bounds).size, cap = min(1, 3200 / max(b.width, 1)), want = CGSize(width: max(64, (b.width * cap).rounded()), height: max(64, (b.height * cap).rounded())); if v.drawableSize != want { v.drawableSize = want }       // 5K/6K displays: let the compositor do the last bit of scaling
        guard let g = game, let d = v.currentDrawable else { return }; let now = CACurrentMediaTime(), dt = min(now - last, 0.1); last = now; fpsAvg += (1 / max(dt, 1e-3) - fpsAvg) * 0.05
        // resolution governor: keep the GPU below ~15 ms
        let ms = g.renderer.gpuMs; avg += (ms - avg) * 0.05; if autoScale { let i = AppDelegate.scales.firstIndex(of: scale) ?? 2; slow = avg > 15.5 ? slow + 1 : 0; fast = avg < 8.5 ? fast + 1 : 0; if slow > 45 && i > 0 { scale = AppDelegate.scales[i - 1]; slow = 0; avg = 12 } else if fast > 150 && i < 4 { scale = AppDelegate.scales[i + 1]; fast = 0; avg = 12 } }
        let w = d.texture.width, h = d.texture.height; g.renderer.resize(w, h, scale: scale); g.update(Float(dt)); g.renderer.render(g.camera, dt: Float(dt), target: d.texture) { $0.present(d) }
        if showHUD && now - hudT > 0.25 { hudT = now; hud.stringValue = String(format: "%@   %@\n%.0f fps   GPU %.1f ms   %dx%d → %dx%d%@\n%@", g.env.clock, g.env.now.name, fpsAvg, avg, g.renderer.rw, g.renderer.rh, w, h, autoScale ? " (auto)" : "", captured ? "Q E clock   T time of day   N night   R weather   L lightning   C tour   Esc all controls" : "Click to take control\n" + help) }
        if showHUD || toast.alphaValue > 0 { toast.alphaValue = CGFloat(max(0, min(1, 2.4 - (now - noticeT)))) * (showHUD ? 1 : 0) }
    }
}
func runApp() { let app = NSApplication.shared, d = AppDelegate(); app.setActivationPolicy(.regular); app.delegate = d; withExtendedLifetime(d) { app.run() } }
