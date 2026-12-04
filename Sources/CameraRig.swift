import Foundation
import simd

struct Camera { var pos = V3(0, 20, 150), fwd = V3(0, 0, -1), fov: Float = 50 * .pi / 180, focus: Float = 12, dof: Float = 0 }

/// Over-the-shoulder camera on a boom. Rules, in order of priority:
/// 1. the camera never gets closer than `margin` to terrain, decks, rocks, trunks or walls
/// 2. small bumps lift it, so looking up from a low angle slides along the ground instead of zooming into the hat
/// 3. anything bigger shortens the boom at once, and the boom grows back slowly
final class CameraRig {
    var yaw: Float = 0.10, pitch: Float = -0.045, dist: Float = 4.2
    private var focus = V3(), boom: Float = 4.2, lift: Float = 0, t: Float = 0, side: Float = 0.6
    static let margin: Float = 0.34
    func reset(_ p: V3) { focus = p + V3(0, 1.45, 0); boom = dist; lift = 0 }
    func look(_ dx: Float, _ dy: Float) { yaw += dx * 0.0026; pitch = max(-1.1, min(0.75, pitch - dy * 0.0026)) }

    func update(_ dt: Float, hero: Hero, world: World) -> Camera {
        t += dt; let tgt = hero.pos + V3(0, 1.45, 0); focus += (tgt - focus) * damp(12, dt); if length(tgt - focus) > 8 { focus = tgt }
        let cp = cos(pitch), fw = V3(sin(yaw) * cp, sin(pitch), -cos(yaw) * cp), rt = V3(cos(yaw), 0, sin(yaw)), m = CameraRig.margin
        // shoulder offset shrinks next to walls and trunks
        var s = 0.62 * min(1, dist / 4); while s > 0 && world.blocked(focus + rt * s, m) { s -= 0.1 }; s = max(s, 0); side = s < side ? s : side + (s - side) * damp(4, dt)
        let root = focus + rt * side, want = dist + hero.speed * 0.12, maxLift: Float = 1.1
        func need(_ p: V3) -> Float { world.floorNear(p.x, p.z) + m - p.y }
        var free: Float = 0.5, k: Float = 0.5
        while k <= want { let q = root - fw * k, n = need(q); if n > maxLift || world.blocked(q + V3(0, max(n, 0), 0), m, trunks: false) { break }; free = k; k += 0.1 }
        while free > 0.6 { let q = root - fw * free; if !world.blocked(q + V3(0, max(need(q), 0), 0), m) { break }; free -= 0.1 }
        boom = free < boom ? free : boom + (free - boom) * damp(2.6, dt)
        var p = root - fw * boom; let n = max(need(p), 0); lift = n > lift ? n : lift + (n - lift) * damp(5, dt); p.y += lift
        // growing back may pass through a trunk: step over it
        if world.blocked(p, m - 0.06) { var b = boom, found = false; while b < free { b += 0.1; let q = root - fw * b, u = q + V3(0, max(need(q), 0), 0); if !world.blocked(u, m - 0.06) { boom = b; p = u; found = true; break } }
            if !found { b = boom; while b > 0.1 { b -= 0.1; let q = root - fw * b, u = q + V3(0, max(need(q), 0), 0); if !world.blocked(u, m - 0.06) { boom = b; p = u; break } } } }
        // hand-held sway, then the hard floor once more
        p += V3(sin(t * 1.1), sin(t * 1.7 + 1), 0) * 0.008 * (1 + sat(hero.speed / 5) * 2); p.y = max(p.y, world.floorNear(p.x, p.z) + m - 0.02)
        return Camera(pos: p, fwd: fw, fov: lerp(50, 57, sstep(2.5, 5.5, hero.speed)) * .pi / 180, focus: boom, dof: 0.10)
    }
}
