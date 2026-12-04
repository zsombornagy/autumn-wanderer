import Foundation
import simd

/// What the sky is doing. Every value is blended, so any preset can fade into any other
struct Weather {
    var name: String
    var overcast: Float, rain: Float, snow: Float, wind: Float, fog: Float, storm: Float
    static let presets = [
        Weather(name: "Clear", overcast: 0, rain: 0, snow: 0, wind: 1, fog: 1, storm: 0),
        Weather(name: "Windy", overcast: 0.28, rain: 0, snow: 0, wind: 2.3, fog: 0.8, storm: 0),
        Weather(name: "Rain", overcast: 0.90, rain: 0.65, snow: 0, wind: 1.2, fog: 1.6, storm: 0),
        Weather(name: "Thunderstorm", overcast: 1, rain: 1, snow: 0, wind: 2.5, fog: 1.8, storm: 1),
        Weather(name: "Snow", overcast: 0.82, rain: 0, snow: 0.55, wind: 0.7, fog: 1.3, storm: 0),
        Weather(name: "Blizzard", overcast: 1, rain: 0, snow: 1, wind: 2.7, fog: 2.2, storm: 0),
    ]
    static func index(_ s: String) -> Int? { presets.firstIndex { $0.name.lowercased().hasPrefix(s.lowercased()) } }
}

/// One lightning strike: a fractal channel that is revealed downwards, flashes twice and fades
struct Strike {
    var pos: V3, age: Float = 0
    var segments: [(V4, V4)] = []       // xyz + width, xyz + brightness
    static let life: Float = 0.75

    init(at p: V3, seed: Int) {
        pos = p; var rng = RNG(seed)
        func channel(_ a: V3, _ b: V3, _ rough: Float, _ levels: Int) -> [V3] {
            var pts = [a, b], amp = length(b - a) * rough
            for _ in 0..<levels {
                var n: [V3] = []
                for i in 0..<(pts.count - 1) { n.append(pts[i]); n.append((pts[i] + pts[i + 1]) * 0.5 + rng.dir() * V3(1, 0.35, 1) * amp * rng.r(0.35, 1)) }
                n.append(pts.last!); pts = n; amp *= 0.60
            }
            return pts
        }
        func add(_ pts: [V3], _ w0: Float, _ w1: Float, _ br: Float) {
            for i in 0..<(pts.count - 1) { let t = Float(i) / Float(pts.count - 1); segments.append((V4(pts[i], lerp(w0, w1, t)), V4(pts[i + 1], br))) }
        }
        let top = p + V3(rng.r(-160, 160), 820, rng.r(-160, 160)), main = channel(top, p, 0.17, 8); add(main, 0.34, 0.28, 1)
        for _ in 0..<9 {
            let k = Int(rng.r(0.12, 0.80) * Float(main.count)), s = main[k], len = rng.r(60, 260) * (1 - Float(k) / Float(main.count) * 0.6), a = rng.r(0, 6.28)
            let e = s + V3(cos(a) * len * 0.8, -len * rng.r(0.5, 1.0), sin(a) * len * 0.8), br = channel(s, e, 0.17, 5); add(br, 0.20, 0.07, 0.40)
            if rng.f() < 0.6 { let m = br[br.count / 2], b = rng.r(0, 6.28); add(channel(m, m + V3(cos(b) * 0.4, -0.5, sin(b) * 0.4) * len * 0.6, 0.18, 4), 0.11, 0.05, 0.22) }
        }
    }
    /// Stepped leader, return stroke, one weaker re-strike. Two pulses only: rapid strobing is unpleasant and unsafe
    var intensity: Float {
        let a = age; if a < 0.05 { return 0.06 }
        return exp(-(a - 0.05) * 13) + (a > 0.20 ? 0.6 * exp(-(a - 0.20) * 8) : 0)
    }
    var reveal: Float { sat(age / 0.05) }
}

/// Time of day, weather and lightning. Produces the key light that the renderer shadows and shades with
final class Environment {
    // ---- clock
    static let times: [(String, Float)] = [("Golden hour", 16.39), ("Dusk", 17.72), ("Night", 4.6), ("Dawn", 6.75), ("Midday", 12.0)]
    private(set) var hour: Float = 16.39; private var goal: Float?; private var rate: Float = 0
    var clock: String { let m = Int(hour * 60 + 0.5) % 1440; return String(format: "%02d:%02d", m / 60, m % 60) }

    /// Sun direction for a clock time: latitude 38 degrees, early October. The horizon is turned so that the evening sun hangs over the lake
    static func sun(_ hour: Float) -> V3 {
        func enu(_ h: Float) -> V3 { let H = (h - 12) * .pi / 12, p: Float = 38 * .pi / 180, d: Float = -5 * .pi / 180; return V3(-cos(d) * sin(H), sin(p) * sin(d) + cos(p) * cos(d) * cos(H), cos(p) * sin(d) - sin(p) * cos(d) * cos(H)) }
        let r = enu(16.39), a0 = atan2(-r.z, r.x), a1 = atan2(Float(-0.866), Float(0.5)), t = a1 - a0, s = enu(hour)      // east, up, north → x, y, -z
        return V3(s.x * cos(t) + s.z * sin(t), s.y, s.x * sin(t) - s.z * cos(t))
    }
    func set(hour h: Float) { hour = h - 24 * floor(h / 24); goal = nil }
    func shift(_ hours: Float) { set(hour: hour + hours) }
    /// Time lapse to the given hour, always forwards
    func go(to h: Float) { var d = h - hour; if d <= 0.01 { d += 24 }; goal = hour + d; rate = d / 5 }
    
    @discardableResult func nextTime() -> String { let cur = goal.map { $0 - 24 * floor($0 / 24) } ?? hour; let order = Environment.times.sorted { $0.1 < $1.1 }; let n = order.first { $0.1 > cur + 0.05 } ?? order[0]; go(to: n.1); return n.0 }
    func toggleNight() -> String { let n = night > 0.5; go(to: n ? 16.39 : 4.6); return n ? "Golden hour" : "Night" }

    // ---- weather
    private(set) var index = 0; private(set) var now = Weather.presets[0]
    private(set) var snowCover: Float = 0, wet: Float = 0
    var rainOff = V3(), snowOff = V3(), leafOff = V2(), prevLeafOff = V2(), gust: Float = 1
    let windDir: Float = 0.35
    func next() -> String { index = (index + 1) % Weather.presets.count; return Weather.presets[index].name }
    func set(weather i: Int, instantly: Bool) { index = i; if instantly { now = Weather.presets[i]; snowCover = now.snow > 0 ? 1 : 0; wet = now.rain > 0 ? 1 : 0 } }
    func set(snowCover s: Float) { snowCover = s }

    // ---- lightning
    /// The tour times its own strikes
    var holdStorm = false; private(set) var strike: Strike?; private var timer: Float = 3, rng = RNG(77)
    func lightning(at p: V3) { strike = Strike(at: p, seed: Int(rng.next() & 0xffffff)) }
    var flash: Float { strike?.intensity ?? 0 }

    // ---- derived lighting
    private(set) var sunDir = V3(0, 1, 0), keyDir = V3(0, 1, 0), keyColor = V3(), moon = V3(), night: Float = 0, flashColor = V3(); private(set) var flashIsKey = false
    init() { if let h = arg("--time") { if let t = Environment.times.first(where: { $0.0.lowercased().hasPrefix(h.lowercased()) }) { hour = t.1 } else { hour = Float(h)! } }
        if let s = arg("--sun") { let e = Float(s)! * .pi / 180, c = (sin(e) + 0.0537) / 0.785; hour = 12 + acos(max(-1, min(1, c))) * 12 / .pi }
        if let w = arg("--weather") { guard let i = Weather.index(w) else { fail("unknown weather \(w): \(Weather.presets.map { $0.name }.joined(separator: ", "))") }; set(weather: i, instantly: true) }
        derive(V3()) }

    func update(_ dt: Float, camera: Camera, ground: (Float, Float) -> Float) {
        if let g = goal { hour += rate * dt; if hour >= g { hour = g - 24 * floor(g / 24); goal = nil } }; if goal == nil { hour -= 24 * floor(hour / 24) }
        let w = Weather.presets[index], k = damp(0.55, dt); func b(_ a: inout Float, _ t: Float) { a += (t - a) * k }
        b(&now.overcast, w.overcast); b(&now.rain, w.rain); b(&now.snow, w.snow); b(&now.wind, w.wind); b(&now.fog, w.fog); b(&now.storm, w.storm); now.name = w.name
        snowCover = now.snow > 0.05 ? min(1, snowCover + now.snow * dt / 14) : max(0, snowCover - dt / (now.rain > 0.2 ? 9 : 18))
        wet = now.rain > 0.05 ? min(1, wet + now.rain * dt / 7) : max(0, wet - dt / 30)
        clockT += dt; gust = 1 + 0.30 * vnoise(V3(clockT * 0.35, 1, 2)) * min(1.6, now.wind)
        let d = V3(cos(windDir), 0, sin(windDir)), v = 3.4 * now.wind * gust; prevLeafOff = leafOff; leafOff += V2(d.x, d.z) * now.wind * dt
        func wrap(_ p: V3) -> V3 { V3(p.x - 240 * floor(p.x / 240), p.y - 240 * floor(p.y / 240), p.z - 240 * floor(p.z / 240)) }
        rainOff = wrap(rainOff + (d * v * 0.85 + V3(0, -9.5, 0)) * dt); snowOff = wrap(snowOff + (d * v * 0.95 + V3(0, -1.25 - 0.4 * now.wind, 0)) * dt)
        // lightning strikes in front of the camera, so that they are seen
        if strike != nil { strike!.age += dt; if strike!.age > Strike.life { strike = nil } }
        if now.storm > 0.6 && !holdStorm { timer -= dt; if timer <= 0 { timer = rng.r(3.5, 10); let a = atan2(camera.fwd.x, -camera.fwd.z) + rng.r(-0.62, 0.62), r = rng.r(260, 900), p = V2(camera.pos.x + sin(a) * r, camera.pos.z - cos(a) * r); lightning(at: V3(p.x, max(ground(p.x, p.y), 0), p.y)) } }
        derive(camera.pos)
    }
    private var clockT: Float = 0
    var wind: V3 { V3(cos(windDir), 0, sin(windDir)) * 3.4 * now.wind * gust }

    private func derive(_ cam: V3) {
        sunDir = Environment.sun(hour); night = sstep(0.02, -0.16, sunDir.y)
        // a full moon stands opposite the sun. It is far brighter than the real one so that night stays readable
        moon = V3(0.55, 0.74, 1.0) * 0.60 * sstep(0.02, -0.14, sunDir.y)
        let useSun = sunDir.y > -0.026; var k = useSun ? sunDir : -sunDir; let minY: Float = 0.035; if k.y < minY { let h = normalize(V2(k.x, k.z)) * sqrt(1 - minY * minY); k = V3(h.x, minY, h.y) }; keyDir = k
        keyColor = (useSun ? Environment.transmittance(sunDir) * 20 * sstep(-0.02, 0.03, sunDir.y) : Environment.transmittance(-sunDir) * moon) 
        let ov = sstep(0.15, 0.9, now.overcast); keyColor = lerp(keyColor, V3(0.80, 0.93, 1.0) * dot(keyColor, V3(0.2, 0.7, 0.1)), ov) * (1 - 0.965 * ov)
        flashColor = V3(); flashIsKey = false
        if let s = strike { let d = s.pos + V3(0, 260, 0) - cam, near = 1 / (1 + pow(length(V2(d.x, d.z)) / 650, 2)); flashColor = V3(0.72, 0.82, 1.0) * s.intensity * 7.5 * near * lerp(1, 0.35, night); if flashColor.y > keyColor.y * 1.2 { flashIsKey = true; keyDir = normalize(d); keyColor = flashColor } }
    }
    /// The same optical depth integral the sky lookup tables use
    private static func transmittance(_ d: V3) -> V3 {
        let R0: Float = 6360, R1: Float = 6460, p = V3(0, R0 + 0.06, 0), b = dot(p, d), c = dot(p, p) - R1 * R1, t = -b + sqrt(max(b * b - c, 0)); var od = V3(); let n = 64
        for i in 0..<n { let q = p + d * (Float(i) + 0.5) * t / Float(n), h = max(0, length(q) - R0); od += (V3(5.802, 13.558, 33.1) * 1e-3 * exp(-h / 8) + V3(repeating: (3.996e-3 + 4.4e-4) * 1.6 * exp(-h / 1.2)) + V3(0.650, 1.881, 0.085) * 1e-3 * max(0, 1 - abs(h - 25) / 15)) * t / Float(n) }
        return V3(exp(-od.x), exp(-od.y), exp(-od.z))
    }
}
