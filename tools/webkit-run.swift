// Test helper (macOS): loads a page in WebKit, prints what it posts to window.webkit.messageHandlers.log,
// and saves a snapshot to out.png when it posts DONE.
// Build: swiftc -O tools/webkit-run.swift -o tools/bin/webkit-run
// Use:   tools/bin/webkit-run <url> <out.png> <timeout s> <width> <height>
import AppKit
import WebKit

// A window that never takes focus: it does not activate the app, cannot become key, and lets clicks through. It floats, so that
// WebKit never finds it hidden behind other windows and slows the page down
final class Quiet: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

final class Host: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    var web: WKWebView!, win: NSWindow!
    func userContentController(_ u: WKUserContentController, didReceive m: WKScriptMessage) {
        print(m.body)
        guard "\(m.body)".hasPrefix("DONE") else { return }
        web.takeSnapshot(with: nil) { image, _ in
            if let t = image?.tiffRepresentation, let r = NSBitmapImageRep(data: t) { try? r.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: CommandLine.arguments[2])) }
            exit(0)
        }
    }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { print("load failed", e); exit(1) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { print("load failed", e); exit(1) }
}

setvbuf(stdout, nil, _IOLBF, 0)
let a = CommandLine.arguments, app = NSApplication.shared
guard a.count == 6 else { print("usage: webkit-run <url> <out.png> <timeout s> <width> <height>"); exit(64) }
app.setActivationPolicy(.prohibited) // background only: never the active app, never takes focus
let host = Host(), config = WKWebViewConfiguration(); config.userContentController.add(host, name: "log")
host.web = WKWebView(frame: NSRect(x: 0, y: 0, width: Int(a[4])!, height: Int(a[5])!), configuration: config); host.web.navigationDelegate = host
host.win = Quiet(contentRect: host.web.frame, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
host.win.contentView = host.web; host.win.level = .floating; host.win.ignoresMouseEvents = true
host.win.hidesOnDeactivate = false; host.win.collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle]; host.win.orderFrontRegardless()
host.web.load(URLRequest(url: URL(string: a[1])!))
DispatchQueue.main.asyncAfter(deadline: .now() + (Double(a[3]) ?? 40)) { print("TIMEOUT"); exit(2) }
app.run()
