// Shared by every program: sizes, the per-frame uniform block, and small helpers.
// A program gets only the parts of the shader files its entry point uses (src/render/shaders.ts)

#ifndef TERRAIN_GRID
#define TERRAIN_GRID 32      // quads per side of a terrain tile (src/render/terrain.ts)
#endif
#define WORLD_SIZE 4096.0
#define HEIGHT_RES 2048
#define WATER_LEVEL 0.0
#define MAX_LIGHTS 32
#define MAX_BONES 24
#define MAX_ROOMS 8
// the fog volume: its size depends on the device (src/quality.ts), the program that uses it defines it
#ifndef FROXEL_W
#define FROXEL_W 160
#define FROXEL_H 96
#define FROXEL_D 64
#endif
#ifndef FOG_GROUP
#define FOG_GROUP 4      // slices written per draw: 4 or 8
#endif
#define FROXEL_FAR 420.0

// material layers of the procedural texture arrays, and flags stored above the layer index (src/world/mesh.ts)
#define MAT_SOIL 0u
#define MAT_PATH 1u
#define MAT_ROCK 2u
#define MAT_SNOW 3u
#define MAT_PEBBLE 4u
#define MAT_BARK 5u
#define MAT_WOOD 6u
#define MAT_TILE 7u
#define MAT_CLOTH 8u
#define MAT_MASONRY 9u
#define MAT_MOSS 10u
#define MAT_STRAW 11u
#define MAT_PLASTER 12u
#define MAT_TIMBER 13u
#define MAT_THATCH 14u
#define MAT_COUNT 15
#define MATF_TRIPLANAR 0x100u
#define MATF_MOSSY 0x200u
#define MATF_EMISSIVE 0x400u
// skin is told apart in the lighting by its specular scale, which only skin uses
#define SKIN_SPEC 0.45
bool isSkin(float specScale) { return abs(specScale - SKIN_SPEC) < 0.02; }
#define CLOTH_SPEC 0.40
bool isCloth(float specScale) { return abs(specScale - CLOTH_SPEC) < 0.02; }
// A shaved head has no topknot: where the head mesh has the root of one (style 1 is shaved), it is drawn back onto the skull. k: how much
float shavedKnot(vec3 p, float style) { return style > .5 && style < 1.5 ? (1.0 - smoothstep(-.11, -.06, p.z)) * smoothstep(1.62, 1.66, p.y) : 0.0; }
vec3 shaveKnot(vec3 p, float style, inout vec3 n) {
    float k = shavedKnot(p, style); if (k <= 0.0) return p;
    vec3 c = vec3(0, 1.672, -.02), r = vec3(.074, .096, .099), e = (p - c) / r; float l = length(e);
    if (l > 1.0) { p = mix(p, c + e / l * r, k); n = normalize(mix(n, normalize(e / r), k)); } return p;
}
#define MATF_METAL 0x800u
#define MATF_SKIN 0x1000u
#define MATF_LATTICE 0x2000u
#define MATF_FLUTTER 0x4000u
#define MATF_PAINTED 0x8000u
#define MATF_TRODDEN 0x10000u
#define MATF_DAYLIT 0x20000u   // paper of a window seen from inside: daylight comes through it
#define MATF_CHARRED 0x40000u

// everything that changes once per frame (src/render/frame.ts)
layout(std140) uniform FrameBlock {
    mat4 viewProj;          // jittered
    mat4 viewProjNJ;        // without jitter
    mat4 prevViewProjNJ;
    mat4 invViewProj;       // inverse of jittered
    mat4 view;
    mat4 cascadeVP[4];
    vec4 cascadeSplit;      // far distance of every cascade
    vec4 cascadeTexel;      // world size of one shadow texel
    vec4 camPos;            // w = time
    vec4 prevCamPos;        // w = previous time
    vec4 camRight;          // xyz scaled by tan(fovx/2)
    vec4 camUp;             // xyz scaled by tan(fovy/2)
    vec4 camFwd;
    vec4 sunDir;            // xyz towards the sun
    vec4 sunColor;          // radiance at ground level
    vec4 jitter;            // xy: ndc jitter
    vec4 renderSize;        // w h 1/w 1/h
    vec4 outSize;
    vec4 wind;              // xy dir, z strength
    vec4 player;            // xyz, w radius
    vec4 prevPlayer;
    vec4 params;            // x frame index, y near, z exposure compensation, w dt
    vec4 post;              // x focus distance, y dof strength, z fog density, w frames since a cut
    vec4 lightPos[MAX_LIGHTS];   // w radius
    vec4 lightCol[MAX_LIGHTS];
    uvec4 counts;           // x lights, y unused, z lightning is the key light, w rooms
    vec4 skySun;            // the real sun direction (sunDir is the key light: sun, moon or lightning). w night 0..1
    vec4 moon;              // moon radiance above the atmosphere, w emissive scale
    vec4 weather;           // x rain, w wetness (y, z unused)
    vec4 weather2;          // x overcast, z wind speed
    vec4 rainOff;           // integrated drop movement, so changing the wind never makes particles jump
    vec4 leafOff;           // xy now, zw previous frame
    vec4 look;              // how strong the look is (src/render/look.ts): x darks, y colour, z green, w blue
    vec4 flash;             // lightning: direction to the bolt, w brightness
    vec4 flashCol;
    vec4 roomA[MAX_ROOMS];  // the nearest rooms of buildings: centre, w yaw
    vec4 roomB[MAX_ROOMS];  // half size, w 1 or 2 with paper windows (the front, +z in the room's frame, is open)
} u;
// the wanderer's bones, this frame and the last
layout(std140) uniform SkinBlock { mat4 bones[MAX_BONES]; mat4 prevBones[MAX_BONES]; } sk;

// vertex data, as in src/world/mesh.ts: position, normal, uv, colour (rgba8), material; skinned meshes add four bone indices and weights (8 bits each)
struct MeshVertex { vec3 p; vec3 n; vec2 uv; uint color; uint mat; };
struct Instance { vec4 posScale; vec4 quat; vec4 tint; };      // tint.w: phase / lod fade

// a mesh vertex is 40 bytes: position and normal x | normal yz and uv | color (rgba8) | material (layer, flags, part number)
layout(location = 0) in vec4 vertexA;
layout(location = 1) in vec4 vertexB;
layout(location = 2) in uint vertexColor;
layout(location = 3) in uint vertexMat;
MeshVertex meshVertex() { return MeshVertex(vertexA.xyz, vec3(vertexA.w, vertexB.xy), vertexB.zw, vertexColor, vertexMat); }
// skinned meshes add four bone numbers and four bone weights, a byte each
layout(location = 4) in uint skinBones;
layout(location = 5) in uint skinWeights;
// drawn instanced: an Instance per copy
layout(location = 4) in vec4 instancePosScale;
layout(location = 5) in vec4 instanceQuat;
layout(location = 6) in vec4 instanceTint;
Instance instance() { return Instance(instancePosScale, instanceQuat, instanceTint); }

// ---------------------------------------------------------------- between the stages
// a struct passed from the vertex to the fragment shader is declared once, as varyings that are outputs in one stage and inputs in the other
#ifdef VERTEX_SHADER
#define VARYING out
// clip space with y down in render targets (stored top row first) and depth from 0 to 1 (EXT_clip_control; converted where it is missing)
void place(vec4 p) {
    gl_Position = vec4(p.x, -p.y, p.z, p.w);
#ifdef NO_CLIP_CONTROL
    gl_Position.z = 2.0 * gl_Position.z - gl_Position.w;
#endif
}
#else
#define VARYING in
#endif

// ---------------------------------------------------------------- what GLSL lacks
float saturate(float x) { return clamp(x, 0.0, 1.0); }
vec2 saturate(vec2 x) { return clamp(x, 0.0, 1.0); }
vec3 saturate(vec3 x) { return clamp(x, 0.0, 1.0); }
vec4 saturate(vec4 x) { return clamp(x, 0.0, 1.0); }
// the remainder with the sign of a, as in C
float fmod(float a, float b) { return a - b * trunc(a / b); }
vec2 fmod(vec2 a, vec2 b) { return a - b * trunc(a / b); }
vec3 fmod(vec3 a, vec3 b) { return a - b * trunc(a / b); }
float length_squared(vec2 v) { return dot(v, v); }
float length_squared(vec3 v) { return dot(v, v); }
vec4 unpack4x8(uint v) { return vec4(v & 255u, (v >> 8) & 255u, (v >> 16) & 255u, v >> 24) / 255.0; }

// ---------------------------------------------------------------- constants & helpers
const float PI = 3.14159265359;

float sq(float x) { return x * x; }
vec3 sq(vec3 x) { return x * x; }
float remap01(float x, float a, float b) { return saturate((x - a) / (b - a)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

uint hashU(uint x) { x ^= x >> 16; x *= 0x7feb352du; x ^= x >> 15; x *= 0x846ca68bu; x ^= x >> 16; return x; }
float hash11(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 hash22(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.xx + p3.yz) * p3.zy); }
vec3 hash32(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yzz) * p3.zyx); }
vec3 hash33(vec3 p3) { p3 = fract(p3 * vec3(.1031, .1030, .0973)); p3 += dot(p3, p3.yxz + 33.33); return fract((p3.xxy + p3.yxx) * p3.zyx); }
// integer-lattice hash: stable for exact cell coordinates
vec4 hashCell(ivec2 c, uint seed) {
    uint h = hashU(uint(c.x) * 73856093u ^ uint(c.y) * 19349663u ^ seed * 83492791u);
    uint h2 = hashU(h + 0x9e3779b9u);
    return vec4(h & 0xffffu, h >> 16, h2 & 0xffffu, h2 >> 16) / 65535.0;
}
float ign(vec2 px, float frame) {   // interleaved gradient noise, animated
    px += 5.588238 * fmod(frame, 64.0);
    return fract(52.9829189 * fract(dot(px, vec2(0.06711056, 0.00583715))));
}

// tileable value / gradient noise, p in lattice units, period per
vec2 wrapc(vec2 c, vec2 per) { return c - per * floor(c / per); }
// gradient at one lattice corner
float gradAt(vec2 i, vec2 f, vec2 per, float seed) { vec2 c = wrapc(i, per) + seed * 17.13; float a = hash12(c) * 6.2831853; return dot(vec2(cos(a), sin(a)), f); }
float gnoise(vec2 p, vec2 per, float seed) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    #define GRAD(o) gradAt(i + o, f - o, per, seed)
    float a = GRAD(vec2(0,0)), b = GRAD(vec2(1,0)), c = GRAD(vec2(0,1)), d = GRAD(vec2(1,1));
    #undef GRAD
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * 1.4;
}
float tfbm(vec2 p, vec2 per, int oct, float seed) {
    float s = 0.0, a = 0.5;
    for (int i = 0; i < oct; i++) { s += a * gnoise(p, per, seed + float(i)); p *= 2.0; per *= 2.0; a *= 0.5; }
    return s;
}
float tridge(vec2 p, vec2 per, int oct, float seed) {
    float s = 0.0, a = 0.5, w = 1.0;
    for (int i = 0; i < oct; i++) { float n = 1.0 - abs(gnoise(p, per, seed + float(i))) * 1.6; n = max(n, 0.0); n *= n; s += a * n * w; w = saturate(n * 1.5); p *= 2.0; per *= 2.0; a *= 0.5; }
    return s;
}
// x: F1, y: F2, z: cell id hash
vec3 worley(vec2 p, vec2 per, float seed, float jit) {
    vec2 i = floor(p), f = fract(p);
    vec3 r = vec3(9, 9, 0);
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec2 o = vec2(x, y);
        vec2 c = wrapc(i + o, per) + seed * 31.7;
        vec2 h = 0.5 + (hash22(c) - 0.5) * jit;
        float d = length(o + h - f);
        if (d < r.x) { r.y = r.x; r.x = d; r.z = hash12(c + 7.7); } else if (d < r.y) r.y = d;
    }
    return r;
}

// octahedral normals
vec2 octEnc(vec3 n) {
    n /= abs(n.x) + abs(n.y) + abs(n.z);
    vec2 e = n.xz;
    if (n.y < 0.0) e = (1.0 - abs(n.zx)) * mix(vec2(-1), vec2(1), greaterThanEqual(n.xz, vec2(0)));
    return e;
}
vec3 octDec(vec2 e) {
    vec3 n = vec3(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
    if (n.y < 0.0) n.xz = (1.0 - abs(e.yx)) * mix(vec2(-1), vec2(1), greaterThanEqual(e.xy, vec2(0)));
    return normalize(n);
}
vec3 qrot(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

// ---------------------------------------------------------------- g-buffer
struct GBuf {
    vec4 albedo;   // sqrt encoded albedo, a = ambient occlusion
    vec2 normal;
    vec4 mat;   // r roughness, g translucency, b metalness/emissive selector, a spec scale
    vec2 motion;   // uv(current) - uv(previous), no jitter
};
vec2 motionVec(vec4 cur, vec4 prev) {
    vec2 a = cur.xy / cur.w, b = prev.xy / prev.w;
    return (a - b) * vec2(0.5, -0.5);
}
float linDepth(float d) { return u.params.y / max(d, 1e-7); }
// Paper and cloth hung up (FLUTTER): pushed downwind and flapping across it, more the further below its fixing (y, m), a little even in calm air
// and over the hat of whoever walks through: man, where the player's feet are
vec3 flutter(vec3 wp, float y, float t, vec3 man) {
    float w = u.wind.z, ph = dot(wp.xz, vec2(1.7, 2.3)), bend = y * (0.35 + 0.65 * min(y, 1.0));
    vec2 d = u.wind.xy, push = d * w * (0.05 + 0.04 * w) * (0.7 + 0.3 * sin(t * 2.3 + ph)) * (0.8 + 0.2 * sin(t * 5.1 + ph * 1.3)),
        flap = vec2(-d.y, d.x) * sin(t * (5.0 + 2.0 * w) + ph + y * 6.0) * (0.012 + 0.03 * w);
    vec2 h = (push + flap + vec2(sin(t * 1.3 + ph), cos(t * 1.1 + ph)) * 0.008) * bend;
    vec3 o = vec3(h.x, 0.25 * dot(h, h) / max(y, 0.05), h.y);
    vec2 from = wp.xz - man.xz; float r = length(from), over = wp.y + y - man.y;   // how high it hangs over the feet
    if (r < .75 && over > 1.6 && over < 2.6) {
        float hat = mix(1.93, 1.62, saturate(r / .42)), lift = min(max(hat - (wp.y - man.y), 0.0), y) * smoothstep(.72, .40, r);
        o += vec3(from.x, 0, from.y) / max(r, .12) * lift * .75; o.y += lift;
    }
    return o;
}
/** How much of lamp i gets to a point, ly the height of the direction to it: all of a paper lamp, but of one in a stone lantern only what
 *  leaves between the ledge under the paper and the roof over it, less and less of the paper showing the steeper it is */
float lampOpen(uint i, float ly) { return mix(1.0, .05 + .95 * smoothstep(.93, .30, ly) * smoothstep(-.78, -.10, ly), u.lightCol[i].w); }
// Inside a building: x how far inside a room p is (0 outside, 1 more than 15 cm in), y how much of the sky reaches it, through the open front
// For a surface, ask a little in front of it (p + normal * .22): a wall lies on the edge of its room, and only its inner face is indoors
const float WINDOW = .22;   // how bright the paper is, as it is painted (MATF_DAYLIT, meshes.glsl)
vec2 shelter(vec3 p) {
    vec2 r = vec2(0, 1);
    for (uint i = 0u; i < u.counts.w; i++) {
        vec3 d = p - u.roomA[i].xyz; float c = cos(u.roomA[i].w), s = sin(u.roomA[i].w); vec3 l = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z), e = abs(l) - u.roomB[i].xyz;
        float inside = 1.0 - smoothstep(-0.15, 0.1, max(e.x, max(e.y, e.z))); if (inside <= 0.0) continue;
        float sky = mix(0.21, 1.0, exp(-(u.roomB[i].z - l.z) / (0.9 + 0.9 * u.roomB[i].z * min(u.roomB[i].w, 1.0) * 0.35)));
        vec3 g = exp(min(e, 0.0) / vec3(.55, .5, .55)); sky *= (1.0 - .52 * g.x) * (1.0 - .50 * g.y) * (1.0 - .52 * g.z);   // walls, and more so corners, see less of the room
        r = vec2(max(r.x, inside), min(r.y, mix(1.0, sky, inside)));
    }
    return r;
}
/** Daylight that comes into a room through its paper windows (roomB.w = 2: two in each wall, a metre above the floor), at p with normal n, seen
 *  along the mirrored ray r: the irradiance, and in spec what a polished floor mirrors of them. The paper scatters it, so each is a soft lamp as
 *  large as itself, warmer and brighter where the sun stands on it; walls and boards hand some of it on */
vec3 windowLight(vec3 p, vec3 n, vec3 r, float rough, out vec3 spec) {
    vec3 sum = vec3(0); spec = vec3(0);
    for (uint i = 0u; i < u.counts.w; i++) {
        if (u.roomB[i].w < 1.5) continue;
        vec3 h = u.roomB[i].xyz, d = p - u.roomA[i].xyz; float c = cos(u.roomA[i].w), s = sin(u.roomA[i].w);
        vec3 l = vec3(c * d.x - s * d.z, d.y, s * d.x + c * d.z), e = abs(l) - h; float inside = 1.0 - smoothstep(-.05, .2, max(e.x, max(e.y, e.z))); if (inside <= 0.0) continue;
        vec3 ln = vec3(c * n.x - s * n.z, n.y, s * n.x + c * n.z), lr = vec3(c * r.x - s * r.z, r.y, s * r.x + c * r.z), ls = vec3(c * u.skySun.x - s * u.skySun.z, u.skySun.y, s * u.skySun.x + c * u.skySun.z);
        float y0 = 1.1 - h.y, area = .19 * h.x * h.x; vec3 light = vec3(0), all = vec3(0);
        for (int w = 0; w < 4; w++) {
            vec3 o = w == 0 ? vec3(0, 0, 1) : w == 1 ? vec3(0, 0, -1) : w == 2 ? vec3(1, 0, 0) : vec3(-1, 0, 0), a = vec3(o.z, 0, o.x);
            // under the eaves the sun reaches the paper only when it is low
            float low = saturate(dot(o, ls)) * smoothstep(.85, .35, ls.y) * smoothstep(-.02, .10, ls.y); vec3 glow = vec3(.80, .82, .80) + vec3(2.6, 1.75, .95) * low * (1.0 - .8 * u.weather.x);
            for (float k = -1.0; k < 2.0; k += 2.0) { vec3 v = o * h.z + a * k * .72 * h.x + vec3(0, y0, 0) - l; float d2 = dot(v, v); v *= inversesqrt(d2);
                light += glow * area * saturate(dot(ln, v) * .8 + .2) * (.15 + .85 * saturate(dot(o, v))) / (d2 + area * .5); }
            all += glow * area / (h.x * h.x);
            float t = (h.z - dot(o, l)) / max(dot(o, lr), 1e-3); if (dot(o, lr) > .02) { vec3 q = l + lr * t; float soft = .06 + rough * t * .5;
                vec2 off = vec2(abs(abs(dot(a, q)) - .72 * h.x) - .23 * h.x, abs(q.y - y0) - .72); spec += glow * smoothstep(soft, -soft, off.x) * smoothstep(soft, -soft, off.y); }
        }
        sum = max(sum, inside * (light + all * .42)); spec *= inside;
    }
    float day = u.moon.w * WINDOW * (1.0 - u.skySun.w); spec *= day; return sum * day;
}
vec3 worldFromDepth(vec2 uv, float d) {
    vec4 p = u.invViewProj * vec4(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, d, 1);
    return p.xyz / p.w;
}
vec3 rayDir(vec2 uv) {
    vec2 n = vec2(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0) - u.jitter.xy;
    return normalize(u.camFwd.xyz + u.camRight.xyz * n.x + u.camUp.xyz * n.y);
}

// ---------------------------------------------------------------- terrain sampling
vec2 worldToUV(vec2 xz) { return xz / WORLD_SIZE + 0.5; }
// one bilinear sample of a single-channel float texture
float floatTap(sampler2D s, vec2 uv) {
#ifdef NO_FLOAT_FILTER
    ivec2 m = textureSize(s, 0) - 1; vec2 p = uv * vec2(m + 1) - 0.5, f = fract(p); ivec2 i = ivec2(floor(p)), a = clamp(i, ivec2(0), m), b = clamp(i + 1, ivec2(0), m);
    return mix(mix(texelFetch(s, a, 0).x, texelFetch(s, ivec2(b.x, a.y), 0).x, f.x), mix(texelFetch(s, ivec2(a.x, b.y), 0).x, texelFetch(s, b, 0).x, f.x), f.y);
#else
    return textureLod(s, uv, 0.0).x;
#endif
}
float heightBilinear(sampler2D h, vec2 xz) { return floatTap(h, worldToUV(xz)); }
// smooth cubic B-spline lookup (4 bilinear taps)
float heightAt(sampler2D h, vec2 xz) {
    vec2 res = vec2(float(HEIGHT_RES));
    vec2 st = worldToUV(xz) * res - 0.5;
    vec2 i = floor(st), f = st - i;
    vec2 w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0, w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
    vec2 w3 = f * f * f / 6.0, w2 = 1.0 - w0 - w1 - w3;
    vec2 g0 = w0 + w1, g1 = w2 + w3;
    vec2 p0 = (i - 0.5 + w1 / g0) / res, p1 = (i + 1.5 + w3 / g1) / res;
    float a = floatTap(h, vec2(p0.x, p0.y)), b = floatTap(h, vec2(p1.x, p0.y));
    float c = floatTap(h, vec2(p0.x, p1.y)), d = floatTap(h, vec2(p1.x, p1.y));
    return g0.y * (g0.x * a + g1.x * b) + g1.y * (g0.x * c + g1.x * d);
}
vec3 terrainNormal(sampler2D h, vec2 xz, float e) {
    float l = heightAt(h, xz - vec2(e, 0)), r = heightAt(h, xz + vec2(e, 0));
    float d = heightAt(h, xz - vec2(0, e)), t = heightAt(h, xz + vec2(0, e));
    return normalize(vec3(l - r, 2.0 * e, d - t));
}

// ---------------------------------------------------------------- wind
// returns horizontal displacement direction * strength for a plant at xz
vec2 windField(vec2 xz, float t, sampler2D noise) {
    vec2 d = u.wind.xy;
    vec2 perp = vec2(-d.y, d.x);
    vec2 q = vec2(dot(xz, d), dot(xz, perp));
    float gust = textureLod(noise, vec2(q.x - t * 7.5, q.y * 0.55) / 95.0, 0.0).x;
    float small = textureLod(noise, vec2(q.x - t * 4.0, q.y) / 21.0, 0.0).w;
    gust = smoothstep(0.32, 0.78, gust);
    float s = (0.22 + 0.95 * gust + 0.35 * (small - 0.5)) * u.wind.z;
    float side = (small - 0.5) * 0.7 * u.wind.z;
    return d * s + perp * side;
}
