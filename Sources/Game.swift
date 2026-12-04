import Foundation
import simd

/// Input-independent game state: character controller, clock, weather, camera and cinematic tour
final class Game {
    let g: GPU, world: World, hero: Hero, renderer: Renderer, env = Environment(), rig = CameraRig()
    var camera = Camera(), keys = Set<String>(), autoMove: Float?, cinematic = false, cineT: Float = 0
    private var held: Float = 0, saved: (Float, Int) = (16.39, 0)
    /// Short messages for the HUD
    var onNotice: ((String) -> Void)?

    init() {
        g = GPU(); world = World(g, sunDir: Environment.sun(16.39)); let p = floats(arg("--pos") ?? "0.6,146")
        hero = Hero(g, world, at: V2(p[0], p[1])); renderer = Renderer(g, world, hero, env)
        if let f = arg("--follow") { let v = floats(f); rig.yaw = v[0] * .pi / 180; rig.pitch = v[1] * .pi / 180; rig.dist = v[2] }; rig.reset(hero.pos)
        if let v = arg("--view") { guard let i = Renderer.views.firstIndex(of: v) else { fail("unknown view \(v): \(Renderer.views.joined(separator: ", "))") }; renderer.debugView = i }
    }
    /// One-shot keys
    func press(_ k: String) {
        switch k {
        case "q", "[": env.shift(-1 / 6); held = 0; onNotice?(env.clock)
        case "e", "]": env.shift(1 / 6); held = 0; onNotice?(env.clock)
        case "t": onNotice?(env.nextTime())
        case "n": onNotice?(env.toggleNight())
        case "r": onNotice?(env.next())
        case "l": let a = rig.yaw + 0.18, r: Float = 230, p = V2(camera.pos.x + sin(a) * r, camera.pos.z - cos(a) * r); env.lightning(at: V3(p.x, max(world.ground(p.x, p.y), 0), p.y))
        case "v": renderer.debugView = (renderer.debugView + 1) % Renderer.views.count; onNotice?("View: " + Renderer.views[renderer.debugView])
        case "c": cinematic.toggle(); cineT = 0; Cinematic.cur = -1; if cinematic { saved = (env.hour, env.index) } else { env.set(hour: saved.0); env.set(weather: saved.1, instantly: true); env.holdStorm = false; renderer.cut(); rig.reset(hero.pos) }
        default: break }
    }
    func update(_ dt: Float) {
        // tap for ten minutes, hold to run the clock
        let back = keys.contains("q") || keys.contains("["), fore = keys.contains("e") || keys.contains("]")
        if back != fore { held += dt; if held > 0.3 { env.shift((fore ? 1.1 : -1.1) * dt); onNotice?(env.clock) } }
        env.update(dt, camera: camera, ground: world.ground)
        if cinematic { Cinematic.update(self, dt); return }
        var m = V2(); let yaw = rig.yaw, f = V2(sin(yaw), -cos(yaw)), r = V2(cos(yaw), sin(yaw)); if keys.contains("w") { m += f }; if keys.contains("s") { m -= f }; if keys.contains("d") { m += r }; if keys.contains("a") { m -= r }
        if let a = autoMove { let h = (arg("--head").flatMap { Float($0) }).map { $0 * .pi / 180 } ?? yaw; m = V2(sin(h), -cos(h)) * a } else if length(m) > 0 { m = normalize(m) * (keys.contains("shift") ? 5.6 : 1.75) }
        hero.update(dt, move: m, world: world, env: env, lookYaw: yaw); camera = rig.update(dt, hero: hero, world: world)
    }
}

/// Hand-keyed camera moves. Every shot is a function of its local time
enum Cinematic {
    struct Shot { var len: Float; var start: V2; var head: Float; var walk: Float; var hour: Float = 16.39, weather = 0, bolts: [(Float, V2)] = []; var cam: (Game, Float) -> Camera }
    static func look(_ p: V3, _ at: V3, _ fov: Float, dof: Float = 0) -> Camera { Camera(pos: p, fwd: normalize(at - p), fov: fov * .pi / 180, focus: length(at - p), dof: dof) }
    static func above(_ g: Game, _ x: Float, _ z: Float, _ h: Float) -> V3 { V3(x, max(g.world.heightAt(x, z), 0) + h, z) }
    static let shots: [Shot] = [
        Shot(len: 9, start: V2(2.5, 176), head: 0, walk: 1.55) { g, t in let e = sstep(0, 1, t); let h = g.hero.pos; return look(above(g, lerp(-1.5, 0.2, e), h.z + lerp(3.4, 6.5, e), lerp(0.45, 2.1, e)), h + V3(0.5, lerp(1.15, 1.9, e), -6), 46, dof: 0.25 * (1 - e)) },
        Shot(len: 7, start: V2(-1, 150), head: 0, walk: 1.55) { g, t in let h = g.hero.pos; return look(h + V3(lerp(3.0, 2.2, t), lerp(0.9, 1.35, t), lerp(-2.6, -3.1, t)), h + V3(0, 1.30, 0), 36, dof: 0.5) },
        Shot(len: 8, start: V2(-6, 100), head: 0, walk: 0) { g, t in let e = sstep(-0.1, 1.1, t); return look(above(g, lerp(-15, 9, e), lerp(91, 81, e), lerp(1.5, 1.9, e)), V3(lerp(4, 14, e), lerp(5, 7, e), 44), 48) },
        Shot(len: 8, start: V2(-6, 100), head: 0, walk: 0) { g, t in let e = sstep(-0.1, 1.1, t); return look(V3(lerp(19, 8, e), lerp(1.3, 4.5, e), lerp(66, 14, e)), V3(lerp(0, -60, e), lerp(9, 24, e), lerp(-30, -180, e)), 46) },
        Shot(len: 8, start: V2(-196, -112), head: 0.2, walk: 1.6) { g, t in let e = sstep(0, 1, t), p = g.world.pagoda; let a = lerp(0.95, 0.35, e); return look(p + V3(sin(a) * 62, lerp(3, 30, e), cos(a) * 62), p + V3(0, lerp(13, 17, e), 0), 50) },
        // storm, night, snow
        Shot(len: 8, start: V2(-1, 158), head: 0, walk: 1.6, hour: 15.2, weather: 3, bolts: [(1.6, V2(-60, 330)), (5.2, V2(40, 290))]) { g, t in let h = g.hero.pos; return look(h + V3(lerp(1.5, 0.9, t), lerp(0.9, 1.25, t), lerp(-3.6, -3.0, t)), h + V3(0.1, 1.42, 0), 44, dof: 0.2) },
        Shot(len: 5, start: V2(-6, 100), head: 0, walk: 0, hour: 16.9, weather: 3, bolts: [(1.1, V2(60, -150)), (3.2, V2(-40, -120))]) { g, t in look(above(g, lerp(-12, -10, t), 92, 1.6), V3(8, 13, 44), 56) },
        Shot(len: 8, start: V2(1, 172), head: 0, walk: 1.55, hour: 4.3) { g, t in let e = sstep(0, 1, t), h = g.hero.pos; return look(above(g, lerp(-2.4, -1.0, e), h.z + 4.8, lerp(0.7, 1.6, e)), h + V3(1.2, lerp(2.2, 2.7, e), -6), 52, dof: 0.05) },
        Shot(len: 8, start: V2(-2, 152), head: 0, walk: 1.5, hour: 12.5, weather: 4) { g, t in let e = sstep(0, 1, t), h = g.hero.pos; return look(above(g, lerp(-5.5, -3.2, e), lerp(134, 131, e), lerp(2.6, 1.5, e)), h + V3(0, 1.2, 0), 44, dof: 0.12) },
        Shot(len: 9, start: V2(0, 140), head: 0, walk: 5.4) { g, t in let e = sstep(0, 1, t); let a = lerp(-0.55, 0.45, e); return look(above(g, -20 + sin(a) * 30, lerp(190, 140, e), lerp(24, 44, e)), V3(lerp(0, 10, e), lerp(8, 24, e), lerp(60, -120, e)), 52) },
    ]
    static var duration: Float { shots.reduce(0) { $0 + $1.len } }
    nonisolated(unsafe) static var cur = -1
    static func update(_ g: Game, _ dt: Float) {
        var t = fmod(g.cineT, duration), i = 0; while i < shots.count - 1 && t >= shots[i].len { t -= shots[i].len; i += 1 }; let s = shots[i]; if cur != i { cur = i; g.env.set(hour: s.hour); g.env.set(weather: s.weather, instantly: true); g.env.holdStorm = true; g.renderer.cut(); g.hero.teleport(s.start, .pi + s.head, g.world); for _ in 0..<90 { step(g, s, 1 / 60) } }; for b in s.bolts where t < b.0 && t + dt >= b.0 { g.env.lightning(at: V3(b.1.x, max(g.world.ground(b.1.x, b.1.y), 0), b.1.y)) }; step(g, s, dt); g.camera = s.cam(g, t / s.len); g.camera.pos.y = max(g.camera.pos.y, g.world.ground(g.camera.pos.x, g.camera.pos.z) + 0.35, 0.3); g.cineT += dt
    }
    private static func step(_ g: Game, _ s: Shot, _ dt: Float) { // follow the path if there is one nearby
        var m = V2(); if s.walk > 0 { let p = V2(g.hero.pos.x, g.hero.pos.z); let pts = g.world.path; var b = 0; var bd: Float = 1e9; for (k, q) in pts.enumerated() { let d = length(V2(q.x, q.z) - p); if d < bd { bd = d; b = k } }; let q = pts[min(b + 3, pts.count - 1)]; let d = V2(q.x, q.z) - p; if length(d) > 0.5 { m = normalize(d) * s.walk } }; g.hero.update(dt, move: m, world: g.world, env: g.env, lookYaw: nil) }
}
