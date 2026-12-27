// ================================================================ temporal anti-aliasing + upscaling
vec3 toYCC(vec3 c) { return vec3(.25 * c.r + .5 * c.g + .25 * c.b, .5 * (c.r - c.b), -.25 * c.r + .5 * c.g - .25 * c.b); }
vec3 toRGB(vec3 c) { float t = c.x - c.z; return vec3(t + c.y, c.x + c.z, t - c.y); }
vec3 tmW(vec3 c) { return c / (1.0 + luma(c)); }
vec3 tmI(vec3 c) { return c / max(1.0 - luma(c), 0.002); }
vec4 histCR(sampler2D H, vec2 uv, vec2 sz) {
    vec2 p = uv * sz, c = floor(p - .5) + .5, f = p - c; vec2 w0 = f * (-.5 + f * (1.0 - .5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-.5 + .5 * f), w12 = w1 + w2; vec2 t0 = (c - 1.0) / sz, t3 = (c + 2.0) / sz, t12 = (c + w2 / w12) / sz;
    vec4 r = vec4(0); float w = 0.0;
    #define S(x, y, k) { vec4 h = textureLod(H, vec2(x, y), 0.0); r += vec4(tmW(h.rgb), h.a) * (k); w += (k); }
    S(t12.x, t0.y, w12.x * w0.y) S(t0.x, t12.y, w0.x * w12.y) S(t12.x, t12.y, w12.x * w12.y) S(t3.x, t12.y, w3.x * w12.y) S(t12.x, t3.y, w12.x * w3.y)
    #undef S
    return r / w;
}
#pragma kernel taa
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_Cur;
uniform sampler2D U_Hist;  // sLin
uniform sampler2D U_Mot;
uniform sampler2D U_D;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 os = u.outSize.xy, rs = u.renderSize.xy; vec2 uv = (vec2(id) + .5) / os; vec2 jp = u.jitter.xy * vec2(.5, -.5) * rs; vec2 rp = uv * rs + jp; ivec2 c = ivec2(floor(rp)); float scale = os.x / rs.x;
    vec3 sum = vec3(0), m1 = vec3(0), m2 = vec3(0), mn = vec3(1e9), mx = vec3(-1e9); float ws = 0.0, wmax = 0.0, bestD = -1.0; ivec2 bp = c;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { ivec2 q = clamp(c + ivec2(x, y), ivec2(0), ivec2(rs) - 1); vec3 s = toYCC(tmW(max(texelFetch(U_Cur, ivec2(uvec2(q)), 0).rgb, 0.0))); vec2 dl = vec2(q) + .5 - rp; float w = exp(-2.3 * dot(dl, dl)); sum += s * w; ws += w; vec2 ds = dl * scale; wmax = max(wmax, exp(-0.9 * dot(ds, ds))); m1 += s; m2 += s * s; mn = min(mn, s); mx = max(mx, s); float d = texelFetch(U_D, ivec2(uvec2(q)), 0).x; if (d > bestD) { bestD = d; bp = q; } }
    vec3 cur = sum / ws; m1 /= 9.0; vec3 sd = sqrt(max(m2 / 9.0 - m1 * m1, 0.0)); vec2 mv;
    if (bestD <= 0.0) { vec4 p = u.prevViewProjNJ * vec4(rayDir((vec2(c) + .5) / rs), 0); vec4 q = u.viewProjNJ * vec4(rayDir((vec2(c) + .5) / rs), 0); mv = motionVec(q, p); } else mv = texelFetch(U_Mot, ivec2(uvec2(bp)), 0).xy;
    vec2 huv = uv - mv; float speed = length(mv * os); vec3 res = cur; float n = 0.0;
    if (all(greaterThan(huv, vec2(0))) && all(lessThan(huv, vec2(1))) && u.params.x > 0.0) { vec4 h = histCR(U_Hist, huv, os); vec3 hy = toYCC(max(h.rgb, 0.0)); n = max(h.a, 0.0) * 64.0; float g = mix(1.75, 1.0, saturate(speed / 12.0)); vec3 lo = max(mn, m1 - g * sd), hi = min(mx, m1 + g * sd); vec3 ce = (lo + hi) * .5, ex = (hi - lo) * .5 + 1e-4, v = hy - ce, av = abs(v / ex); float k = max(av.x, max(av.y, av.z)); if (k > 1.0) { hy = ce + v / k; n = min(n, mix(14.0, 6.0, saturate(k - 1.0))); }
        n = min(n, mix(28.0, 12.0, saturate(speed / 20.0))); float a = max(wmax, 0.06) / (n * 0.75 + max(wmax, .06)); a = clamp(a, 0.018, 1.0); res = mix(hy, cur, a); n += wmax; } else n = wmax;
    o = vec4(max(tmI(toRGB(res)), 0.0), min(n, 63.0) / 64.0);
}
#pragma end

// ================================================================ bloom
#pragma kernel bloom_down
layout(location = 0) out vec4 o;
uniform float U_first;
uniform ivec3 U_outSize;
uniform sampler2D U_s;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + .5) / vec2(uint(U_outSize.x), uint(U_outSize.y)), t = 1.0 / vec2(uint(textureSize(U_s, 0).x), uint(textureSize(U_s, 0).y));
    #define T(x, y) min(textureLod(U_s, uv + t * vec2(x, y), 0.0).rgb, 300.0)
    vec3 a = T(-2,-2), b = T(0,-2), c = T(2,-2), d = T(-2,0), e = T(0,0), f = T(2,0), g = T(-2,2), h = T(0,2), i = T(2,2), j = T(-1,-1), k = T(1,-1), l = T(-1,1), m = T(1,1);
    #undef T
    vec3 r; if (U_first > 0.0) { vec3 q[5] = vec3[5]( (j + k + l + m) / 4.0, (a + b + d + e) / 4.0, (b + c + e + f) / 4.0, (d + e + g + h) / 4.0, (e + f + h + i) / 4.0 ); float w[5] = float[5]( .5, .125, .125, .125, .125 ); r = vec3(0); float ws = 0.0; for (int n = 0; n < 5; n++) { float kw = w[n] / (1.0 + luma(q[n])); r += q[n] * kw; ws += kw; } r /= ws; }
    else r = e * .125 + (a + c + g + i) * .03125 + (b + d + f + h) * .0625 + (j + k + l + m) * .125; o = vec4(r, 1);
}
#pragma end
#pragma kernel bloom_up
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_lo;  // sLin
uniform sampler2D U_hi;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + .5) / vec2(uint(U_outSize.x), uint(U_outSize.y)), t = 1.0 / vec2(uint(textureSize(U_lo, 0).x), uint(textureSize(U_lo, 0).y)); vec3 r = vec3(0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) r += textureLod(U_lo, uv + t * vec2(x, y), 0.0).rgb * (float(2 - abs(x))) * (float(2 - abs(y))) / 16.0; o = vec4(mix(texelFetch(U_hi, ivec2(id), 0).rgb, r, 0.62), 1);
}
#pragma end
// exposure: e[0] adapted exposure
#pragma kernel auto_exposure
layout(location = 0) out vec4 o;      // x: exposure
uniform sampler2D U_s;  // sLin
uniform sampler2D U_e;      // the last one
void main() {
    // under a closed storm deck, among trees, noon is as dim as dusk: the eye opens further than on other days
    float deck = smoothstep(0.75, 1.0, u.weather2.x) * (1.0 - u.skySun.w);
    float sum = 0.0, w = 0.0; for (int y = 0; y < 24; y++) for (int x = 0; x < 32; x++) { vec2 uv = (vec2(x, y) + .5) / vec2(32, 24); float l = luma(textureLod(U_s, uv, 0.0).rgb); float k = exp(-2.2 * length_squared(uv - vec2(.5, .58))); sum += log(clamp(l, mix(0.01, 0.002, max(u.skySun.w, deck)), 12.0)) * k; w += k; }
    float avg = exp(sum / w); float ng = u.skySun.w, tw = smoothstep(0.12, 0.0, u.skySun.y) * (1.0 - ng); float target = clamp(mix(mix(0.30, 0.08, deck), 0.058, ng) * (1.0 + 0.5 * tw) / avg, 0.06, mix(mix(3.5, 14.0, deck), 7.0, max(ng, tw))); target = mix(target, mix(0.36, 1.6, ng), 0.25 * (1.0 - tw)); float k = u.post.w < 8.0 ? 1.0 : 1.0 - exp(-u.params.w * 1.4); o = vec4(u.post.w < 1.0 ? target : mix(texelFetch(U_e, ivec2(0), 0).x, target, k), 0, 0, 1);
}
#pragma end

// ================================================================ depth of field (cheap gather, only the far field and extreme foreground)
#pragma kernel dof
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_s;  // sLin
uniform sampler2D U_D;  // sNear
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + .5) / u.outSize.xy; float z = linDepth(textureLod(U_D, uv, 0.0).x), f = u.post.x; float px = u.outSize.y / 1080.0;
    #define COC(zz) clamp(abs(1.0 / f - 1.0 / (zz)) * f * u.post.y, 0.0, 1.0) * 9.0 * px
    float c0 = COC(z); vec4 acc = vec4(texelFetch(U_s, ivec2(id), 0).rgb, 1); if (u.post.y > 0.001) { float rnd = ign(vec2(id), u.params.x) * 6.28; float R = max(c0, 9.0 * px * .6); for (int i = 0; i < 28; i++) { float r = sqrt((float(i) + .5) / 28.0) * R, a = float(i) * 2.39996 + rnd; vec2 q = uv + vec2(cos(a), sin(a)) * r / u.outSize.xy; float zz = linDepth(textureLod(U_D, q, 0.0).x); float c = COC(zz); if (zz > z) c = min(c, c0 * 1.2); float w = smoothstep(r - 1.0, r + 1.0, c); acc += vec4(textureLod(U_s, q, 0.0).rgb, 1) * w; } }
    o = vec4(acc.rgb / acc.w, 1);
}
#pragma end

// ================================================================ final grade
// AgX tone mapping (Troy Sobotka, polynomial fit by Benjamin Wrensch)
vec3 agx(vec3 c) {
    const mat3 M = mat3(vec3(.842479062253094, .0423282422610123, .0423756549057051), vec3(.0784335999999992, .878468636469772, .0784336), vec3(.0792237451477643, .0791661274605434, .879142973793104)); c = M * max(c, 1e-6); c = saturate((log2(c) + 12.47393) / (4.026069 + 12.47393)); vec3 x2 = c * c, x4 = x2 * x2; return 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + .4298 * x2 + .1191 * c - .00232;
}
vec3 agxEotf(vec3 c) { const mat3 M = mat3(vec3(1.19687900512017, -.0528968517574562, -.0529716355144438), vec3(-.0980208811401368, 1.15190312990417, -.0980434501171241), vec3(-.0990297440797205, -.0989611768448433, 1.15107367264116)); return M * c; }
struct FsOut { vec4 pos; vec2 uv; };
// FsOut: from the vertex to the fragment shader
VARYING vec2 FsOut_uv;
#ifdef VERTEX_SHADER
void sendFsOut(FsOut o) { gl_Position = o.pos; FsOut_uv = o.uv; }
#else
FsOut receiveFsOut() { FsOut o; o.pos = gl_FragCoord; o.uv = FsOut_uv; return o; }
#endif
#pragma vertex fs_vs
FsOut fs_vs() {
    uint id = uint(gl_VertexID); vec2 p = vec2((id << 1) & 2u, id & 2u); FsOut o; o.pos = vec4(p * 2.0 - 1.0, 0, 1); o.uv = vec2(p.x, 1.0 - p.y); return o; }
void main() { sendFsOut(fs_vs()); }
#pragma end
// Looking into the sun: veiling glare, a broad warm glow that washes over whatever stands against it. How much of the sun shows
// (its disk is far brighter than anything else) dims it behind trees and hills
vec3 sunGlare(vec2 uv, sampler2D S, float ex) {
    vec3 sd = u.skySun.xyz; float fz = dot(sd, u.camFwd.xyz);
    if (fz < 0.05 || u.skySun.w > 0.5 || sd.y < -0.03) return vec3(0);
    vec2 sp = vec2(dot(sd, u.camRight.xyz) / dot(u.camRight.xyz, u.camRight.xyz), dot(sd, u.camUp.xyz) / dot(u.camUp.xyz, u.camUp.xyz)) / fz, su = vec2(sp.x, -sp.y) * .5 + .5;
    float vis = 0.0; for (int i = 0; i < 5; i++) { vec2 o = i == 0 ? vec2(0) : vec2(i == 1 ? -1 : i == 2 ? 1 : 0, i == 3 ? -1 : i == 4 ? 1 : 0) * 0.008; vis += smoothstep(0.35, 1.1, luma(textureLod(S, clamp(su + o, 0.0, 1.0), 0.0).rgb) * ex); }
    vis *= 0.2 * (1.0 - smoothstep(0.0, 0.3, max(abs(su.x - .5), abs(su.y - .5)) - .5));
    float cs = dot(rayDir(uv), sd), low = smoothstep(0.35, 0.03, sd.y); vec3 tint = u.sunColor.rgb / max(luma(u.sunColor.rgb), 1e-4);
    return vis * min(tint, vec3(3)) * (0.8 * exp((cs - 1.0) * 900.0) + 0.34 * exp((cs - 1.0) * 80.0) + 0.17 / (1.0 + 1.3 * u.look.x) * exp((cs - 1.0) * 10.0)) * mix(0.6, 1.8, low) * (1.0 - 0.8 * u.weather2.x);
}
#pragma fragment final_fs
layout(location = 0) out vec4 color;
uniform sampler2D U_ex;
uniform sampler2D U_s;  // sLin
uniform sampler2D U_bl;  // sLin
uniform sampler2D U_wx;  // sLin
vec4 final_fs(FsOut in_) {
    vec2 uv = in_.uv, t = 1.0 / vec2(uint(textureSize(U_s, 0).x), uint(textureSize(U_s, 0).y)); vec2 cc = uv - .5;
    vec3 c = textureLod(U_s, uv, 0.0).rgb; float ca = dot(cc, cc) * 0.0016; c.r = textureLod(U_s, uv - cc * ca, 0.0).r; c.b = textureLod(U_s, uv + cc * ca, 0.0).b;
    vec3 n = textureLod(U_s, uv + vec2(0, -t.y), 0.0).rgb, so = textureLod(U_s, uv + vec2(0, t.y), 0.0).rgb, e = textureLod(U_s, uv + vec2(t.x, 0), 0.0).rgb, w = textureLod(U_s, uv - vec2(t.x, 0), 0.0).rgb;
    float l = luma(tmW(c)), la = (luma(tmW(n)) + luma(tmW(so)) + luma(tmW(e)) + luma(tmW(w))) / 4.0; c *= clamp(1.0 + (l - la) * 0.85 / max(l, .03), 0.6, 1.5);      // sharpen
    vec4 pr = textureLod(U_wx, uv, 0.0); c = c * (1.0 - pr.a) + pr.rgb;                   // rain in front of the lens
    c = mix(c, textureLod(U_bl, uv, 0.0).rgb, 0.075); c *= texelFetch(U_ex, ivec2(0, 0), 0).x * u.params.z;
    c += sunGlare(uv, U_s, texelFetch(U_ex, ivec2(0, 0), 0).x * u.params.z); c *= 1.0 - 0.42 * smoothstep(0.15, 0.85, length(cc * vec2(1.15, 1)));
    c = agx(c); c = pow(max(c, 0.0), vec3(1.18, 1.17, 1.13)); float yl = luma(c);
    // a filmic grade: deep darks and a middle well below the lights, and the colour where games and photographs have it: most in the middle and
    // the shadows, least in the lights and in what is full already. (More of it everywhere looks like a cartoon, less looks pale)
    // by day the haze must not lift the darkest parts to grey, and colours stay full (measured against other games: tools/compare.ts). Never at
    // dusk or night, when there is little enough to see by
    float day = smoothstep(.02, .14, u.skySun.y) * (1.0 - .7 * smoothstep(.5, .95, u.weather2.x)), up = smoothstep(-.02, .10, u.skySun.y), k0 = .060 * day; c = max(c - k0 * smoothstep(.45, .0, yl), 0.0); yl = luma(c);
    float full = saturate((max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b))) / max(max(c.r, max(c.g, c.b)), 1e-3));      // how full a colour is already: a lit face needs no more
    float yc = saturate(yl); float ys = mix(yc, yc * yc * (3.0 - 2.0 * yc), 0.38); ys = mix(pow(ys, 1.0 + .26 * u.look.x * day), ys, smoothstep(.40, .82, ys)); c *= ys / max(yl, 1e-4); yl = ys; c = max(yl + (c - yl) * mix(mix(0.92, 1.24, smoothstep(0.06, 0.55, yl)), mix(1.18, mix(mix(1.45, 2.0, smoothstep(.03, .14, yl)), 1.36, smoothstep(.36, .76, yl)) * mix(1.0, .74, smoothstep(.30, .72, full)), u.look.y), up), 0.0);
    if (u.skySun.w > 0.0) { float fire = smoothstep(1.05, 1.9, c.r / max(c.b, 1e-3)) * smoothstep(0.035, 0.16, yl), nk = u.skySun.w * smoothstep(0.85, 0.04, yl) * (1.0 - .85 * fire); c = mix(c, yl * vec3(.78, .93, 1.19), nk * 0.80); c *= mix(1.0, 1.05 * yl / (yl + 0.05), 0.85 * u.skySun.w); }      // and the night's shadows go deep, while what a lamp lights stays      // eyes lose colour in the dark: moonlight goes blue-grey, firelight keeps its warmth
    // leaves and grass by day are green, not olive: what is about as green as red turns that way, straw and skin stay
    float leaf = smoothstep(.84, 1.02, c.g / max(c.r, 1e-3)) * smoothstep(.05, .28, (c.g - c.b) / max(c.g, 1e-3)) * up * u.look.z; c *= vec3(1.0 - .15 * leaf, 1.0 + .02 * leaf, 1.0 + .05 * leaf);
    // one colour for the time of day: cool shadows always, and at a low sun warm, golden lights
    float gold = smoothstep(0.32, 0.04, u.skySun.y) * (1.0 - u.skySun.w), cool = smoothstep(.4, .9, u.weather2.x); vec3 warm = mix(vec3(1.045, 1.0, .94), vec3(1.11, 1.0, .84), gold);
    // the more blue, the bluer the shadows and the less yellow the lights, least of all the golden ones
    float bl = u.look.w * up * (1.0 - .85 * smoothstep(.12, .45, full) * smoothstep(-.02, .10, c.r - c.b));      // what is red or gold itself keeps its warmth
    warm = pow(warm, vec3(max(1.0 - mix(.6, .3, gold) * bl, 0.0)));
    c = mix(c * pow(mix(vec3(.94, 1.0, 1.07), vec3(.9, .97, 1.1), gold), vec3(1.0 + 1.0 * bl)), c * mix(warm, vec3(.965, 1.0, 1.045), cool), smoothstep(0.08, 0.6, yl)); c = saturate(agxEotf(c));
    c += (ign(in_.pos.xy, u.params.x) - .5) * 0.016; return vec4(saturate(c), 1);
}
void main() { color = final_fs(receiveFsOut()); }
#pragma end

// ================================================================ intermediate results, for debugging and for the documentation
#pragma fragment debug_fs
layout(location = 0) out vec4 color;
uniform uint U_mode;
uniform sampler2D U_ex;
uniform sampler2D U_G0;  // sNear
uniform sampler2D U_G1;  // sNear
uniform sampler2D U_G2;  // sNear
uniform sampler2D U_Mo;  // sNear
uniform sampler2D U_D;  // sNear
uniform sampler2D U_AO;  // sLin
uniform sampler2D U_Lit;  // sLin
uniform sampler3D U_Fx;  // sLin
uniform sampler2D U_Cl;  // sLin
uniform sampler2DArray U_SM;  // sNear
uniform sampler2DArrayShadow U_SM_c;
uniform sampler2D U_Sky;  // sLin
vec4 debug_fs(FsOut in_) {
    vec2 uv = in_.uv; float d = textureLod(U_D, uv, 0.0).x, z = linDepth(d); bool sky = d <= 0.0; vec3 c = vec3(0); float e = texelFetch(U_ex, ivec2(0, 0), 0).x * u.params.z;
    #define SHOW(x) agxEotf(pow(agx((x) * e), vec3(1.15)))
    switch (U_mode) {
        case 1u: c = sky ? vec3(0) : textureLod(U_G0, uv, 0.0).rgb; break;
        case 2u: c = sky ? vec3(0) : octDec(textureLod(U_G1, uv, 0.0).xy) * .5 + .5; break;
        case 3u: { vec4 m = textureLod(U_G2, uv, 0.0); c = sky ? vec3(0) : vec3(m.r, m.g, m.b); break; }                    // roughness, translucency, metal or emission
        case 4u: c = sky ? vec3(0) : vec3(1.0 - saturate(log2(z / 0.5) / 11.0)); break;
        case 5u: { vec2 m = textureLod(U_Mo, uv, 0.0).xy * u.outSize.xy / 12.0; c = sky ? vec3(0.5) : vec3(.5 + m.x, .5 + m.y, .5); break; }
        case 6u: c = sky ? vec3(1) : vec3(textureLod(U_AO, uv, 0.0).x); break;
        case 7u: c = SHOW(textureLod(U_Lit, uv, 0.0).rgb); break;
        case 8u: { vec4 f = textureLod(U_Fx, vec3(uv, froxelS(sky ? FROXEL_FAR : z)), 0.0); c = SHOW(f.rgb * 2.0); break; }
        case 9u: { vec3 a = SHOW(textureLod(U_Lit, uv, 0.0).rgb); if (!sky) { vec3 sp; int k = cascadeFor(worldFromDepth(uv, d), vec3(0), sp); const vec3 t[4] = vec3[4]( vec3(1, .35, .3), vec3(.4, 1, .4), vec3(.4, .55, 1), vec3(1, .9, .3) ); a = k < 0 ? a : mix(a, t[k] * (luma(a) + .12), .75); } c = a; break; }
        case 10u: { vec4 a = textureLod(U_Cl, uv, 0.0); c = SHOW(a.rgb + a.a * vec3(.02, .05, .12) / max(e, 1e-3)); break; }
        case 11u: { vec2 q = uv * 2.0; int k = int(q.x) + 2 * int(q.y); c = vec3(saturate(textureLod(U_SM, vec3(fract(q), float(k)), 0.0).x * 1.2)); break; }
        default: c = SHOW(textureLod(U_Sky, vec2(uv.x, 1.0 - uv.y), 0.0).rgb); break;
    }
    return vec4(saturate(c), 1);
}
void main() { color = debug_fs(receiveFsOut()); }
#pragma end
