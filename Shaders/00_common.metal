// ---------------------------------------------------------------- constants & helpers
constant float PI = 3.14159265359f;
constexpr sampler sLinRep(filter::linear, mip_filter::linear, address::repeat, max_anisotropy(8));
constexpr sampler sLin(filter::linear, mip_filter::linear, address::clamp_to_edge);
constexpr sampler sLinRepU(filter::linear, s_address::repeat, t_address::clamp_to_edge);
constexpr sampler sNear(filter::nearest, address::clamp_to_edge);
constexpr sampler sShadow(filter::linear, address::clamp_to_edge, compare_func::greater_equal);

inline float sq(float x) { return x * x; }
inline float3 sq(float3 x) { return x * x; }
inline float remap01(float x, float a, float b) { return saturate((x - a) / (b - a)); }
inline float luma(float3 c) { return dot(c, float3(0.2126f, 0.7152f, 0.0722f)); }

inline uint hashU(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
inline float hash11(float p) { p = fract(p * .1031f); p *= p + 33.33f; p *= p + p; return fract(p); }
inline float hash12(float2 p) { float3 p3 = fract(float3(p.xyx) * .1031f); p3 += dot(p3, p3.yzx + 33.33f); return fract((p3.x + p3.y) * p3.z); }
inline float2 hash22(float2 p) { float3 p3 = fract(float3(p.xyx) * float3(.1031f, .1030f, .0973f)); p3 += dot(p3, p3.yzx + 33.33f); return fract((p3.xx + p3.yz) * p3.zy); }
inline float3 hash32(float2 p) { float3 p3 = fract(float3(p.xyx) * float3(.1031f, .1030f, .0973f)); p3 += dot(p3, p3.yxz + 33.33f); return fract((p3.xxy + p3.yzz) * p3.zyx); }
inline float3 hash33(float3 p3) { p3 = fract(p3 * float3(.1031f, .1030f, .0973f)); p3 += dot(p3, p3.yxz + 33.33f); return fract((p3.xxy + p3.yxx) * p3.zyx); }
// integer-lattice hash: stable for exact cell coordinates
inline float4 hashCell(int2 c, uint seed) {
    uint h = hashU(uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ seed * 83492791u);
    uint h2 = hashU(h + 0x9e3779b9u);
    return float4(h & 0xffff, h >> 16, h2 & 0xffff, h2 >> 16) / 65535.0f;
}
inline float ign(float2 px, float frame) {   // interleaved gradient noise, animated
    px += 5.588238f * fmod(frame, 64.0f);
    return fract(52.9829189f * fract(dot(px, float2(0.06711056f, 0.00583715f))));
}

// tileable value / gradient noise, p in lattice units, period per
inline float2 wrapc(float2 c, float2 per) { return c - per * floor(c / per); }
inline float gnoise(float2 p, float2 per, float seed) {
    float2 i = floor(p), f = fract(p);
    float2 u = f * f * f * (f * (f * 6 - 15) + 10);
    #define GRAD(o) ({ float2 c = wrapc(i + o, per) + seed * 17.13f; float a = hash12(c) * 6.2831853f; dot(float2(cos(a), sin(a)), f - o); })
    float a = GRAD(float2(0,0)), b = GRAD(float2(1,0)), c = GRAD(float2(0,1)), d = GRAD(float2(1,1));
    #undef GRAD
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4f;
}
inline float tfbm(float2 p, float2 per, int oct, float seed) {
    float s = 0, a = 0.5f;
    for (int i = 0; i < oct; i++) { s += a * gnoise(p, per, seed + i); p *= 2; per *= 2; a *= 0.5f; }
    return s;
}
inline float tridge(float2 p, float2 per, int oct, float seed) {
    float s = 0, a = 0.5f, w = 1;
    for (int i = 0; i < oct; i++) { float n = 1 - abs(gnoise(p, per, seed + i)) * 1.6f; n = max(n, 0.0f); n *= n; s += a * n * w; w = saturate(n * 1.5f); p *= 2; per *= 2; a *= 0.5f; }
    return s;
}
// x: F1, y: F2, z: cell id hash
inline float3 worley(float2 p, float2 per, float seed, float jit = 1.0f) {
    float2 i = floor(p), f = fract(p);
    float3 r = float3(9, 9, 0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        float2 o = float2(x, y);
        float2 c = wrapc(i + o, per) + seed * 31.7f;
        float2 h = 0.5f + (hash22(c) - 0.5f) * jit;
        float d = length(o + h - f);
        if (d < r.x) { r.y = r.x; r.x = d; r.z = hash12(c + 7.7f); } else if (d < r.y) r.y = d;
    }
    return r;
}

// octahedral normals
inline float2 octEnc(float3 n) {
    n /= abs(n.x) + abs(n.y) + abs(n.z);
    float2 e = n.xz;
    if (n.y < 0) e = (1 - abs(n.zx)) * select(float2(-1), float2(1), n.xz >= 0);
    return e;
}
inline float3 octDec(float2 e) {
    float3 n = float3(e.x, 1 - abs(e.x) - abs(e.y), e.y);
    if (n.y < 0) n.xz = (1 - abs(e.yx)) * select(float2(-1), float2(1), e.xy >= 0);
    return normalize(n);
}
inline float3 qrot(float4 q, float3 v) { return v + 2 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

// ---------------------------------------------------------------- g-buffer
struct GBuf {
    float4 albedo [[color(0)]];   // sqrt encoded albedo, a = ambient occlusion
    float2 normal [[color(1)]];
    float4 mat    [[color(2)]];   // r roughness, g translucency, b metalness/emissive selector, a spec scale
    float2 motion [[color(3)]];   // uv(current) - uv(previous), no jitter
};
inline float2 motionVec(float4 cur, float4 prev) {
    float2 a = cur.xy / cur.w, b = prev.xy / prev.w;
    return (a - b) * float2(0.5f, -0.5f);
}
inline float linDepth(float d, constant Frame& u) { return u.params.y / max(d, 1e-7f); }
inline float3 worldFromDepth(float2 uv, float d, constant Frame& u) {
    float4 p = u.invViewProj * float4(uv.x * 2 - 1, 1 - uv.y * 2, d, 1);
    return p.xyz / p.w;
}
inline float3 rayDir(float2 uv, constant Frame& u) {
    float2 n = float2(uv.x * 2 - 1, 1 - uv.y * 2) - u.jitter.xy;
    return normalize(u.camFwd.xyz + u.camRight.xyz * n.x + u.camUp.xyz * n.y);
}

// ---------------------------------------------------------------- terrain sampling
inline float2 worldToUV(float2 xz) { return xz / WORLD_SIZE + 0.5f; }
inline float heightBilinear(texture2d<float> h, float2 xz) { return h.sample(sLin, worldToUV(xz), level(0)).x; }
// smooth cubic B-spline lookup (4 bilinear taps)
inline float heightAt(texture2d<float> h, float2 xz) {
    float2 res = float(HEIGHT_RES);
    float2 st = worldToUV(xz) * res - 0.5f;
    float2 i = floor(st), f = st - i;
    float2 w0 = (1 - f) * (1 - f) * (1 - f) / 6, w1 = (4 - 6 * f * f + 3 * f * f * f) / 6;
    float2 w3 = f * f * f / 6, w2 = 1 - w0 - w1 - w3;
    float2 g0 = w0 + w1, g1 = w2 + w3;
    float2 p0 = (i - 0.5f + w1 / g0) / res, p1 = (i + 1.5f + w3 / g1) / res;
    p0 += 0.0f; 
    float a = h.sample(sLin, float2(p0.x, p0.y), level(0)).x, b = h.sample(sLin, float2(p1.x, p0.y), level(0)).x;
    float c = h.sample(sLin, float2(p0.x, p1.y), level(0)).x, d = h.sample(sLin, float2(p1.x, p1.y), level(0)).x;
    return g0.y * (g0.x * a + g1.x * b) + g1.y * (g0.x * c + g1.x * d);
}
inline float3 terrainNormal(texture2d<float> h, float2 xz, float e) {
    float l = heightAt(h, xz - float2(e, 0)), r = heightAt(h, xz + float2(e, 0));
    float d = heightAt(h, xz - float2(0, e)), t = heightAt(h, xz + float2(0, e));
    return normalize(float3(l - r, 2 * e, d - t));
}

// ---------------------------------------------------------------- wind
// returns horizontal displacement direction * strength for a plant at xz
inline float2 windField(float2 xz, float t, constant Frame& u, texture2d<float> noise) {
    float2 d = u.wind.xy;
    float2 perp = float2(-d.y, d.x);
    float2 q = float2(dot(xz, d), dot(xz, perp));
    float gust = noise.sample(sLinRep, float2(q.x - t * 7.5f, q.y * 0.55f) / 95.0f, level(0)).x;
    float small = noise.sample(sLinRep, float2(q.x - t * 4.0f, q.y) / 21.0f, level(0)).w;
    gust = smoothstep(0.32f, 0.78f, gust);
    float s = (0.22f + 0.95f * gust + 0.35f * (small - 0.5f)) * u.wind.z;
    float side = (small - 0.5f) * 0.7f * u.wind.z;
    return d * s + perp * side;
}
