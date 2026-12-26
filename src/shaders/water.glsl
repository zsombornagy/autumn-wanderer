// ================================================================ lake
#pragma kernel gen_waves
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);      // tileable spectrum: xy gradient, z height
    vec2 uv = (vec2(id) + .5) / float(U_outSize.x); vec3 s = vec3(0);
    for (int i = 0; i < 90; i++) { vec4 h = hashCell(ivec2(i, 1), 91u); float a = (h.x - .5) * 2.6 + .5; float f = 2.0 + 30.0 * h.y * h.y; vec2 k = round(vec2(cos(a), sin(a)) * f); float kl = max(length(k), 1.0); float am = 0.055 / pow(kl, 1.15); float ph = dot(uv, k) * 2.0 * PI + h.z * 6.28; s += vec3(k / kl * cos(ph) * am * kl, sin(ph) * am); }
    o = vec4(s, 0);
}
#pragma end
struct WatOut { vec4 pos; vec3 wp; vec4 cur, prev; };
// WatOut: from the vertex to the fragment shader
VARYING vec3 WatOut_wp;
VARYING vec4 WatOut_cur;
VARYING vec4 WatOut_prev;
#ifdef VERTEX_SHADER
void sendWatOut(WatOut o) { place(o.pos); WatOut_wp = o.wp; WatOut_cur = o.cur; WatOut_prev = o.prev; }
#else
WatOut receiveWatOut() { WatOut o; o.pos = gl_FragCoord; o.wp = WatOut_wp; o.cur = WatOut_cur; o.prev = WatOut_prev; return o; }
#endif
#pragma vertex water_vs
WatOut water_vs() {
    uint vid = uint(gl_VertexID);
    const vec2 q6[6] = vec2[6]( vec2(-1, -1), vec2(1, -1), vec2(1, 1), vec2(-1, -1), vec2(1, 1), vec2(-1, 1) ); vec2 p = vec2(50, -45) + q6[vid] * vec2(330, 230); WatOut o; o.wp = vec3(p.x, WATER_LEVEL, p.y); o.pos = u.viewProj * vec4(o.wp, 1); o.cur = u.viewProjNJ * vec4(o.wp, 1); o.prev = u.prevViewProjNJ * vec4(o.wp, 1); return o;
}
void main() { sendWatOut(water_vs()); }
#pragma end
struct WatFrag { vec4 c; vec2 m; };
// WatFrag: the render targets
#ifdef FRAGMENT_SHADER
layout(location = 0) out vec4 WatFrag_c;
layout(location = 1) out vec2 WatFrag_m;
void writeWatFrag(WatFrag o) { WatFrag_c = o.c; WatFrag_m = o.m; }
#endif
#pragma fragment water_fs
uniform sampler2D U_sh;
uniform sampler2D U_Scene;  // sLin
uniform sampler2D U_D;  // sNear
uniform sampler2D U_W;  // sLinRep
uniform sampler2D U_Sky;  // sLin
uniform sampler2D U_Cl;  // sLinRepU
uniform sampler2D U_SH;  // sLin
uniform sampler2D U_noise;  // sLinRep
uniform sampler2DArray U_SM;  // sNear
uniform sampler2DArrayShadow U_SM_c;
WatFrag water_fs(WatOut in_) {
    vec3 P = in_.wp; float t = u.camPos.w; vec3 V = normalize(u.camPos.xyz - P); float dist = distance(u.camPos.xyz, P); vec2 uv = in_.pos.xy * u.renderSize.zw;
    float gust = smoothstep(.35, .7, texture(U_noise, (P.xz - u.wind.xy * 6.0 * t) / 130.0).x); vec2 wd = u.wind.xy;
    vec2 g = texture(U_W, (P.xz + wd * 0.9 * t) / 23.0).xy * 0.50 + texture(U_W, (vec2(P.z, -P.x) + wd * 0.5 * t) / 9.1).xy * 0.42 + texture(U_W, (P.xz * vec2(.8, 1) - wd.yx * 0.35 * t) / 3.3).xy * 0.34 * smoothstep(70.0, 5.0, dist);
    g *= (0.11 + 0.22 * gust) * u.wind.z;
    vec2 dp = P.xz - u.player.xz; float pr = length(dp); if (pr < 5.0 && u.player.y < WATER_LEVEL + 0.1) g += dp / max(pr, .1) * sin(pr * 9.0 - t * 9.0) * 0.10 * exp(-pr * 0.9);
    if (u.weather.x > 0.01) g += rainRipple(P.xz, t, u.weather.x) * 1.3 * smoothstep(45.0, 8.0, dist);
    vec3 N = normalize(vec3(-g.x, 1, -g.y)); float grz = saturate(dot(V, vec3(0, 1, 0)));
    vec3 Nr = normalize(mix(N, vec3(0, 1, 0), smoothstep(0.12, 0.0, grz) * 0.55));
    // refraction
    float zS = linDepth(textureLod(U_D, uv, 0.0).x), zW = in_.pos.w; zW = linDepth(in_.pos.z); float thick = max(zS - zW, 0.0); vec2 ruv = uv + N.xz * vec2(1, -1) * 0.06 * saturate(thick) / (1.0 + zW * 0.06); float zR = linDepth(textureLod(U_D, ruv, 0.0).x); if (zR < zW) { ruv = uv; zR = zS; }
    vec3 bed = worldFromDepth(ruv, textureLod(U_D, ruv, 0.0).x); float depthV = max(WATER_LEVEL - bed.y, 0.0), path = min(distance(bed, P), 60.0) + depthV; vec3 ab = exp(-path * vec3(.50, .20, .17)); float sun = terrainSun(P, U_SH) * cloudShadow(P, U_noise); sun *= shadowSoft(P, vec3(0, 1, 0), ign(in_.pos.xy, u.params.x), U_SM, U_SM_c);
    float ca = 1.0; if (depthV < 2.5) { vec2 cq = bed.xz; float c1 = texture(U_W, (cq + wd * t * .6) / 5.0).z, c2 = texture(U_W, (cq.yx - wd * t * .5) / 4.1 + .4).z; ca = 1.0 + 1.6 * pow(saturate(1.0 - abs(c1 + c2) * 14.0), 3.0) * exp(-depthV * .8) * sun; }
    vec3 scat = (shIrradiance(U_sh, vec3(0, 1, 0)) * 0.30 + u.sunColor.rgb * sun * u.sunDir.y * 0.4) * vec3(.018, .050, .046); vec3 refr = textureLod(U_Scene, ruv, 0.0).rgb * ab * ca + scat * (1.0 - ab);
    // reflection: screen-space march, sky as fallback
    vec3 R = reflect(-V, Nr); R.y = max(R.y, 0.004); R = normalize(R); vec3 refl = skyHaze(skyWithClouds(R, U_Sky, U_Cl, false), R, U_sh); float rnd = ign(in_.pos.xy, u.params.x); float hit_ = 0.0; vec2 huv = vec2(0); float prevT = 0.0, tt = 0.25 + dist * .004; const int NS = 40;
    for (int i = 0; i < NS; i++) {
        float s = tt * (1.0 + 0.16 * rnd); vec4 c = u.viewProj * vec4(P + R * s, 1); if (c.w < 0.1) break; vec2 q = c.xy / c.w * vec2(.5, -.5) + .5; if (any(lessThan(q, vec2(0))) || any(greaterThan(q, vec2(1)))) break; float sd = linDepth(textureLod(U_D, q, 0.0).x); float dz = c.w - sd;
        if (dz > 0.0) { float a = prevT, b = s; for (int k = 0; k < 6; k++) { float m = (a + b) * .5; vec4 e = u.viewProj * vec4(P + R * m, 1); vec2 w = e.xy / e.w * vec2(.5, -.5) + .5; if (e.w > linDepth(textureLod(U_D, w, 0.0).x)) b = m; else a = m; }
            vec4 e = u.viewProj * vec4(P + R * b, 1); huv = e.xy / e.w * vec2(.5, -.5) + .5; float ds = e.w - linDepth(textureLod(U_D, huv, 0.0).x); if (ds < 0.6 + b * 0.12) { vec2 ed = smoothstep(0.0, 0.06, huv) * smoothstep(1.0, 0.94, huv); hit_ = ed.x * ed.y; break; } }
        prevT = s; tt = tt * 1.17 + 0.12; }
    if (hit_ > 0.0) { float hd = textureLod(U_D, huv, 0.0).x; vec3 hp = worldFromDepth(huv, hd); vec3 rc = min(textureLod(U_Scene, huv, 0.0).rgb, 30.0); refl = mix(refl, applyFar(rc, hp, U_Sky, U_sh), hit_); }
    float F = 0.02 + 0.98 * pow(1.0 - saturate(dot(V, Nr)), 5.0); vec3 Hh = normalize(V + u.sunDir.xyz); float a = 0.0075 + 0.02 * saturate(dist / 120.0); float nl = saturate(dot(N, u.sunDir.xyz));
    vec3 spec = u.sunColor.rgb * sun * nl * min(D_GGX(saturate(dot(N, Hh)), a * 2.2) * V_Smith(saturate(dot(N, V)) + .01, nl, a) * (0.02 + 0.98 * pow(1.0 - saturate(dot(V, Hh)), 5.0)), 14.0);
    if (u.counts.z == 0u) spec *= 1.0 - 0.93 * smoothstep(.25, .85, u.weather2.x);          // no glitter path under a closed deck
    vec3 c = mix(refr, refl, F) + spec;
    // foam lapping at the shore, fading into the bed
    float fn = texture(U_noise, P.xz / 2.3 + t * .02).z * .6 + texture(U_noise, P.xz / 6.0 - t * .015).y * .5; float lap = 0.06 + 0.05 * sin(t * 0.9 + texture(U_noise, P.xz / 30.0).x * 14.0); float foam = smoothstep(lap + .07, lap, depthV) * smoothstep(.42, .68, fn) * 0.55;
    c = mix(c, (shIrradiance(U_sh, vec3(0, 1, 0)) + u.sunColor.rgb * sun * max(u.sunDir.y, .1)) * .22, foam); c = mix(textureLod(U_Scene, uv, 0.0).rgb, c, smoothstep(0.0, 0.05, thick));
    WatFrag o; o.c = vec4(min(c, 600.0), 1); o.m = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeWatFrag(water_fs(receiveWatOut())); }
#pragma end
