import Foundation
import simd

typealias V2 = SIMD2<Float>
typealias V3 = SIMD3<Float>
typealias V4 = SIMD4<Float>
typealias M4 = simd_float4x4
typealias Quat = simd_quatf

let up = V3(0, 1, 0)

@inline(__always) func lerp(_ a: Float, _ b: Float, _ t: Float) -> Float { a + (b - a) * t }
@inline(__always) func lerp(_ a: V3, _ b: V3, _ t: Float) -> V3 { a + (b - a) * t }
@inline(__always) func sat(_ x: Float) -> Float { min(max(x, 0), 1) }
@inline(__always) func sstep(_ a: Float, _ b: Float, _ x: Float) -> Float { let t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t) }
@inline(__always) func damp(_ rate: Float, _ dt: Float) -> Float { 1 - exp(-rate * dt) }

struct RNG {
    var s: UInt64
    init(_ seed: Int) { s = UInt64(bitPattern: Int64(seed)) &* 0x9E3779B97F4A7C15 &+ 0x1234567 }
    mutating func next() -> UInt64 { s = s &+ 0x9E3779B97F4A7C15; var z = s; z = (z ^ (z >> 30)) &* 0xBF58476D1CE4E5B9; z = (z ^ (z >> 27)) &* 0x94D049BB133111EB; return z ^ (z >> 31) }
    mutating func f() -> Float { Float(next() >> 40) / Float(1 << 24) }
    mutating func r(_ a: Float, _ b: Float) -> Float { a + (b - a) * f() }
    mutating func dir() -> V3 { let z = r(-1, 1), a = r(0, 2 * .pi), s = sqrt(max(0, 1 - z * z)); return V3(cos(a) * s, z, sin(a) * s) }
}

func hash3(_ x: Int32, _ y: Int32, _ z: Int32) -> Float {
    var h = UInt32(bitPattern: x) &* 73856093 ^ UInt32(bitPattern: y) &* 19349663 ^ UInt32(bitPattern: z) &* 83492791
    h ^= h >> 16; h = h &* 0x7feb352d; h ^= h >> 15; h = h &* 0x846ca68b; h ^= h >> 16
    return Float(h >> 8) / Float(1 << 24)
}
func vnoise(_ p: V3) -> Float {
    let i = floor(p), f = p - i, u = f * f * (3 - 2 * f), x = Int32(i.x), y = Int32(i.y), z = Int32(i.z)
    func h(_ a: Int32, _ b: Int32, _ c: Int32) -> Float { hash3(x &+ a, y &+ b, z &+ c) }
    let a = lerp(lerp(h(0,0,0), h(1,0,0), u.x), lerp(h(0,1,0), h(1,1,0), u.x), u.y)
    let b = lerp(lerp(h(0,0,1), h(1,0,1), u.x), lerp(h(0,1,1), h(1,1,1), u.x), u.y)
    return lerp(a, b, u.z) * 2 - 1
}
func fbm(_ p: V3, _ o: Int) -> Float { var s: Float = 0, a: Float = 0.5, q = p; for _ in 0..<o { s += a * vnoise(q); q = q * 2.03 + 7.7; a *= 0.5 }; return s }

extension M4 {
    static func translate(_ t: V3) -> M4 { var m = matrix_identity_float4x4; m.columns.3 = V4(t, 1); return m }
    static func rigid(_ q: Quat, _ t: V3) -> M4 { var m = M4(q); m.columns.3 = V4(t, 1); return m }
    /// Reverse-Z projection with an infinite far plane
    static func perspective(fovy: Float, aspect: Float, near: Float) -> M4 {
        let f = 1 / tan(fovy / 2)
        return M4(columns: (V4(f / aspect, 0, 0, 0), V4(0, f, 0, 0), V4(0, 0, 0, -1), V4(0, 0, near, 0)))
    }
    static func view(eye: V3, fwd: V3, up u: V3 = up) -> M4 {
        let z = -normalize(fwd), x = normalize(cross(u, z)), y = cross(z, x)
        return M4(columns: (V4(x.x, y.x, z.x, 0), V4(x.y, y.y, z.y, 0), V4(x.z, y.z, z.z, 0), V4(-dot(x, eye), -dot(y, eye), -dot(z, eye), 1)))
    }
    /// Orthographic, reverse-Z: z = near → 1, z = far → 0
    static func ortho(_ hw: Float, _ hh: Float, _ n: Float, _ f: Float) -> M4 {
        M4(columns: (V4(1 / hw, 0, 0, 0), V4(0, 1 / hh, 0, 0), V4(0, 0, 1 / (f - n), 0), V4(0, 0, f / (f - n), 1)))
    }
}
func fromTo(_ a: V3, _ b: V3) -> Quat {
    let d = dot(a, b); if d < -0.9999 { return Quat(angle: .pi, axis: V3(1, 0, 0)) }
    let c = cross(a, b); return Quat(ix: c.x, iy: c.y, iz: c.z, r: 1 + d).normalized
}
func rgba(_ c: V3, _ a: Float = 1) -> UInt32 {
    let v = simd_clamp(V4(c, a), V4(repeating: 0), V4(repeating: 1)) * 255 + 0.5
    return UInt32(v.x) | UInt32(v.y) << 8 | UInt32(v.z) << 16 | UInt32(v.w) << 24
}
