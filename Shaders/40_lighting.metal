// ================================================================ sun visibility
constant float2 VOGEL[12] = { float2(.204f,0), float2(-.261f,.239f), float2(.040f,-.455f), float2(.329f,.429f), float2(-.603f,-.107f), float2(.571f,-.363f), float2(-.189f,.711f), float2(-.378f,-.695f), float2(.784f,.302f), float2(-.806f,.331f), float2(.350f,-.869f), float2(.331f,.926f) };
inline int cascadeFor(float3 p, float3 off, constant Frame& u, thread float3& sp) {
    for (int i = 0; i < 4; i++) { float4 q = u.cascadeVP[i] * float4(p + off * u.cascadeTexel[i], 1); sp = float3(q.x * .5f + .5f, .5f - q.y * .5f, q.z); if (all(abs(q.xy) < 0.97f) && q.z > 0 && q.z < 1) return i; }
    return -1;
}
inline float cloudShadow(float3 p, constant Frame& u, texture2d<float> noise) {
    if (u.counts.z) return 1;
    float2 q = p.xz - u.sunDir.xz / max(u.sunDir.y, .08f) * (p.y * 0.5f); float n = noise.sample(sLinRep, (q + float2(5, 2) * u.camPos.w) / 1500.0f, level(0)).x; return mix(mix(0.45f, 1.0f, smoothstep(0.33f, 0.50f, n)), 1.0f, saturate(u.weather2.x * 1.4f));
}
inline float terrainSun(float3 p, constant Frame& u, texture2d<float> SH) { if (u.counts.z) return 1; float h = SH.sample(sLin, worldToUV(p.xz), level(0)).x; return smoothstep(-2.5f, 3.5f, p.y - h); }
inline float shadowHard(float3 p, constant Frame& u, depth2d_array<float> S) { float3 sp; int c = cascadeFor(p, float3(0), u, sp); if (c < 0) return 1; return S.sample_compare(sShadow, sp.xy, c, sp.z + 0.0004f, level(0)); }
inline float shadowSoft(float3 p, float3 N, float rnd, constant Frame& u, depth2d_array<float> S) {
    float3 sp; float ndl = saturate(dot(N, u.sunDir.xyz)); int c = cascadeFor(p, N * (1.2f + 1.6f * (1 - ndl)), u, sp); if (c < 0) return 1;
    float ca = cos(rnd * 6.283f), sa = sin(rnd * 6.283f); float2x2 R = float2x2(float2(ca, sa), float2(-sa, ca)); float tx = 1.0f / S.get_width(); float world = u.cascadeTexel[c];
    // blocker search: contact-hardening penumbra from the solar disk (slightly exaggerated)
    float sr = clamp(0.35f / world, 2.0f, 14.0f) * tx; float bd = 0, bn = 0; float zr = 1 / length(float3(u.cascadeVP[c][0][2], u.cascadeVP[c][1][2], u.cascadeVP[c][2][2]));
    for (int i = 0; i < 6; i++) { float d = S.sample(sNear, sp.xy + R * VOGEL[i * 2] * sr, c, level(0)); if (d > sp.z + 0.0002f) { bd += d; bn++; } }
    if (bn < 0.5f) return 1;
    float pen = (bd / bn - sp.z) * zr * 0.022f; float r = clamp(pen / world, 1.1f, 14.0f) * tx; float s = 0;
    for (int i = 0; i < 12; i++) s += S.sample_compare(sShadow, sp.xy + R * VOGEL[i] * r, c, sp.z + 0.0001f, level(0));
    return s / 12;
}

// ================================================================ screen-space ambient occlusion (GTAO style horizon search, half resolution)
kernel void ssao(texture2d<float, access::write> o [[texture(0)]], depth2d<float> D [[texture(1)]], texture2d<float> Nt [[texture(2)]], constant Frame& u [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float2(o.get_width(), o.get_height()); float d = D.sample(sNear, uv, level(0)); if (d <= 0) { o.write(float4(1, 0, 0, 0), id); return; }
    float3 P = worldFromDepth(uv, d, u); float3 N = octDec(Nt.sample(sNear, uv, level(0)).xy); float z = linDepth(d, u); float3 V = normalize(u.camPos.xyz - P); P += N * z * 0.0015f;
    float rad = 0.9f + z * 0.03f; float2 rs = rad / z / float2(length(u.camRight.xyz), length(u.camUp.xyz)) * 0.5f; rs = min(rs, 0.16f); float rnd = ign(float2(id), u.params.x), rnd2 = fract(rnd * 7.13f + 0.37f); float occ = 0;
    const int DIRS = 3, STEPS = 4;
    for (int i = 0; i < DIRS; i++) { float a = (i + rnd) * PI / DIRS; float2 dir = float2(cos(a), sin(a)) * rs;
        for (int s = -1; s <= 1; s += 2) { float best = 0;
            for (int k = 0; k < STEPS; k++) { float t = (k + rnd2 * .9f + .1f) / STEPS; t *= t; float2 q = uv + dir * t * s; if (any(q < 0) || any(q > 1)) break; float dd = D.sample(sNear, q, level(0)); if (dd <= 0) continue; float3 v = worldFromDepth(q, dd, u) - P; float l = length(v); float h = dot(v / max(l, 1e-4f), N); best = max(best, h * saturate(1 - sq(l / rad))); }
            occ += best; } }
    (void)V; occ /= DIRS * 2; o.write(float4(saturate(1 - occ * 1.35f), z, 0, 0), id);
}

inline float D_GGX(float nh, float a) { float a2 = a * a, f = (nh * a2 - nh) * nh + 1; return a2 / (PI * f * f + 1e-7f); }
inline float V_Smith(float nv, float nl, float a) { float a2 = a * a; return 0.5f / (nl * sqrt(nv * nv * (1 - a2) + a2) + nv * sqrt(nl * nl * (1 - a2) + a2) + 1e-5f); }

kernel void lighting(texture2d<float, access::write> o [[texture(0)]], depth2d<float> D [[texture(1)]], texture2d<float> G0 [[texture(2)]], texture2d<float> G1 [[texture(3)]], texture2d<float> G2 [[texture(4)]], texture2d<float> AO [[texture(5)]],
                     depth2d_array<float> SM [[texture(6)]], texture2d<float> SH [[texture(7)]], texture2d<float> noise [[texture(8)]], texture2d<float> Sky [[texture(9)]], texture2d<float> Cl [[texture(10)]],
                     constant Frame& u [[buffer(0)]], constant float4* sh [[buffer(1)]], uint2 id [[thread_position_in_grid]]) {
    float d = D.read(id); if (d <= 0) { o.write(float4(0), id); return; }
    float2 uv = (float2(id) + 0.5f) * u.renderSize.zw; float3 P = worldFromDepth(uv, d, u); float z = linDepth(d, u);
    float4 g0 = G0.read(id), g2 = G2.read(id); float3 N = octDec(G1.read(id).xy), alb = sq(g0.rgb); float rough = max(g2.r, 0.06f), tr = g2.g; float metal = g2.b <= 0.5f ? g2.b * 2 : 0, emi = g2.b > 0.5f ? (g2.b - .5f) * 2 : 0;
    float3 V = normalize(u.camPos.xyz - P), L = u.sunDir.xyz, H = normalize(V + L); float rnd = ign(float2(id), u.params.x);
    // depth-aware AO upsample
    float ao = 0, aw = 0; float2 hs = float2(AO.get_width(), AO.get_height()); float2 hp = uv * hs - 0.5f; int2 hb = int2(floor(hp));
    for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) { int2 q = clamp(hb + int2(x, y), int2(0), int2(hs) - 1); float2 a = AO.read(uint2(q)).xy; float w = exp(-abs(a.y - z) / z * 40) * exp(-0.35f * length_squared(float2(q) - hp)) + 1e-5f; ao += a.x * w; aw += w; }
    ao = ao / aw; float aoT = min(ao, g0.a * 0.5f + ao * 0.5f) * mix(1.0f, g0.a, 0.75f);
    float3 aoC = max(float3(aoT), ((aoT * (2.0404f * alb - .3324f) + (-4.7951f * alb + .6417f)) * aoT + (2.7552f * alb + .6903f)) * aoT);   // multi-bounce tint

    float sun = terrainSun(P, u, SH) * cloudShadow(P, u, noise);
    if (sun > 0.001f && z < 420) sun *= mix(shadowSoft(P, tr > 0.3f ? L * 0.7f : N, rnd, u, SM), 1.0f, smoothstep(250, 330, z));
    // screen-space contact shadows: the only shadows grass blades cast
    if (sun > 0.001f && z < 160) {
        float len = 0.22f + z * 0.018f; float3 ro = P + N * (0.004f + z * 0.0012f); float st = 1; float thick = 0.10f + z * 0.012f; const int NS = 12;
        for (int i = 0; i < NS; i++) { float t = (i + rnd) / NS; float3 q = ro + L * len * t * (0.35f + .65f * t); float4 c = u.viewProj * float4(q, 1); if (c.w <= 0) break; float2 s = c.xy / c.w * float2(.5f, -.5f) + .5f; if (any(s < 0) || any(s > 1)) break; float sd = D.sample(sNear, s, level(0)); float dz = c.w - linDepth(sd, u); if (dz > 0.004f + z * 0.0006f && dz < thick) { st = 0.12f + 0.3f * t; break; } }
        sun *= mix(st, 1.0f, smoothstep(110, 160, z)); }
    float nl = saturate(dot(N, L)), nv = abs(dot(N, V)) + 1e-4f, nh = saturate(dot(N, H)), vh = saturate(dot(V, H)); float3 F0 = mix(float3(0.08f * g2.a), alb, metal); float a = rough * rough; float f90 = mix(1.0f, 0.10f, saturate(tr * 4 + (0.5f - g2.a) * 4)); float3 F = F0 + (max(float3(f90), F0) - F0) * pow(1 - vh, 5); float3 dif = alb * (1 - metal);
    float3 sunL = u.sunColor.rgb * sun; float3 c = sunL * nl * (dif / PI * (1 - F) + F * D_GGX(nh, a) * V_Smith(nv, nl, a));
    if (tr > 0.01f) {                                        // light through leaves, blades and petals
        float back = saturate(dot(-N, L)) * 0.55f + 0.28f; float vl = pow(saturate(dot(-V, L)), 5.0f); float3 tc = pow(max(dif, 1e-4f), float3(0.82f, 0.88f, 1.0f)) * float3(1.28f, 1.12f, 0.62f);
        c += sunL * tc * tr * (back * 0.55f + vl * 1.45f) / PI * mix(0.45f, 1.0f, g0.a); }
    // ambient: sky SH plus sun-lit ground bounce
    float3 nA = normalize(mix(N, float3(0, 1, 0), tr * 0.25f)); float3 irr = shIrradiance(sh, nA); if (tr > 0.01f) irr = mix(irr, shIrradiance(sh, -nA), tr * 0.3f);
    if (u.flash.w > 0.001f) irr += u.flashCol.rgb * (0.22f + 0.12f * nA.y);
    c += dif / PI * irr * aoC * 1.1f;
    float3 R = reflect(-V, N); float hor = saturate(1 + R.y * 1.6f); float3 spec = mix(skyWithClouds(float3(R.x, abs(R.y) * .9f + .04f, R.z), Sky, Cl, u, false), shIrradiance(sh, R) / PI, smoothstep(0.12f, 0.6f, rough)) * hor;
    float3 ks = F0 + (max(float3(1 - rough) * f90, F0) - F0) * pow(1 - nv, 5); float2 ab = float2(-1.04f, 1.04f) * (min(sq(1 - rough), exp2(-9.28f * nv)) * (1 - rough) + rough * 0.0f + (0.0425f - 0.0275f * rough)) + float2(1 - rough * .5f, 0) ; (void)ab;
    c += spec * ks * aoT * saturate(1.15f - 0.65f * rough);
    for (uint i = 0; i < u.counts.x; i++) { float3 l = u.lightPos[i].xyz - P; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 > r * r) continue; float at = sq(saturate(1 - sq(d2 / (r * r)))) / (d2 + 0.08f); l = normalize(l); float3 h = normalize(l + V); float k = saturate(dot(N, l)); c += u.lightCol[i].rgb * at * (k * (dif / PI + F0 * D_GGX(saturate(dot(N, h)), a) * 0.25f) + dif * tr * 0.12f); }
    c += alb * emi * u.moon.w;
    o.write(float4(min(c, 600.0f), 1), id);
}

// ================================================================ froxel volumetrics
inline float froxelZ(float s) { return 0.4f * pow(FROXEL_FAR / 0.4f, s); }
inline float froxelS(float z) { return saturate(log(max(z, 0.4f) / 0.4f) / log(FROXEL_FAR / 0.4f)); }
inline float fogDensity(float3 p, constant Frame& u, texture3d<float> N3) {
    float n = N3.sample(sLinRep, (p + float3(u.wind.x, 0.05f, u.wind.y) * 1.3f * u.camPos.w) / float3(95, 42, 95), level(0)).x; float n2 = N3.sample(sLinRep, (p + float3(u.wind.x, 0, u.wind.y) * 2.1f * u.camPos.w) / float3(31, 17, 31), level(0)).y;
    float low = exp(-max(p.y - 1.0f, 0.0f) / 7.5f), hi = exp(-max(p.y, 0.0f) / 85.0f); return u.post.z * (0.00042f * hi + 0.0034f * low * smoothstep(0.15f, 0.85f, n * .7f + n2 * .45f));
}
inline float3 fogAmbient(constant float4* sh) { return sh[0].rgb * 0.282095f * 1.15f; }
inline float3 precipHaze(constant Frame& u, constant float4* sh) { return fogAmbient(sh) * 0.92f + u.flashCol.rgb * 0.05f; }
kernel void froxel_inject(texture3d<float, access::write> o [[texture(0)]], texture3d<float> hist [[texture(1)]], depth2d_array<float> SM [[texture(2)]], texture2d<float> SH [[texture(3)]], texture2d<float> noise [[texture(4)]], texture3d<float> N3 [[texture(5)]],
                          constant Frame& u [[buffer(0)]], constant float4* sh [[buffer(1)]], uint3 id [[thread_position_in_grid]]) {
    float fr = fmod(u.params.x, 16.0f); float j = fract(ign(float2(id.xy), 0) + fr * 0.61803f); float3 dim = float3(FROXEL_W, FROXEL_H, FROXEL_D);
    float2 uv = (float2(id.xy) + 0.5f + (float2(fract(fr * .7549f), fract(fr * .5698f)) - .5f) * 0.9f) / dim.xy; float z = froxelZ((id.z + j) / dim.z);
    float3 dir = u.camFwd.xyz + u.camRight.xyz * (uv.x * 2 - 1) + u.camUp.xyz * (1 - uv.y * 2); float3 p = u.camPos.xyz + dir * z; float den = fogDensity(p, u, N3);
    float vis = terrainSun(p, u, SH); if (vis > 0.01f) vis *= shadowHard(p, u, SM) * mix(1.0f, cloudShadow(p, u, noise), .7f); float c = dot(normalize(dir), u.sunDir.xyz); float ph = mix(hg(c, 0.76f), hg(c, 0.15f), 0.45f);
    float3 S = (u.sunColor.rgb * vis * ph + fogAmbient(sh)) * den;
    for (uint i = 0; i < u.counts.x; i++) { float3 l = u.lightPos[i].xyz - p; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 < r * r) S += u.lightCol[i].rgb * sq(saturate(1 - d2 / (r * r))) / (d2 + .4f) * den * 0.25f; }
    float4 cur = float4(S, den);
    // reproject at the froxel centre
    float zc = froxelZ((id.z + 0.5f) / dim.z); float2 uc = (float2(id.xy) + 0.5f) / dim.xy; float3 pc = u.camPos.xyz + (u.camFwd.xyz + u.camRight.xyz * (uc.x * 2 - 1) + u.camUp.xyz * (1 - uc.y * 2)) * zc; float4 q = u.prevViewProjNJ * float4(pc, 1);
    if (q.w > 0.3f && u.params.x > 1) { float3 h = float3(q.x / q.w * .5f + .5f, .5f - q.y / q.w * .5f, froxelS(q.w)); if (all(h > 0) && all(h < 1)) cur = mix(cur, hist.sample(sLin, h, level(0)), 0.93f); }
    o.write(cur, id);
}
kernel void froxel_integrate(texture3d<float, access::write> o [[texture(0)]], texture3d<float> s [[texture(1)]], constant Frame& u [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + .5f) / float2(FROXEL_W, FROXEL_H); float len = length(u.camFwd.xyz + u.camRight.xyz * (uv.x * 2 - 1) + u.camUp.xyz * (1 - uv.y * 2)); float3 L = 0; float T = 1; float pz = 0;
    for (uint k = 0; k < FROXEL_D; k++) { float z = froxelZ((k + 1.0f) / FROXEL_D); float dt = (z - pz) * len; pz = z; float4 c = s.read(uint3(id, k)); float st = exp(-c.a * dt); L += T * c.rgb * (1 - st) / max(c.a, 1e-7f); T *= st; o.write(float4(L, T), uint3(id, k)); }
}
// distant haze beyond the froxel volume: blue extinction, sky-coloured in-scatter
inline float3 applyFar(float3 c, float3 P, constant Frame& u, texture2d<float> Sky, constant float4* sh) {
    float3 v = P - u.camPos.xyz; float dist = length(v); float3 d = v / max(dist, 1e-3f); float x = max(dist - FROXEL_FAR * 0.0f, 0.0f);
    float y0 = max(u.camPos.y, 0.0f), y1 = max(P.y, 0.0f); float H = 130; float dy = y1 - y0; float avg = abs(dy) > 1 ? H * (exp(-y0 / H) - exp(-y1 / H)) / dy : exp(-y0 / H); float3 ext = (float3(.000050f, .000072f, .000115f) + 0.00012f * avg * u.post.z) * x; float3 T = exp(-ext);
    float3 in = skyLUT(Sky, normalize(float3(d.x, max(d.y, 0.0f) * 0.5f + 0.035f, d.z)), u.skySun.xyz); in = mix(in, fogAmbient(sh), 0.35f); c = c * T + in * (1 - T);
    float pr = u.weather.x * 0.0012f + u.weather.y * u.weather.y * 0.0085f + u.weather.y * 0.0012f; if (pr > 0) { float k = exp(-pr * max(dist - 6, 0.0f)); c = c * k + precipHaze(u, sh) * (1 - k); } return c;
}
// clouds and sky seen through falling rain or snow
inline float3 skyHaze(float3 c, float3 d, constant Frame& u, constant float4* sh) { float pr = u.weather.x * 0.0012f + u.weather.y * u.weather.y * 0.0085f + u.weather.y * 0.0012f; float k = exp(-pr * min(420.0f / max(d.y, 0.03f), 6000.0f)); return c * k + precipHaze(u, sh) * (1 - k); }
kernel void composite(texture2d<float, access::write> o [[texture(0)]], texture2d<float> Lit [[texture(1)]], depth2d<float> D [[texture(2)]], texture3d<float> Fx [[texture(3)]], texture2d<float> Sky [[texture(4)]], texture2d<float> Cl [[texture(5)]], texture2d<float> noise [[texture(6)]], constant Frame& u [[buffer(0)]], constant float4* sh [[buffer(1)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) * u.renderSize.zw; float d = D.read(id); float3 c; float z = FROXEL_FAR;
    if (d <= 0) { float3 rd = rayDir(uv, u); c = skyWithClouds(rd, Sky, Cl, u, true); if (u.skySun.w > 0.01f && rd.y > 0) c += nightSky(rd, u, noise) * Cl.sample(sLinRepU, cloudUV(rd), level(0)).a; c = skyHaze(c, rd, u, sh); } else { z = linDepth(d, u); c = applyFar(Lit.read(id).rgb, worldFromDepth(uv, d, u), u, Sky, sh); }
    float rnd = ign(float2(id), u.params.x + 3) - .5f; float3 fc = float3(uv + float2(rnd, fract(rnd * 17.3f) - .5f) * 0.9f / float2(FROXEL_W, FROXEL_H), froxelS(z) - 0.5f / FROXEL_D); float4 f = Fx.sample(sLin, fc, level(0)); c = c * f.a + f.rgb; o.write(float4(c, 1), id);
}
