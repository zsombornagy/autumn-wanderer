// ================================================================ lake
kernel void gen_waves(texture2d<float, access::write> o [[texture(0)]], uint2 id [[thread_position_in_grid]]) {      // tileable spectrum: xy gradient, z height
    float2 uv = (float2(id) + .5f) / float(o.get_width()); float3 s = 0;
    for (int i = 0; i < 90; i++) { float4 h = hashCell(int2(i, 1), 91); float a = (h.x - .5f) * 2.6f + .5f; float f = 2 + 30 * h.y * h.y; float2 k = round(float2(cos(a), sin(a)) * f); float kl = max(length(k), 1.0f); float am = 0.055f / pow(kl, 1.15f); float ph = dot(uv, k) * 2 * PI + h.z * 6.28f; s += float3(k / kl * cos(ph) * am * kl, sin(ph) * am); }
    o.write(float4(s, 0), id);
}
struct WatOut { float4 pos [[position]]; float3 wp; float4 cur, prev; };
vertex WatOut water_vs(uint vid [[vertex_id]], constant Frame& u [[buffer(0)]]) {
    const float2 q6[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) }; float2 p = float2(50, -45) + q6[vid] * float2(330, 230); WatOut o; o.wp = float3(p.x, WATER_LEVEL, p.y); o.pos = u.viewProj * float4(o.wp, 1); o.cur = u.viewProjNJ * float4(o.wp, 1); o.prev = u.prevViewProjNJ * float4(o.wp, 1); return o;
}
struct WatFrag { float4 c [[color(0)]]; float2 m [[color(1)]]; };
fragment WatFrag water_fs(WatOut in [[stage_in]], constant Frame& u [[buffer(0)]], constant float4* sh [[buffer(1)]], texture2d<float> Scene [[texture(0)]], depth2d<float> D [[texture(1)]], texture2d<float> W [[texture(2)]], texture2d<float> Sky [[texture(3)]], texture2d<float> Cl [[texture(4)]], texture2d<float> SH [[texture(5)]], texture2d<float> noise [[texture(6)]], depth2d_array<float> SM [[texture(7)]]) {
    float3 P = in.wp; float t = u.camPos.w; float3 V = normalize(u.camPos.xyz - P); float dist = distance(u.camPos.xyz, P); float2 uv = in.pos.xy * u.renderSize.zw;
    float gust = smoothstep(.35f, .7f, noise.sample(sLinRep, (P.xz - u.wind.xy * 6 * t) / 130.0f).x); float2 wd = u.wind.xy;
    float2 g = W.sample(sLinRep, (P.xz + wd * 0.9f * t) / 23.0f).xy * 0.50f + W.sample(sLinRep, (float2(P.z, -P.x) + wd * 0.5f * t) / 9.1f).xy * 0.42f + W.sample(sLinRep, (P.xz * float2(.8f, 1) - wd.yx * 0.35f * t) / 3.3f).xy * 0.34f * smoothstep(70, 5, dist);
    g *= (0.11f + 0.22f * gust) * u.wind.z;
    float2 dp = P.xz - u.player.xz; float pr = length(dp); if (pr < 5 && u.player.y < WATER_LEVEL + 0.1f) g += dp / max(pr, .1f) * sin(pr * 9 - t * 9) * 0.10f * exp(-pr * 0.9f);
    if (u.weather.x > 0.01f) g += rainRipple(P.xz, t, u.weather.x) * 1.3f * smoothstep(45, 8, dist);
    float3 N = normalize(float3(-g.x, 1, -g.y)); float grz = saturate(dot(V, float3(0, 1, 0)));
    float3 Nr = normalize(mix(N, float3(0, 1, 0), smoothstep(0.12f, 0.0f, grz) * 0.55f));
    // refraction
    float zS = linDepth(D.sample(sNear, uv, level(0)), u), zW = in.pos.w; zW = linDepth(in.pos.z, u); float thick = max(zS - zW, 0.0f); float2 ruv = uv + N.xz * float2(1, -1) * 0.06f * saturate(thick) / (1 + zW * 0.06f); float zR = linDepth(D.sample(sNear, ruv, level(0)), u); if (zR < zW) { ruv = uv; zR = zS; }
    float3 bed = worldFromDepth(ruv, D.sample(sNear, ruv, level(0)), u); float depthV = max(WATER_LEVEL - bed.y, 0.0f), path = min(distance(bed, P), 60.0f) + depthV; float3 ab = exp(-path * float3(.50f, .20f, .17f)); float sun = terrainSun(P, u, SH) * cloudShadow(P, u, noise); sun *= shadowSoft(P, float3(0, 1, 0), ign(in.pos.xy, u.params.x), u, SM);
    float ca = 1; if (depthV < 2.5f) { float2 cq = bed.xz; float c1 = W.sample(sLinRep, (cq + wd * t * .6f) / 5.0f).z, c2 = W.sample(sLinRep, (cq.yx - wd * t * .5f) / 4.1f + .4f).z; ca = 1 + 1.6f * pow(saturate(1 - abs(c1 + c2) * 14), 3.0f) * exp(-depthV * .8f) * sun; }
    float3 scat = (shIrradiance(sh, float3(0, 1, 0)) * 0.30f + u.sunColor.rgb * sun * u.sunDir.y * 0.4f) * float3(.018f, .050f, .046f); float3 refr = Scene.sample(sLin, ruv, level(0)).rgb * ab * ca + scat * (1 - ab);
    // reflection: screen-space march, sky as fallback
    float3 R = reflect(-V, Nr); R.y = max(R.y, 0.004f); R = normalize(R); float3 refl = skyWithClouds(R, Sky, Cl, u, false); float rnd = ign(in.pos.xy, u.params.x); float hit = 0; float2 huv = 0; float prevT = 0, tt = 0.25f + dist * .004f; const int NS = 40;
    for (int i = 0; i < NS; i++) {
        float s = tt * (1 + 0.16f * rnd); float4 c = u.viewProj * float4(P + R * s, 1); if (c.w < 0.1f) break; float2 q = c.xy / c.w * float2(.5f, -.5f) + .5f; if (any(q < 0) || any(q > 1)) break; float sd = linDepth(D.sample(sNear, q, level(0)), u); float dz = c.w - sd;
        if (dz > 0) { float a = prevT, b = s; for (int k = 0; k < 6; k++) { float m = (a + b) * .5f; float4 e = u.viewProj * float4(P + R * m, 1); float2 w = e.xy / e.w * float2(.5f, -.5f) + .5f; if (e.w > linDepth(D.sample(sNear, w, level(0)), u)) b = m; else a = m; }
            float4 e = u.viewProj * float4(P + R * b, 1); huv = e.xy / e.w * float2(.5f, -.5f) + .5f; float ds = e.w - linDepth(D.sample(sNear, huv, level(0)), u); if (ds < 0.6f + b * 0.12f) { float2 ed = smoothstep(0.0f, 0.06f, huv) * smoothstep(1.0f, 0.94f, huv); hit = ed.x * ed.y; break; } }
        prevT = s; tt = tt * 1.17f + 0.12f; }
    if (hit > 0) { float hd = D.sample(sNear, huv, level(0)); float3 hp = worldFromDepth(huv, hd, u); float3 rc = min(Scene.sample(sLin, huv, level(0)).rgb, 30.0f); refl = mix(refl, applyFar(rc, hp, u, Sky, sh), hit); }
    float F = 0.02f + 0.98f * pow(1 - saturate(dot(V, Nr)), 5); float3 Hh = normalize(V + u.sunDir.xyz); float a = 0.0075f + 0.02f * saturate(dist / 120); float nl = saturate(dot(N, u.sunDir.xyz));
    float3 spec = u.sunColor.rgb * sun * nl * min(D_GGX(saturate(dot(N, Hh)), a * 2.2f) * V_Smith(saturate(dot(N, V)) + .01f, nl, a) * (0.02f + 0.98f * pow(1 - saturate(dot(V, Hh)), 5)), 14.0f);
    if (u.counts.z == 0) spec *= 1 - 0.93f * smoothstep(.25f, .85f, u.weather2.x);          // no glitter path under a closed deck
    float3 c = mix(refr, refl, F) + spec;
    // foam lapping at the shore, fading into the bed
    float fn = noise.sample(sLinRep, P.xz / 2.3f + t * .02f).z * .6f + noise.sample(sLinRep, P.xz / 6.0f - t * .015f).y * .5f; float lap = 0.06f + 0.05f * sin(t * 0.9f + noise.sample(sLinRep, P.xz / 30.0f).x * 14); float foam = smoothstep(lap + .07f, lap, depthV) * smoothstep(.42f, .68f, fn) * 0.55f;
    c = mix(c, (shIrradiance(sh, float3(0, 1, 0)) + u.sunColor.rgb * sun * max(u.sunDir.y, .1f)) * .22f, foam); c = mix(Scene.sample(sLin, uv, level(0)).rgb, c, smoothstep(0.0f, 0.05f, thick));
    WatFrag o; o.c = float4(min(c, 600.0f), 1); o.m = motionVec(in.cur, in.prev); return o;
}
