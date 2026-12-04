// ================================================================ weather on surfaces
// expanding rings of rain drops: gradient of a small height field
inline float2 rainRipple(float2 xz, float t, float amount) {
    float2 g = 0;
    for (int l = 0; l < 3; l++) {
        float cell = 0.34f + 0.17f * l; float2 q = xz / cell + l * 17.3f, i = floor(q);
        float rate = 1.15f + 0.25f * l; float tt = t * rate + hashCell(int2(i), 500 + l).w; float4 h = hashCell(int2(i) + int2(int(floor(tt)) * 31, 7), 510 + l); if (h.z > amount * 0.9f + 0.1f) continue;
        float age = fract(tt); float2 d = q - i - (0.3f + 0.4f * h.xy); float r = length(d), R = age * 0.42f; float w = (r - R) * 34;
        g += d / max(r, 1e-3f) * sin(w) * exp(-w * w * 0.10f) * (1 - age) * (1 - age);
    }
    return g * 0.55f;
}
// Puts rain and snow on any g-buffer surface. N: shading normal, G: geometric normal, porous: how much water darkens it, cover: local snow multiplier
inline void weatherSurface(thread float3& alb, thread float& rough, thread float3& N, thread float& transl, float3 wp, float3 G, float porous, float cover, constant Frame& u, texture2d<float> noise) {
    float sc = u.weather.z * cover, wet = u.weather.w; if (sc < 0.004f && wet < 0.004f) return; float k = 0;
    if (sc > 0.004f) {
        float n = noise.sample(sLinRep, wp.xz / 2.9f + wp.y * 0.11f).x * 0.6f + noise.sample(sLinRep, wp.xz / 0.62f + wp.y * 0.3f).w * 0.4f; float up = G.y * 0.72f + N.y * 0.28f; float lo = mix(1.12f, 0.22f, sqrt(saturate(sc)));
        k = smoothstep(lo, lo + 0.20f, up + (n - 0.5f) * 0.55f); float sp = noise.sample(sLinRep, wp.xz / 0.19f).w;
        alb = mix(alb, float3(.80f, .85f, .92f) * (0.92f + 0.10f * n), k); rough = mix(rough, 0.55f - 0.2f * smoothstep(.62f, .8f, sp), k); N = normalize(mix(N, normalize(G + float3(0, .25f, 0) + float3(n - .5f, 0, sp - .5f) * 0.10f), k * 0.85f)); transl = mix(transl, 0.12f, k);
    }
    float w = wet * (1 - k); alb *= mix(1.0f, 0.58f, w * porous); rough = mix(rough, max(rough * 0.42f, 0.12f + 0.10f * porous), w * saturate(0.55f + 0.55f * G.y) * 0.9f);
}

// ================================================================ falling rain and snow (stateless particles wrapped around the camera)
struct PrecOut { float4 pos [[position]]; float2 uv; float4 col; float z; float soft [[flat]]; };
// p: x count split, y kind 0 rain 1 snow
vertex PrecOut precip_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], constant float4& p [[buffer(1)]], constant float4* sh [[buffer(2)]]) {
    const float2 q6[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) }; float2 q = q6[vid];
    float4 h = hashCell(int2(iid, 21), 601), h2 = hashCell(int2(iid, 22), 602); bool snow = p.y > 0.5f; float t = u.camPos.w;
    float S = float(iid) < p.x ? 20.0f : 60.0f; float3 box = float3(S, S * 0.5f, S); float3 off = snow ? u.snowOff.xyz : u.rainOff.xyz; float amount = snow ? u.weather.y : u.weather.x;
    float3 w = h.xyz * box + off; if (snow) w += float3(sin(t * (0.7f + h2.x) + h.x * 50), 0.35f * sin(t * 1.3f + h.y * 40), cos(t * (0.6f + h2.y) + h.z * 45)) * (0.25f + 0.45f * h2.z);
    float3 c = u.camPos.xyz + u.camFwd.xyz * S * 0.42f; w = c + (fract((w - c) / box + 0.5f) - 0.5f) * box;
    float4 cp = u.viewProjNJ * float4(w, 1); float z = cp.w; PrecOut o; o.uv = q; o.z = z; o.soft = snow ? 1 : 0; o.col = 0; o.pos = float4(0, 0, -1, 1); if (z < 0.35f || h2.w > amount) return o;
    float3 V = normalize(w - u.camPos.xyz); float px = 2 * length(u.camUp.xyz) * u.outSize.w * z; float a; float3 ax, ay;
    if (snow) { float r = 0.0060f + 0.0080f * h2.x * h2.x; float blur = 0.010f * saturate(1.6f - z) * 1.2f; float R = max(r + blur, px * 1.15f); a = min(1.0f, r / R * 1.25f) * 0.95f; ax = normalize(u.camRight.xyz) * R; ay = normalize(u.camUp.xyz) * R; }
    else { float3 v = normalize(float3(u.wind.x * u.weather2.z * 0.85f, -9.5f, u.wind.y * u.weather2.z * 0.85f)); float len = 0.09f + 0.10f * h2.x + 0.004f * z; float r = 0.0009f + 0.0009f * h2.y * h2.y, R = max(r, px * 0.60f); a = min(1.0f, r / R) * 0.55f; ay = v * len; ax = normalize(cross(v, V)) * R; }
    w += ax * q.x + ay * q.y; o.pos = u.viewProjNJ * float4(w, 1);
    a *= smoothstep(0.35f, 0.9f, z) * smoothstep(S * 0.95f, S * 0.6f, z) * (S > 30 ? smoothstep(6.0f, 11.0f, z) : 1.0f);
    float3 amb = shIrradiance(sh, float3(0, 1, 0)) / PI, hz = shIrradiance(sh, -V) / PI; float fwd = hg(dot(V, u.sunDir.xyz), snow ? 0.45f : 0.75f); float3 c3 = snow ? (amb * 0.9f + hz * 0.6f) * 1.25f + u.sunColor.rgb * (fwd + 0.05f) * 0.5f : (amb * 0.8f + hz * 0.4f) * 1.25f + u.sunColor.rgb * fwd * 1.1f;
    c3 += u.flashCol.rgb * 0.16f; for (uint i = 0; i < u.counts.x; i++) { float3 l = u.lightPos[i].xyz - w; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 < r * r) c3 += u.lightCol[i].rgb * sq(saturate(1 - d2 / (r * r))) / (d2 + 0.3f) * (snow ? 0.22f : 0.16f); }
    o.col = float4(c3, a); return o;
}
fragment float4 precip_fs(PrecOut in [[stage_in]], constant Frame& u [[buffer(0)]], depth2d<float> D [[texture(0)]]) {
    float sd = linDepth(D.sample(sNear, in.pos.xy * u.outSize.zw, level(0)), u); if (sd < in.z) discard_fragment();
    float f = in.soft > 0.5f ? smoothstep(1.0f, 0.25f, length(in.uv)) : (1 - in.uv.x * in.uv.x) * smoothstep(1.0f, 0.2f, abs(in.uv.y)); float a = in.col.a * f * saturate((sd - in.z) * 4); return float4(in.col.rgb * a, a);
}
// small crowns where drops hit the ground
vertex PrecOut splash_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], constant float4* sh [[buffer(2)]], texture2d<float> H [[texture(0)]]) {
    const float2 q6[6] = { float2(-1, 0), float2(1, 0), float2(1, 1), float2(-1, 0), float2(1, 1), float2(-1, 1) }; float2 q = q6[vid]; float4 h = hashCell(int2(iid, 31), 611); float tt = u.camPos.w * 3.6f + h.w; float4 k = hashCell(int2(iid, int(floor(tt))), 612); float age = fract(tt);
    const float S = 22; float2 c = u.camPos.xz + normalize(u.camFwd.xz + 1e-4f) * S * 0.40f, w2 = c + (fract((k.xy * S - c) / S + 0.5f) - 0.5f) * S; float y = max(heightAt(H, w2), WATER_LEVEL); float3 w = float3(w2.x, y, w2.y);
    PrecOut o; o.uv = float2(q.x, q.y); o.soft = age; o.col = 0; o.pos = float4(0, 0, -1, 1); o.z = 1; if (k.z > u.weather.x) return o; float s = (0.018f + 0.028f * k.w) * (0.5f + age); w += normalize(u.camRight.xyz) * q.x * s + float3(0, q.y * s * 1.5f, 0); float4 cp = u.viewProjNJ * float4(w, 1); o.pos = cp; o.z = cp.w;
    float3 amb = shIrradiance(sh, float3(0, 1, 0)) / PI; o.col = float4(amb * 1.5f + u.sunColor.rgb * 0.05f + u.flashCol.rgb * 0.12f, 0.60f * (1 - age) * smoothstep(S * .85f, S * .3f, cp.w)); return o;
}
fragment float4 splash_fs(PrecOut in [[stage_in]], constant Frame& u [[buffer(0)]], depth2d<float> D [[texture(0)]]) {
    float sd = linDepth(D.sample(sNear, in.pos.xy * u.outSize.zw, level(0)), u); if (sd < in.z - 0.04f) discard_fragment();
    float age = in.soft, x = in.uv.x, y = in.uv.y, a = 0; for (int i = 0; i < 4; i++) { float vx = (i - 1.5f) * 0.55f; float2 p = float2(vx * (0.4f + age), (0.25f + 0.55f * (i == 1 || i == 2)) * 4 * age * (1 - age) + 0.06f); a = max(a, smoothstep(0.17f, 0.05f, length(float2(x, y) - p))); }
    a = max(a, 0.5f * smoothstep(0.10f, 0.02f, abs(y - 0.05f)) * smoothstep(1.0f, 0.4f, abs(x))); a *= in.col.a; return float4(in.col.rgb * a, a);
}

// ================================================================ lightning channel (camera-facing ribbons, added to the HDR image)
struct BoltOut { float4 pos [[position]]; float2 uv; float br; float w; };
vertex BoltOut bolt_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], device const BoltSeg* s [[buffer(1)]], constant float4& p [[buffer(2)]]) {
    const float2 q6[6] = { float2(-1, 0), float2(1, 0), float2(1, 1), float2(-1, 0), float2(1, 1), float2(-1, 1) }; float2 q = q6[vid]; BoltSeg g = s[iid]; float3 a = g.a.xyz, b = g.b.xyz, d = normalize(b - a); float3 c = mix(a, b, q.y); float dist = distance(c, u.camPos.xyz);
    float px = 2 * length(u.camUp.xyz) * u.renderSize.w * dist; float w = max(g.a.w, px * 0.9f), W = w * 7; c += normalize(cross(d, c - u.camPos.xyz)) * q.x * W + d * (q.y * 2 - 1) * w * 0.5f;
    BoltOut o; o.pos = u.viewProj * float4(c, 1); o.uv = q; o.w = 7; float y = (mix(a, b, q.y).y - p.z) / 820; o.br = g.b.w * p.x * (y > 1 - p.y * 1.05f ? 1 : 0) * min(1.0f, g.a.w / w + 0.25f); return o;
}
fragment float4 bolt_fs(BoltOut in [[stage_in]]) { float r = abs(in.uv.x) * in.w; float core = exp(-r * r * 1.1f), halo = 0.030f * exp(-r * 0.75f) * smoothstep(1.0f, 0.6f, abs(in.uv.x)); return float4((float3(.86f, .92f, 1.0f) * core * 70 + float3(.42f, .50f, 1.0f) * halo * 60) * in.br, 0); }
