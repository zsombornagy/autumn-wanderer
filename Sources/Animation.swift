import Foundation
import Metal
import simd

/// The wanderer: locomotion state, fully procedural full-body animation and the simulated cape.
/// There are no keyframes. Feet are planted by a gait function, legs and arms are solved with two-bone IK
final class Hero {
    var pos: V3, heading: Float = .pi, speed: Float = 0, phase: Float = 0, time: Float = 0
    var skin = Skin(); let cape = Cape(); let vb, ib, capeIB: MTLBuffer; let count: Int
    /// Recent footprints: xyz and heading
    private(set) var steps: [V4] = []
    private var mats = [M4](repeating: matrix_identity_float4x4, count: Int(MAX_BONES)), prev: [M4] = []
    private var slopeY: Float, turn: Float = 0, lastHeading: Float = .pi, fade: Float = 0, run: Float = 0, accel: Float = 0, lastSpeed: Float = 0, gaze: Float = 0, hatHold: Float = 0, bow: Float = 0, side: Float = 0, lastPlant = [false, false]

    init(_ g: GPU, _ w: World, at: V2) {
        let m = buildBody(); vb = g.device.makeBuffer(bytes: m.v, length: m.v.count * MemoryLayout<SkinVertex>.stride)!; ib = g.device.makeBuffer(bytes: m.i, length: m.i.count * 4)!; count = m.i.count; capeIB = g.device.makeBuffer(bytes: cape.idx, length: cape.idx.count * 4)!
        pos = V3(at.x, w.ground(at.x, at.y), at.y); slopeY = pos.y; if CommandLine.arguments.contains("--verbose") { print("hero vertices", m.v.count) }
    }

    /// move: desired velocity on the ground plane. lookYaw: where the player looks, the head follows
    func update(_ dt: Float, move: V2, world w: World, env: Environment, lookYaw: Float?) {
        time += dt; let want = length(move)
        if want > 0.05 { var d = atan2(move.x, move.y) - heading; d = atan2(sin(d), cos(d)); heading += d * damp(lerp(8, 5.5, run), dt) }
        speed += (want - speed) * damp(want > speed ? 3.6 : 5.5, dt); let f = V3(sin(heading), 0, cos(heading)); var np = pos + f * speed * dt; w.collide(&np, 0.3)
        let gy = w.ground(np.x, np.z), span = max(length(V2(np.x - pos.x, np.z - pos.z)), 1e-4); if (gy < -0.75 && gy < pos.y) || (gy - pos.y) / span > 1.5 && gy - pos.y > 0.35 || length(V2(np.x, np.z + 60)) > 620 { np = pos; speed *= 0.5 }
        let real = dt > 0 ? length(V2(np.x - pos.x, np.z - pos.z)) / dt : 0; pos.x = np.x; pos.z = np.z; slopeY += (gy - slopeY) * damp(14, dt); pos.y = slopeY
        var dh = heading - lastHeading; dh = atan2(sin(dh), cos(dh)); lastHeading = heading; if dt > 0 { turn += (dh / dt - turn) * damp(6, dt); accel += ((speed - lastSpeed) / dt - accel) * damp(6, dt) }; lastSpeed = speed

        // turning on the spot makes the feet step too
        let v = max(min(real, speed + 0.5), min(0.75, abs(turn) * 0.22)); fade += (sstep(0.08, 0.85, v) - fade) * damp(8, dt); run = sstep(2.6, 4.6, v)
        phase += v / Hero.stride(v, run) * dt; phase -= floor(phase)
        // slow layers: gaze, reaction to the weather
        var lk: Float = 0; if let y = lookYaw { lk = .pi - y - heading; lk = atan2(sin(lk), cos(lk)); lk = abs(lk) > 2.2 ? 0 : max(-0.75, min(0.75, lk)) }; gaze += (lk - gaze) * damp(3, dt)
        let wx = env.now; hatHold += (sstep(1.8, 2.3, wx.wind) - hatHold) * damp(2.2, dt); bow += (max(wx.rain * 0.16, wx.snow * 0.14) + sstep(1.6, 2.6, wx.wind) * 0.10 - bow) * damp(1.5, dt)
        let c = cos(heading), s = sin(heading), wl = V3(env.wind.x * c - env.wind.z * s, 0, env.wind.x * s + env.wind.z * c); let gustN = 1 + 0.35 * vnoise(V3(time * 0.8, 3, 5))     // wind in the body frame
        side += (max(-0.16, min(0.16, (wl.x - wl.x / max(length(wl), 0.1) * 3.4 * min(1, length(wl) / 3.4)) * 0.030)) * gustN - side) * damp(3, dt); let head = max(-0.05, min(0.14, -(wl.z) * 0.013 * sstep(1.5, 2.4, wx.wind))) * gustN

        pose(w, v, head)
        func P(_ b: Int, _ v: V3) -> V3 { let r = mats[b] * V4(v, 1); return V3(r.x, r.y, r.z) }
        let caps: [(V3, V3, Float)] = [(P(0, V3(0, 0.95, 0)), P(1, V3(0, 1.15, 0)), 0.178), (P(1, V3(0, 1.15, 0)), P(2, V3(0, 1.36, -0.01)), 0.170), (P(2, V3(-0.15, 1.402, -0.012)), P(2, V3(0.15, 1.402, -0.012)), 0.082)]
            + [(4, 5), (5, 6), (7, 8), (8, 9)].map { (P($0.0, rest[$0.0]), P($0.0, rest[$0.1]), Float(0.168)) } + [(10, 11), (11, 12), (13, 14), (14, 15)].map { (P($0.0, rest[$0.0]), P($0.0, rest[$0.1]), Float(0.102)) }
            + [(P(0, V3(0.185, 1.045, 0.10)), P(0, V3(0.31, 0.64, -0.42)), 0.055), (P(0, V3(0.175, 1.075, 0.12)), P(0, V3(0.28, 0.82, -0.20)), 0.055)]
        if dt > 0 { cape.step(min(dt, 0.05), chest: mats[B.chest], caps: caps, wind: env.wind, time: time, ground: w.ground(pos.x, pos.z)) }
        let pv = prev.isEmpty ? mats : prev; withUnsafeMutableBytes(of: &skin) { r in let m = r.bindMemory(to: M4.self); for i in 0..<Int(MAX_BONES) { m[i] = mats[i]; m[i + Int(MAX_BONES)] = pv[i] } }; prev = mats
    }
    func resetGround() { slopeY = pos.y; lastHeading = heading; turn = 0; prev = []; steps = [] }
    func teleport(_ p: V2, _ h: Float, _ w: World) { pos = V3(p.x, w.ground(p.x, p.y), p.y); heading = h; speed = 0; resetGround() }

    // ---------------------------------------------------------------- gait
    /// Length of one full cycle (two steps)
    static func stride(_ v: Float, _ run: Float) -> Float { lerp(lerp(0.62, 1.50, sat(v / 1.75)), 3.35, run) }
    private struct Foot { var p: V3, pitch: Float, planted: Float }
    /// Foot path in the body frame. During stance it moves back at exactly walking speed, so it never slides
    private func foot(_ ph0: Float, _ s: Float, _ v: Float) -> Foot {
        let ph = ph0 - floor(ph0), duty = lerp(0.61, 0.34, run), sl = Hero.stride(v, run) * duty, z0 = sl * lerp(0.42, 0.40, run), z1 = z0 - sl; var z: Float, y: Float = 0, pitch: Float, pl: Float = 1
        let strike = lerp(-0.34, -0.06, run), off = lerp(0.92, 1.05, run)
        if ph < duty { let t = ph / duty; z = lerp(z0, z1, t); pitch = strike * (1 - sstep(0, 0.16, t)) + off * pow(sstep(0.50, 1.02, t), 1.35) }
        else { let t = (ph - duty) / (1 - duty), m = -sl / duty * (1 - duty) * 0.75, t2 = t * t, t3 = t2 * t; pl = 0
            z = (2 * t3 - 3 * t2 + 1) * z1 + (t3 - 2 * t2 + t) * m + (3 * t2 - 2 * t3) * z0 + (t3 - t2) * m          // leaves and meets the ground at matching speed
            y = lerp(0.045, 0.22, run) * pow(sin(.pi * pow(t, lerp(0.85, 0.75, run))), 1.2); pitch = lerp(off + 0.25 * run * sin(.pi * t), strike, sstep(0.08, 0.88, t)) }
        let w = lerp(0.105, lerp(0.078, 0.045, run), fade); return Foot(p: V3(s * w, y * fade, z * fade + (1 - fade) * (s > 0 ? 0.055 : -0.045)), pitch: pitch * fade, planted: max(pl, 1 - fade))
    }
    /// Two-bone IK. Returns joint and end position. Close to full reach the target is eased in, which avoids knee snapping
    private func ik(_ a: V3, _ target: V3, _ l1: Float, _ l2: Float, pole: V3) -> (V3, V3) {
        var d = target - a; let D = length(d), full = l1 + l2, soft = full * 0.955, L = D > soft ? soft + (full * 0.998 - soft) * (1 - exp(-(D - soft) / (full * 0.998 - soft))) : D; d /= max(D, 1e-5)
        let ca = (l1 * l1 + L * L - l2 * l2) / (2 * l1 * L), sa = sqrt(max(0, 1 - ca * ca)), pn = normalize(pole - d * dot(pole, d)); return (a + d * (l1 * ca) + pn * (l1 * sa), a + d * L)
    }

    // ---------------------------------------------------------------- full body
    private func pose(_ w: World, _ v: Float, _ brace: Float) {
        let tau = 2 * Float.pi, X = V3(1, 0, 0), Z = V3(0, 0, 1), qH = Quat(angle: heading, axis: up), amp = fade, idle = 1 - fade, duty = lerp(0.61, 0.34, run)
        let breath = sin(time * 1.55) * lerp(1, 1.6, run), shift = sin(time * 0.42) * idle             // slow weight shift while standing
        var fL = foot(phase, 1, v), fR = foot(phase + 0.5, -1, v)
        func gnd(_ p: V3, _ dz: Float = 0) -> Float { let q = pos + qH.act(V3(p.x, 0, p.z + dz)); return min(max(w.ground(q.x, q.z) - pos.y, -0.4), 0.4) }
        let gL = gnd(fL.p), gR = gnd(fR.p); fL.p.y += gL; fR.p.y += gR
        for (i, f) in [fL, fR].enumerated() { let pl = f.planted > 0.5 && fade > 0.4; if pl && !lastPlant[i] { let q = pos + qH.act(f.p + V3(0, 0, -0.02)); steps.append(V4(q.x, q.y, q.z, heading)); if steps.count > Int(MAX_STEPS) { steps.removeFirst() } }; lastPlant[i] = pl }

        // pelvis: vaults over the planted leg when walking, drops into it when running
        let mid = (phase - duty * 0.5) * 2 * tau, bobW = 0.021 * cos(mid) - 0.034, bobR = -0.040 * cos(mid) - 0.052, side1 = cos((phase - duty * 0.5) * tau)          // +1 left stance, -1 right stance
        var hip = V3(side1 * lerp(0.026, 0.012, run) * amp + shift * 0.028, 0.98 + lerp(bobW, bobR, run) * amp - idle * 0.012 + min(gL, gR) * 0.8 + max(0, (max(gL, gR) - min(gL, gR)) * 0.10) + breath * 0.0015, -0.01 * idle)
        let lean = 0.015 + 0.035 * amp + 0.17 * run + max(-0.10, min(0.16, accel * 0.030)) + brace, roll = max(-0.20, min(0.20, -turn * lerp(0.030, 0.060, run) * amp)) - side
        let tw = cos(phase * tau) * lerp(0.11, 0.17, run) * amp, list = side1 * lerp(0.050, 0.035, run) * amp + shift * 0.045
        let qP = Quat(angle: -tw, axis: up) * Quat(angle: lean * 0.35 + 0.03 * run, axis: X) * Quat(angle: roll * 0.4 + list, axis: Z)
        let qS = Quat(angle: -tw * 0.2, axis: up) * Quat(angle: lean * 0.75, axis: X) * Quat(angle: roll * 0.8 - list * 0.4, axis: Z)
        let qC = Quat(angle: tw * 1.05 + gaze * 0.18, axis: up) * Quat(angle: lean * 1.05 - 0.02 + breath * 0.009 + 0.012 * cos(mid) * amp, axis: X) * Quat(angle: roll - list * 0.7, axis: Z)
        // the head stays level, leads into turns and follows the camera
        let qN = Quat(angle: gaze * 0.75 + max(-0.35, min(0.35, turn * 0.10)) + sin(time * 0.31) * 0.16 * idle, axis: up) * Quat(angle: 0.05 + lean * 0.30 + bow + sin(time * 0.5) * 0.02 - 0.010 * cos(mid) * amp, axis: X) * Quat(angle: roll * 0.35, axis: Z)
        // never ask a planted leg for more than its length
        let l1 = length(rest[5] - rest[4]), l2 = length(rest[6] - rest[5])
        func ankle(_ f: Foot, _ s: Float) -> (V3, Quat) { let slope = f.planted > 0.5 ? -atan2(gnd(f.p, 0.10) - gnd(f.p, -0.08), 0.18) : 0, q = Quat(angle: f.pitch + slope * 0.8, axis: X) * Quat(angle: s * (0.09 + 0.10 * idle), axis: up), pivot = V3(0, -0.072, f.pitch > 0 ? 0.115 : -0.045); return (f.p + V3(0, 0.085, 0) + (pivot - Quat(angle: f.pitch, axis: X).act(pivot)), q) }
        let aL = ankle(fL, 1), aR = ankle(fR, -1)
        for (f, a, t) in [(fL, aL.0, B.thighL), (fR, aR.0, B.thighR)] where f.planted > 0.5 { let o = qP.act(rest[t] - rest[0]), h = hip + o, dx = a.x - h.x, dz = a.z - h.z, r = (l1 + l2) * 0.992, top = a.y + sqrt(max(0.05, r * r - dx * dx - dz * dz)); if h.y > top { hip.y -= (h.y - top) * 0.85 } }

        var P = [V3](repeating: V3(), count: 16), Q = [Quat](repeating: Quat(ix: 0, iy: 0, iz: 0, r: 1), count: 16)
        P[0] = hip; Q[0] = qP; P[1] = P[0] + qP.act(rest[1] - rest[0]); Q[1] = qS; P[2] = P[1] + qS.act(rest[2] - rest[1]); Q[2] = qC; P[3] = P[2] + qC.act(rest[3] - rest[2]); Q[3] = qN
        for (t, a, s) in [(B.thighL, aL, Float(1)), (B.thighR, aR, -1)] {
            P[t] = P[0] + qP.act(rest[t] - rest[0]); let (k, e) = ik(P[t], a.0, l1, l2, pole: V3(s * (0.10 + 0.10 * idle), 0.1, 1)); P[t+1] = k; P[t+2] = e
            Q[t] = fromTo(normalize(rest[t+1] - rest[t]), normalize(k - P[t])); Q[t+1] = fromTo(normalize(rest[t+2] - rest[t+1]), normalize(e - k)); Q[t+2] = a.1 }
        // arms: pendulum swing against the legs, the forearm lags behind. Then goals: left hand on the sword, right hand on the hat in a storm
        for (u, s) in [(B.uarmL, Float(1)), (B.uarmR, Float(-1))] {
            let ph = phase * tau + (s > 0 ? .pi : 0), sw = cos(ph), lag = cos(ph - 0.55), swing = sw * lerp(0.40, 0.80, run) * amp + lerp(0.04, -0.12, run) + breath * 0.008 * idle, el = lerp(0.16 + 0.10 * amp, 1.50, run) + lerp(0.20, 0.28, run) * lag * amp
            let qu = qC * Quat(angle: -swing, axis: X) * Quat(angle: s * (-0.06 + 0.10 * run), axis: Z), qf = qu * Quat(angle: -max(0.08, el), axis: X) * Quat(angle: -s * (0.10 + 0.40 * run), axis: Z)
            P[u] = P[2] + qC.act(rest[u] - rest[2]); P[u].y += 0.004 * breath * idle; P[u+1] = P[u] + qu.act(rest[u+1] - rest[u]); P[u+2] = P[u+1] + qf.act(rest[u+2] - rest[u+1]); Q[u] = qu; Q[u+1] = qf; Q[u+2] = qf * Quat(angle: -0.06 * lag * amp, axis: X)
            func reach(_ target: V3, _ hand: Quat, _ pole: V3, _ k: Float) { if k < 0.001 { return }; let a = length(rest[u+1] - rest[u]), b = length(rest[u+2] - rest[u+1]), goal = lerp(P[u+2], target, k), (j, e) = ik(P[u], goal, a, b, pole: lerp(P[u+1] - P[u], pole, k)); P[u+1] = j; P[u+2] = e; Q[u] = fromTo(normalize(rest[u+1] - rest[u]), normalize(j - P[u])); Q[u+1] = fromTo(normalize(rest[u+2] - rest[u+1]), normalize(e - j)); Q[u+2] = simd_slerp(Q[u+2], hand, k) }
            let down = normalize(rest[u+2] - rest[u+1])
            if s > 0 { let k = sstep(0.75, 0.15, run) * 0.96, t = P[0] + qP.act(V3(0.205, 1.135, 0.085) - rest[0]); reach(t, qP * fromTo(down, normalize(V3(-0.22, -0.62, 0.62))) , qC.act(V3(0.30, -0.75, -0.60)), k) }
            else { let t = P[3] + qN.act(V3(-0.205, 1.605, 0.185) - rest[3]); reach(t, qN * fromTo(down, normalize(V3(0.10, 0.80, 0.40))), qC.act(V3(-0.75, -0.75, 0.35)), hatHold * (1 - 0.75 * run)) }
        }
        for b in 0..<16 { mats[b] = M4.rigid(qH, pos) * M4.rigid(Q[b], P[b]) * M4.translate(-rest[b]) }
    }
}
