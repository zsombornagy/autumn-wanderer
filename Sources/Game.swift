import Foundation
import simd

/// Input-independent game state: character controller, third-person camera, cinematic tour
final class Game {
    let g: GPU, world: World, hero: Hero, renderer: Renderer
    var camera = Camera(); var yaw: Float = 0.10, pitch: Float = -0.045, dist: Float = 4.2, keys = Set<String>(); var autoMove: Float?; var cinematic = false, cineT: Float = 0, sunAngle: Float = 15.5
    private var focus = V3(), curDist: Float = 4.2, t: Float = 0, shake: Float = 0
    static func sun(_ el: Float) -> V3 { let e = el * .pi / 180, az = normalize(V2(0.50, -0.866)); return normalize(V3(az.x * cos(e), sin(e), az.y * cos(e))) }
    init() {
        if let s = arg("--sun") { sunAngle = Float(s)! }; let s = Game.sun(sunAngle); g = GPU(); world = World(g, sunDir: s); let p = floats(arg("--pos") ?? "0.6,146"); hero = Hero(g, world, at: V2(p[0], p[1])); renderer = Renderer(g, world, hero, sunDir: s); if let f = arg("--follow") { let v = floats(f); yaw = v[0] * .pi / 180; pitch = v[1] * .pi / 180; dist = v[2]; curDist = dist }; focus = hero.pos + V3(0, 1.45, 0)
    }
    func look(_ dx: Float, _ dy: Float) { yaw += dx * 0.0026; pitch = max(-1.1, min(0.75, pitch - dy * 0.0026)) }
    func setSun(_ el: Float) { sunAngle = max(2, min(70, el)); renderer.sunDir = Game.sun(sunAngle); renderer.sunDirty = true }
    var wind: V3 { V3(cos(renderer.windAngle), 0, sin(renderer.windAngle)) * 3.4 * renderer.windStrength }
    func update(_ dt: Float) {
        t += dt; if cinematic { Cinematic.update(self, dt); return }
        var m = V2(); let f = V2(sin(yaw), -cos(yaw)), r = V2(cos(yaw), sin(yaw)); if keys.contains("w") { m += f }; if keys.contains("s") { m -= f }; if keys.contains("d") { m += r }; if keys.contains("a") { m -= r }
        if let a = autoMove { let h = (arg("--head").flatMap { Float($0) }).map { $0 * .pi / 180 } ?? yaw; m = V2(sin(h), -cos(h)) * a } else if length(m) > 0 { m = normalize(m) * (keys.contains("shift") ? 5.6 : 1.75) }
        if keys.contains("[") { setSun(sunAngle - 6 * dt) }; if keys.contains("]") { setSun(sunAngle + 6 * dt) }
        hero.update(dt, move: m, world: world, wind: wind); follow(dt)
    }
    func follow(_ dt: Float) {
        let tgt = hero.pos + V3(0, 1.45, 0); focus += (tgt - focus) * damp(12, dt); if length(tgt - focus) > 8 { focus = tgt }
        let cp = cos(pitch), fw = V3(sin(yaw) * cp, sin(pitch), -cos(yaw) * cp), rt = V3(cos(yaw), 0, sin(yaw)); let sh = focus + rt * 0.62 * min(1, dist / 4); var d = dist + hero.speed * 0.12; var k: Float = 0.4; while k < d { let q = sh - fw * k; if q.y < world.ground(q.x, q.z) + 0.28 || q.y < 0.2 { d = max(0.6, k - 0.3); break }; k += 0.2 }
        curDist += (d - curDist) * damp(d < curDist ? 18 : 3, dt); var p = sh - fw * curDist; p.y = max(p.y, max(world.heightAt(p.x, p.z) + 0.25, 0.18)); let mv = sat(hero.speed / 5); p += V3(sin(t * 1.1), sin(t * 1.7 + 1), 0) * 0.008 * (1 + mv * 2); camera = Camera(pos: p, fwd: fw, fov: lerp(50, 57, sstep(2.5, 5.5, hero.speed)) * .pi / 180, focus: curDist, dof: 0.10)
    }
}

/// Hand-keyed camera moves. Every shot is a function of its local time
enum Cinematic {
    struct Shot { var len: Float; var start: V2; var head: Float; var walk: Float; var cam: (Game, Float) -> Camera }
    static func look(_ p: V3, _ at: V3, _ fov: Float, dof: Float = 0) -> Camera { Camera(pos: p, fwd: normalize(at - p), fov: fov * .pi / 180, focus: length(at - p), dof: dof) }
    static func above(_ g: Game, _ x: Float, _ z: Float, _ h: Float) -> V3 { V3(x, max(g.world.heightAt(x, z), 0) + h, z) }
    static let shots: [Shot] = [
        Shot(len: 9, start: V2(2.5, 176), head: 0, walk: 1.55) { g, t in let e = sstep(0, 1, t); let h = g.hero.pos; return look(above(g, lerp(-1.5, 0.2, e), h.z + lerp(3.4, 6.5, e), lerp(0.45, 2.1, e)), h + V3(0.5, lerp(1.15, 1.9, e), -6), 46, dof: 0.25 * (1 - e)) },
        Shot(len: 7, start: V2(-1, 150), head: 0, walk: 1.55) { g, t in let h = g.hero.pos; return look(h + V3(lerp(3.0, 2.2, t), lerp(0.9, 1.35, t), lerp(-2.6, -3.1, t)), h + V3(0, 1.30, 0), 36, dof: 0.5) },
        Shot(len: 8, start: V2(-6, 100), head: 0, walk: 0) { g, t in let e = sstep(-0.1, 1.1, t); return look(above(g, lerp(-15, 9, e), lerp(91, 81, e), lerp(1.5, 1.9, e)), V3(lerp(4, 14, e), lerp(5, 7, e), 44), 48) },
        Shot(len: 8, start: V2(-6, 100), head: 0, walk: 0) { g, t in let e = sstep(-0.1, 1.1, t); return look(V3(lerp(19, 8, e), lerp(1.3, 4.5, e), lerp(66, 14, e)), V3(lerp(0, -60, e), lerp(9, 24, e), lerp(-30, -180, e)), 46) },
        Shot(len: 8, start: V2(-196, -112), head: 0.2, walk: 1.6) { g, t in let e = sstep(0, 1, t), p = g.world.pagoda; let a = lerp(0.95, 0.35, e); return look(p + V3(sin(a) * 62, lerp(3, 30, e), cos(a) * 62), p + V3(0, lerp(13, 17, e), 0), 50) },
        Shot(len: 9, start: V2(0, 140), head: 0, walk: 5.4) { g, t in let e = sstep(0, 1, t); let a = lerp(-0.55, 0.45, e); return look(above(g, -20 + sin(a) * 30, lerp(190, 140, e), lerp(24, 44, e)), V3(lerp(0, 10, e), lerp(8, 24, e), lerp(60, -120, e)), 52) },
    ]
    static var duration: Float { shots.reduce(0) { $0 + $1.len } }
    nonisolated(unsafe) static var cur = -1
    static func update(_ g: Game, _ dt: Float) {
        var t = fmod(g.cineT, duration), i = 0; while i < shots.count - 1 && t >= shots[i].len { t -= shots[i].len; i += 1 }; let s = shots[i]; if cur != i { cur = i; g.hero.teleport(s.start, .pi + s.head, g.world); for _ in 0..<90 { step(g, s, 1 / 60) } }; step(g, s, dt); g.camera = s.cam(g, t / s.len); g.camera.pos.y = max(g.camera.pos.y, g.world.ground(g.camera.pos.x, g.camera.pos.z) + 0.35, 0.3); g.cineT += dt
    }
    private static func step(_ g: Game, _ s: Shot, _ dt: Float) { // follow the path if there is one nearby
        var m = V2(); if s.walk > 0 { let p = V2(g.hero.pos.x, g.hero.pos.z); let pts = g.world.path; var b = 0; var bd: Float = 1e9; for (k, q) in pts.enumerated() { let d = length(V2(q.x, q.z) - p); if d < bd { bd = d; b = k } }; let q = pts[min(b + 3, pts.count - 1)]; let d = V2(q.x, q.z) - p; if length(d) > 0.5 { m = normalize(d) * s.walk } }; g.hero.update(dt, move: m, world: g.world, wind: g.wind) }
}
extension Hero { func teleport(_ p: V2, _ h: Float, _ w: World) { pos = V3(p.x, w.ground(p.x, p.y), p.y); heading = h; speed = 0; resetGround() } }
