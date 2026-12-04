// ================================================================ temporal anti-aliasing + upscaling
inline float3 toYCC(float3 c) { return float3(.25f * c.r + .5f * c.g + .25f * c.b, .5f * (c.r - c.b), -.25f * c.r + .5f * c.g - .25f * c.b); }
inline float3 toRGB(float3 c) { float t = c.x - c.z; return float3(t + c.y, c.x + c.z, t - c.y); }
inline float3 tmW(float3 c) { return c / (1 + luma(c)); }
inline float3 tmI(float3 c) { return c / max(1 - luma(c), 0.002f); }
inline float4 histCR(texture2d<float> H, float2 uv, float2 sz) {
    float2 p = uv * sz, c = floor(p - .5f) + .5f, f = p - c; float2 w0 = f * (-.5f + f * (1 - .5f * f)), w1 = 1 + f * f * (-2.5f + 1.5f * f), w2 = f * (.5f + f * (2 - 1.5f * f)), w3 = f * f * (-.5f + .5f * f), w12 = w1 + w2; float2 t0 = (c - 1) / sz, t3 = (c + 2) / sz, t12 = (c + w2 / w12) / sz;
    float4 r = 0; float w = 0;
    #define S(x, y, k) { float4 h = H.sample(sLin, float2(x, y), level(0)); r += float4(tmW(h.rgb), h.a) * (k); w += (k); }
    S(t12.x, t0.y, w12.x * w0.y) S(t0.x, t12.y, w0.x * w12.y) S(t12.x, t12.y, w12.x * w12.y) S(t3.x, t12.y, w3.x * w12.y) S(t12.x, t3.y, w12.x * w3.y)
    #undef S
    return r / w;
}
kernel void taa(texture2d<float, access::write> o [[texture(0)]], texture2d<float> Cur [[texture(1)]], texture2d<float> Hist [[texture(2)]], texture2d<float> Mot [[texture(3)]], depth2d<float> D [[texture(4)]], constant Frame& u [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 os = u.outSize.xy, rs = u.renderSize.xy; float2 uv = (float2(id) + .5f) / os; float2 jp = u.jitter.xy * float2(.5f, -.5f) * rs; float2 rp = uv * rs + jp; int2 c = int2(floor(rp)); float scale = os.x / rs.x;
    float3 sum = 0, m1 = 0, m2 = 0, mn = 1e9, mx = -1e9; float ws = 0, wmax = 0, bestD = -1; int2 bp = c;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { int2 q = clamp(c + int2(x, y), int2(0), int2(rs) - 1); float3 s = toYCC(tmW(max(Cur.read(uint2(q)).rgb, 0.0f))); float2 dl = float2(q) + .5f - rp; float w = exp(-2.3f * dot(dl, dl)); sum += s * w; ws += w; float2 ds = dl * scale; wmax = max(wmax, exp(-0.9f * dot(ds, ds))); m1 += s; m2 += s * s; mn = min(mn, s); mx = max(mx, s); float d = D.read(uint2(q)); if (d > bestD) { bestD = d; bp = q; } }
    float3 cur = sum / ws; m1 /= 9; float3 sd = sqrt(max(m2 / 9 - m1 * m1, 0.0f)); float2 mv;
    if (bestD <= 0) { float4 p = u.prevViewProjNJ * float4(rayDir((float2(c) + .5f) / rs, u), 0); float4 q = u.viewProjNJ * float4(rayDir((float2(c) + .5f) / rs, u), 0); mv = motionVec(q, p); } else mv = Mot.read(uint2(bp)).xy;
    float2 huv = uv - mv; float speed = length(mv * os); float3 res = cur; float n = 0;
    if (all(huv > 0) && all(huv < 1) && u.params.x > 0) { float4 h = histCR(Hist, huv, os); float3 hy = toYCC(max(h.rgb, 0.0f)); n = max(h.a, 0.0f) * 64; float g = mix(1.75f, 1.0f, saturate(speed / 12)); float3 lo = max(mn, m1 - g * sd), hi = min(mx, m1 + g * sd); float3 ce = (lo + hi) * .5f, ex = (hi - lo) * .5f + 1e-4f, v = hy - ce, av = abs(v / ex); float k = max(av.x, max(av.y, av.z)); if (k > 1) { hy = ce + v / k; n = min(n, mix(14.0f, 6.0f, saturate(k - 1))); }
        n = min(n, mix(28.0f, 12.0f, saturate(speed / 20))); float a = max(wmax, 0.06f) / (n * 0.75f + max(wmax, .06f)); a = clamp(a, 0.018f, 1.0f); res = mix(hy, cur, a); n += wmax; } else n = wmax;
    o.write(float4(max(tmI(toRGB(res)), 0.0f), min(n, 63.0f) / 64), id);
}

// ================================================================ bloom
kernel void bloom_down(texture2d<float> s [[texture(0)]], texture2d<float, access::write> o [[texture(1)]], constant float& first [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + .5f) / float2(o.get_width(), o.get_height()), t = 1 / float2(s.get_width(), s.get_height());
    #define T(x, y) min(s.sample(sLin, uv + t * float2(x, y), level(0)).rgb, 300.0f)
    float3 a = T(-2,-2), b = T(0,-2), c = T(2,-2), d = T(-2,0), e = T(0,0), f = T(2,0), g = T(-2,2), h = T(0,2), i = T(2,2), j = T(-1,-1), k = T(1,-1), l = T(-1,1), m = T(1,1);
    #undef T
    float3 r; if (first > 0) { float3 q[5] = { (j + k + l + m) / 4, (a + b + d + e) / 4, (b + c + e + f) / 4, (d + e + g + h) / 4, (e + f + h + i) / 4 }; float w[5] = { .5f, .125f, .125f, .125f, .125f }; r = 0; float ws = 0; for (int n = 0; n < 5; n++) { float kw = w[n] / (1 + luma(q[n])); r += q[n] * kw; ws += kw; } r /= ws; }
    else r = e * .125f + (a + c + g + i) * .03125f + (b + d + f + h) * .0625f + (j + k + l + m) * .125f; o.write(float4(r, 1), id);
}
kernel void bloom_up(texture2d<float> lo [[texture(0)]], texture2d<float> hi [[texture(1)]], texture2d<float, access::write> o [[texture(2)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + .5f) / float2(o.get_width(), o.get_height()), t = 1 / float2(lo.get_width(), lo.get_height()); float3 r = 0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) r += lo.sample(sLin, uv + t * float2(x, y), level(0)).rgb * (2 - abs(x)) * (2 - abs(y)) / 16.0f; o.write(float4(mix(hi.read(id).rgb, r, 0.62f), 1), id);
}
// exposure: e[0] adapted exposure
kernel void auto_exposure(texture2d<float> s [[texture(0)]], device float* e [[buffer(1)]], constant Frame& u [[buffer(0)]], uint id [[thread_position_in_grid]]) {
    float sum = 0, w = 0; for (int y = 0; y < 24; y++) for (int x = 0; x < 32; x++) { float2 uv = (float2(x, y) + .5f) / float2(32, 24); float l = luma(s.sample(sLin, uv, level(0)).rgb); float k = exp(-2.2f * length_squared(uv - float2(.5f, .58f))); sum += log(clamp(l, mix(0.01f, 0.002f, u.skySun.w), 12.0f)) * k; w += k; }
    float avg = exp(sum / w); float ng = u.skySun.w, tw = smoothstep(0.12f, 0.0f, u.skySun.y) * (1 - ng); float target = clamp(mix(0.30f, 0.15f, ng) * (1 + 0.45f * u.weather.z) * (1 + 0.5f * tw) / avg, 0.06f, mix(3.5f, 8.0f, max(ng, tw))); target = mix(target, mix(0.36f, 5.0f, ng), 0.25f * (1 - tw)); float k = u.params.x < 8 ? 1.0f : 1 - exp(-u.params.w * 1.4f); e[0] = u.params.x < 1 ? target : mix(e[0], target, k);
}

// ================================================================ depth of field (cheap gather, only the far field and extreme foreground)
kernel void dof(texture2d<float> s [[texture(0)]], depth2d<float> D [[texture(1)]], texture2d<float, access::write> o [[texture(2)]], constant Frame& u [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + .5f) / u.outSize.xy; float z = linDepth(D.sample(sNear, uv, level(0)), u), f = u.post.x; float px = u.outSize.y / 1080;
    #define COC(zz) clamp(abs(1 / f - 1 / (zz)) * f * u.post.y, 0.0f, 1.0f) * 9 * px
    float c0 = COC(z); float4 acc = float4(s.read(id).rgb, 1); if (u.post.y > 0.001f) { float rnd = ign(float2(id), u.params.x) * 6.28f; float R = max(c0, 9 * px * .6f); for (int i = 0; i < 28; i++) { float r = sqrt((i + .5f) / 28) * R, a = i * 2.39996f + rnd; float2 q = uv + float2(cos(a), sin(a)) * r / u.outSize.xy; float zz = linDepth(D.sample(sNear, q, level(0)), u); float c = COC(zz); if (zz > z) c = min(c, c0 * 1.2f); float w = smoothstep(r - 1, r + 1, c); acc += float4(s.sample(sLin, q, level(0)).rgb, 1) * w; } }
    o.write(float4(acc.rgb / acc.w, 1), id);
}

// ================================================================ final grade
// AgX tone mapping (Troy Sobotka, polynomial fit by Benjamin Wrensch)
inline float3 agx(float3 c) {
    const float3x3 M = float3x3(float3(.842479062253094f, .0423282422610123f, .0423756549057051f), float3(.0784335999999992f, .878468636469772f, .0784336f), float3(.0792237451477643f, .0791661274605434f, .879142973793104f)); c = M * max(c, 1e-6f); c = saturate((log2(c) + 12.47393f) / (4.026069f + 12.47393f)); float3 x2 = c * c, x4 = x2 * x2; return 15.5f * x4 * x2 - 40.14f * x4 * c + 31.96f * x4 - 6.868f * x2 * c + .4298f * x2 + .1191f * c - .00232f;
}
inline float3 agxEotf(float3 c) { const float3x3 M = float3x3(float3(1.19687900512017f, -.0528968517574562f, -.0529716355144438f), float3(-.0980208811401368f, 1.15190312990417f, -.0980434501171241f), float3(-.0990297440797205f, -.0989611768448433f, 1.15107367264116f)); return M * c; }
struct FsOut { float4 pos [[position]]; float2 uv; };
vertex FsOut fs_vs(uint id [[vertex_id]]) { float2 p = float2((id << 1) & 2, id & 2); FsOut o; o.pos = float4(p * 2 - 1, 0, 1); o.uv = float2(p.x, 1 - p.y); return o; }
fragment float4 final_fs(FsOut in [[stage_in]], constant Frame& u [[buffer(0)]], constant float* ex [[buffer(1)]], texture2d<float> s [[texture(0)]], texture2d<float> bl [[texture(1)]], texture2d<float> wx [[texture(2)]]) {
    float2 uv = in.uv, t = 1 / float2(s.get_width(), s.get_height()); float2 cc = uv - .5f;
    float3 c = s.sample(sLin, uv, level(0)).rgb; float ca = dot(cc, cc) * 0.0016f; c.r = s.sample(sLin, uv - cc * ca, level(0)).r; c.b = s.sample(sLin, uv + cc * ca, level(0)).b;
    float3 n = s.sample(sLin, uv + float2(0, -t.y), level(0)).rgb, so = s.sample(sLin, uv + float2(0, t.y), level(0)).rgb, e = s.sample(sLin, uv + float2(t.x, 0), level(0)).rgb, w = s.sample(sLin, uv - float2(t.x, 0), level(0)).rgb;
    float l = luma(tmW(c)), la = (luma(tmW(n)) + luma(tmW(so)) + luma(tmW(e)) + luma(tmW(w))) / 4; c *= clamp(1 + (l - la) * 0.85f / max(l, .03f), 0.6f, 1.5f);      // sharpen
    float4 pr = wx.sample(sLin, uv, level(0)); c = c * (1 - pr.a) + pr.rgb;                   // rain and snow in front of the lens
    c = mix(c, bl.sample(sLin, uv, level(0)).rgb, 0.075f); c *= ex[0] * u.params.z; c *= 1 - 0.42f * smoothstep(0.15f, 0.85f, length(cc * float2(1.15f, 1)));
    c = agx(c); float y = luma(c); c = pow(max(c, 0.0f), float3(1.18f, 1.17f, 1.13f)); c = y + (c - y) * 1.0f; float yl = luma(c); c = max(yl + (c - yl) * 1.32f, 0.0f);
    if (u.skySun.w > 0) { float nk = u.skySun.w * smoothstep(0.45f, 0.05f, yl); c = mix(c, yl * float3(.74f, .95f, 1.32f), nk * 0.45f); }      // eyes lose colour in the dark
    float cool = smoothstep(.4f, .9f, u.weather2.x); c = mix(c * float3(.94f, 1.0f, 1.07f), c * mix(float3(1.045f, 1.0f, .94f), float3(.965f, 1.0f, 1.045f), cool), smoothstep(0.08f, 0.6f, yl)); c = saturate(agxEotf(c));
    c += (ign(in.pos.xy, u.params.x) - .5f) * 0.016f; return float4(saturate(c), 1);
}

// ================================================================ intermediate results, for debugging and for the documentation
fragment float4 debug_fs(FsOut in [[stage_in]], constant Frame& u [[buffer(0)]], constant uint& mode [[buffer(1)]], constant float* ex [[buffer(2)]], texture2d<float> G0 [[texture(0)]], texture2d<float> G1 [[texture(1)]], texture2d<float> G2 [[texture(2)]], texture2d<float> Mo [[texture(3)]], depth2d<float> D [[texture(4)]], texture2d<float> AO [[texture(5)]],
                         texture2d<float> Lit [[texture(6)]], texture3d<float> Fx [[texture(7)]], texture2d<float> Cl [[texture(8)]], depth2d_array<float> SM [[texture(9)]], texture2d<float> Sky [[texture(10)]]) {
    float2 uv = in.uv; float d = D.sample(sNear, uv, level(0)), z = linDepth(d, u); bool sky = d <= 0; float3 c = 0; float e = ex[0] * u.params.z;
    #define SHOW(x) agxEotf(pow(agx((x) * e), float3(1.15f)))
    switch (mode) {
        case 1: c = sky ? 0 : G0.sample(sNear, uv, level(0)).rgb; break;
        case 2: c = sky ? 0 : octDec(G1.sample(sNear, uv, level(0)).xy) * .5f + .5f; break;
        case 3: { float4 m = G2.sample(sNear, uv, level(0)); c = sky ? 0 : float3(m.r, m.g, m.b); break; }                    // roughness, translucency, metal or emission
        case 4: c = sky ? 0 : float3(1 - saturate(log2(z / 0.5f) / 11)); break;
        case 5: { float2 m = Mo.sample(sNear, uv, level(0)).xy * u.outSize.xy / 12; c = sky ? 0.5f : float3(.5f + m.x, .5f + m.y, .5f); break; }
        case 6: c = sky ? 1 : float3(AO.sample(sLin, uv, level(0)).x); break;
        case 7: c = SHOW(Lit.sample(sLin, uv, level(0)).rgb); break;
        case 8: { float4 f = Fx.sample(sLin, float3(uv, froxelS(sky ? FROXEL_FAR : z)), level(0)); c = SHOW(f.rgb * 2.0f); break; }
        case 9: { float3 a = SHOW(Lit.sample(sLin, uv, level(0)).rgb); if (!sky) { float3 sp; int k = cascadeFor(worldFromDepth(uv, d, u), float3(0), u, sp); const float3 t[4] = { float3(1, .35f, .3f), float3(.4f, 1, .4f), float3(.4f, .55f, 1), float3(1, .9f, .3f) }; a = k < 0 ? a : mix(a, t[k] * (luma(a) + .12f), .75f); } c = a; break; }
        case 10: { float4 a = Cl.sample(sLin, uv, level(0)); c = SHOW(a.rgb + a.a * float3(.02f, .05f, .12f) / max(e, 1e-3f)); break; }
        case 11: { float2 q = uv * 2; int k = int(q.x) + 2 * int(q.y); c = float3(saturate(SM.sample(sNear, fract(q), k, level(0)) * 1.2f)); break; }
        default: c = SHOW(Sky.sample(sLin, float2(uv.x, 1 - uv.y), level(0)).rgb); break;
    }
    return float4(saturate(c), 1);
}
