// ================================================================ sun visibility
const vec2 VOGEL[12] = vec2[12]( vec2(.204,0), vec2(-.261,.239), vec2(.040,-.455), vec2(.329,.429), vec2(-.603,-.107), vec2(.571,-.363), vec2(-.189,.711), vec2(-.378,-.695), vec2(.784,.302), vec2(-.806,.331), vec2(.350,-.869), vec2(.331,.926) );
int cascadeFor(vec3 p, vec3 off, inout vec3 sp) {
    for (int i = 0; i < 4; i++) { vec4 q = u.cascadeVP[i] * vec4(p + off * u.cascadeTexel[i], 1); sp = vec3(q.x * .5 + .5, .5 - q.y * .5, q.z); if (all(lessThan(abs(q.xy), vec2(0.97))) && q.z > 0.0 && q.z < 1.0) return i; }
    return -1;
}
float cloudShadow(vec3 p, sampler2D noise) {
    if ((u.counts.z) != 0u) return 1.0;
    vec2 q = p.xz - u.sunDir.xz / max(u.sunDir.y, .08) * (p.y * 0.5); float n = textureLod(noise, (q + vec2(5, 2) * u.camPos.w) / 1500.0, 0.0).x; return mix(mix(0.45, 1.0, smoothstep(0.33, 0.50, n)), 1.0, saturate(u.weather2.x * 1.4));
}
float terrainSun(vec3 p, sampler2D SH) { if ((u.counts.z) != 0u) return 1.0; float h = floatTap(SH, worldToUV(p.xz)); return smoothstep(-2.5, 3.5, p.y - h); }
float shadowHard(vec3 p, sampler2DArray S, sampler2DArrayShadow S_c) { vec3 sp; int c = cascadeFor(p, vec3(0), sp); if (c < 0) return 1.0; return texture(S_c, vec4(sp.xy, float(c), sp.z + 0.0004)); }
float shadowSoft(vec3 p, vec3 N, float rnd, sampler2DArray S, sampler2DArrayShadow S_c) {
    vec3 sp; float ndl = saturate(dot(N, u.sunDir.xyz)); int c = cascadeFor(p, N * (1.2 + 1.6 * (1.0 - ndl)), sp); if (c < 0) return 1.0;
    float ca = cos(rnd * 6.283), sa = sin(rnd * 6.283); mat2 R = mat2(vec2(ca, sa), vec2(-sa, ca)); float tx = 1.0 / float(textureSize(S, 0).x); float world = u.cascadeTexel[c];
    // blocker search: contact-hardening penumbra from the solar disk (slightly exaggerated)
    float sr = clamp(0.35 / world, 2.0, 14.0) * tx; float bd = 0.0, bn = 0.0; float zr = 1.0 / length(vec3(u.cascadeVP[c][0][2], u.cascadeVP[c][1][2], u.cascadeVP[c][2][2]));
    for (int i = 0; i < 6; i++) { float d = textureLod(S, vec3(sp.xy + R * VOGEL[i * 2] * sr, float(c)), 0.0).x; if (d > sp.z + 0.0002) { bd += d; bn++; } }
    if (bn < 0.5) return 1.0;
    float pen = (bd / bn - sp.z) * zr * 0.022; float r = clamp(pen / world, 1.1, 14.0) * tx; float s = 0.0;
    for (int i = 0; i < 12; i++) s += texture(S_c, vec4(sp.xy + R * VOGEL[i] * r, float(c), sp.z + 0.0001));
    return s / 12.0;
}

// ================================================================ screen-space ambient occlusion (GTAO style horizon search, half resolution)
#pragma kernel ssao
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_D;  // sNear
uniform sampler2D U_Nt;  // sNear
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / vec2(uint(U_outSize.x), uint(U_outSize.y)); float d = textureLod(U_D, uv, 0.0).x; if (d <= 0.0) { o = vec4(1, 0, 0, 0); return; }
    vec3 P = worldFromDepth(uv, d); vec3 N = octDec(textureLod(U_Nt, uv, 0.0).xy); float z = linDepth(d); vec3 V = normalize(u.camPos.xyz - P); P += N * z * 0.0015;
    float rad = 1.15 + z * 0.03; vec2 rs = rad / z / vec2(length(u.camRight.xyz), length(u.camUp.xyz)) * 0.5; rs = min(rs, 0.16); float rnd = ign(vec2(id), u.params.x), rnd2 = fract(rnd * 7.13 + 0.37); float occ = 0.0;
    // The horizon in each direction rises towards what a sample finds and sinks again when the ones beyond it find less: what is solid shades fully,
    // while a small thing hanging in front of a wall, which a few samples hit or miss by chance, no longer makes the wall behind it boil
    // Close to the camera, a face under the brim of a hat, chance would still show as flicker: more samples there, always at the same distances;
    // each then moves the horizon less, so that it shades as much as the few do
    bool near = z < 4.0; int DIRS = near ? 8 : 3, STEPS = near ? 8 : 4; vec2 follow = near ? vec2(.33, .225) : vec2(.55, .4); if (near) rnd2 = 0.45;
    for (int i = 0; i < DIRS; i++) { float a = (float(i) + rnd) * PI / float(DIRS); vec2 dir = vec2(cos(a), sin(a)) * rs;
        for (int s = -1; s <= 1; s += 2) { float best = 0.0;
            for (int k = 0; k < STEPS; k++) { float t = (float(k) + rnd2 * .9 + .1) / float(STEPS); t *= t; vec2 q = uv + dir * t * float(s); if (any(lessThan(q, vec2(0))) || any(greaterThan(q, vec2(1)))) break; float dd = textureLod(U_D, q, 0.0).x; if (dd <= 0.0) continue; vec3 v = worldFromDepth(q, dd) - P; float l = length(v); float h = dot(v / max(l, 1e-4), N); h *= saturate(1.0 - l / rad); best = mix(best, max(h, 0.0), h > best ? follow.x : follow.y); }
            occ += best; } }
    occ /= float(DIRS * 2); o = vec4(saturate(1.0 - occ * 2.9), z, 0, 0);
}
#pragma end

float D_GGX(float nh, float a) { float a2 = a * a, f = (nh * a2 - nh) * nh + 1.0; return a2 / (PI * f * f + 1e-7); }
float V_Smith(float nv, float nl, float a) { float a2 = a * a; return 0.5 / (nl * sqrt(nv * nv * (1.0 - a2) + a2) + nv * sqrt(nl * nl * (1.0 - a2) + a2) + 1e-5); }
/** How deep under the trees a point is, 0..1: the shade map that placement paints under each crown (treeT.x), only below the crowns */
float underCanopy(vec3 p, sampler2D treeT, sampler2D H) { return textureLod(treeT, worldToUV(p.xz), 0.0).x * (1.0 - smoothstep(4.5, 15.0, p.y - heightAt(H, p.xz))); }

#pragma kernel lighting
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_D;  // sNear
uniform sampler2D U_G0;
uniform sampler2D U_G1;
uniform sampler2D U_G2;
uniform sampler2D U_AO;
uniform sampler2DArray U_SM;  // sNear
uniform sampler2DArrayShadow U_SM_c;
uniform sampler2D U_SH;  // sLin
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_Sky;  // sLin
uniform sampler2D U_Cl;  // sLinRepU
uniform sampler2D U_sh;
uniform sampler2D U_treeT;  // sLin
uniform sampler2D U_H;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    float d = texelFetch(U_D, ivec2(id), 0).x; if (d <= 0.0) { o = vec4(0); return; }
    vec2 uv = (vec2(id) + 0.5) * u.renderSize.zw; vec3 P = worldFromDepth(uv, d); float z = linDepth(d);
    vec4 g0 = texelFetch(U_G0, ivec2(id), 0), g2 = texelFetch(U_G2, ivec2(id), 0); vec3 N = octDec(texelFetch(U_G1, ivec2(id), 0).xy), alb = sq(g0.rgb); float rough = max(g2.r, 0.06), tr = g2.g; float metal = g2.b <= 0.5 ? g2.b * 2.0 : 0.0, emi = g2.b > 0.5 ? (g2.b - .5) * 2.0 : 0.0;
    vec3 V = normalize(u.camPos.xyz - P), L = u.sunDir.xyz, H = normalize(V + L); float rnd = ign(vec2(id), u.params.x);
    // depth-aware AO upsample
    float ao = 0.0, aw = 0.0; vec2 hs = vec2(uint(textureSize(U_AO, 0).x), uint(textureSize(U_AO, 0).y)); vec2 hp = uv * hs - 0.5; ivec2 hb = ivec2(floor(hp));
    for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) { ivec2 q = clamp(hb + ivec2(x, y), ivec2(0), ivec2(hs) - 1); vec2 a = texelFetch(U_AO, ivec2(uvec2(q)), 0).xy; float w = exp(-abs(a.y - z) / z * 40.0) * exp(-0.35 * length_squared(vec2(q) - hp)) + 1e-5; ao += a.x * w; aw += w; }
    ao = ao / aw; float aoT = min(ao, g0.a * 0.5 + ao * 0.5) * mix(1.0, g0.a, 0.75);
    vec3 aoC = max(vec3(aoT), ((aoT * (2.0404 * alb - .3324) + (-4.7951 * alb + .6417)) * aoT + (2.7552 * alb + .6903)) * aoT);   // multi-bounce tint

    float sun = terrainSun(P, U_SH) * cloudShadow(P, U_noise);
    if (sun > 0.001 && z < 420.0) sun *= mix(shadowSoft(P, tr > 0.3 ? L * 0.7 : N, rnd, U_SM, U_SM_c), 1.0, smoothstep(250.0, 330.0, z));
    // screen-space contact shadows: the only shadows grass blades cast
    if (sun > 0.001 && z < 160.0) {
        float len = 0.22 + z * 0.018; vec3 ro = P + N * (0.004 + z * 0.0012); float st = 1.0; float thick = 0.10 + z * 0.012; const int NS = 12;
        for (int i = 0; i < NS; i++) { float t = (float(i) + rnd) / float(NS); vec3 q = ro + L * len * t * (0.35 + .65 * t); vec4 c = u.viewProj * vec4(q, 1); if (c.w <= 0.0) break; vec2 s = c.xy / c.w * vec2(.5, -.5) + .5; if (any(lessThan(s, vec2(0))) || any(greaterThan(s, vec2(1)))) break; float sd = textureLod(U_D, s, 0.0).x; float dz = c.w - linDepth(sd); if (dz > 0.004 + z * 0.0006 && dz < thick) { st = 0.12 + 0.3 * t; break; } }
        sun *= mix(st, 1.0, smoothstep(110.0, 160.0, z)); }
    float nl = saturate(dot(N, L)), nv = abs(dot(N, V)) + 1e-4, nh = saturate(dot(N, H)), vh = saturate(dot(V, H)); vec3 F0 = mix(vec3(0.08 * g2.a), alb, metal); float a = rough * rough; float f90 = mix(1.0, 0.10, saturate(tr * 4.0 + (0.5 - g2.a) * 4.0)); vec3 F = F0 + (max(vec3(f90), F0) - F0) * pow(1.0 - vh, 5.0); vec3 dif = alb * (1.0 - metal);
    // at night the eye adapts and moonlight filters through the canopy: shadows and occlusion are softer (not indoors)
    float sky = u.counts.w > 0u ? shelter(P + N * .22).y : 1.0, ng = u.skySun.w * sky;
    sun = max(sun, 0.32 * ng * terrainSun(P, U_SH)); aoC = mix(aoC * mix(vec3(1), aoC, .35), sqrt(aoC), 0.7 * ng);
    vec3 sunL = u.sunColor.rgb * sun; bool skinM = isSkin(g2.a);
    // skin: light scatters under it, so it wraps a little past where the surface turns from the sun, and the edge of the shade glows red
    const vec3 WRAP = vec3(.20, .12, .09); vec3 nlD = skinM ? saturate((dot(N, L) + WRAP) / (1.0 + WRAP)) : vec3(nl);
    vec3 c = sunL * (nlD * dif / PI * (1.0 - F) + nl * F * D_GGX(nh, a) * V_Smith(nv, nl, a));
    // woven cloth: loose fibres stand out from it and catch the light where it is seen at a slant, so its edges are soft and light, never shiny
    bool cloth = isCloth(g2.a); vec3 fuzz = cloth ? mix(alb, vec3(luma(alb)), .4) * .7 + .035 : vec3(0);
    if (cloth) c += sunL * nl * fuzz * (4.2 * pow(max(1.0 - nh * nh, 1e-4), 1.1) / (2.0 * PI)) / (4.0 * (nl + nv - nl * nv) + .05);
    if (tr > 0.01) {                                        // light through leaves, blades and petals
        float back = saturate(dot(-N, L)) * 0.55 + 0.28; float vl = pow(saturate(dot(-V, L)), 5.0); vec3 tc = skinM ? dif * vec3(.62, .30, .22) : pow(max(dif, 1e-4), vec3(0.82, 0.88, 1.0)) * vec3(1.28, 1.12, 0.62);
        c += sunL * tc * tr * (back * 0.55 + vl * 1.45) / PI * mix(0.45, 1.0, g0.a); }
    // ambient: sky SH plus sun-lit ground bounce
    vec3 nA = normalize(mix(N, vec3(0, 1, 0), tr * 0.25)); vec3 irr = shIrradiance(U_sh, nA); if (tr > 0.01) irr = mix(irr, shIrradiance(U_sh, -nA), tr * 0.3);
    if (u.flash.w > 0.001) irr += u.flashCol.rgb * (0.22 + 0.12 * nA.y);
    // under a dense canopy little of the sky gets through: the forest floor, trunks and undergrowth are dark, and where the sun finds a gap
    // it stands out, as shafts and bright patches
    float canopy = underCanopy(P, U_treeT, U_H);
    irr *= mix(1.0, 0.36, canopy);
    c += dif / PI * irr * aoC * 1.35 * sky; if (cloth) c += fuzz * irr / PI * pow(1.0 - min(nv, 1.0), 3.0) * 1.6 * aoT * sky;             // indoors (sky < 1), only what comes in through the door
    vec3 R = reflect(-V, N); float hor = saturate(1.0 + R.y * 1.6); vec3 spec = mix(skyWithClouds(vec3(R.x, abs(R.y) * .9 + .04, R.z), U_Sky, U_Cl, false), shIrradiance(U_sh, R) / PI, smoothstep(0.12, 0.6, rough)) * hor;
    // puddles and wet ground mirror what stands behind them, not only the sky: a short march on the screen finds it, and it is lit roughly anew
    float mirror = u.weather.w * smoothstep(0.45, 0.2, rough) * smoothstep(0.6, 0.9, N.y) * (1.0 - metal) * smoothstep(160.0, 110.0, z);
    if (mirror > 0.01) { vec3 Rm = normalize(vec3(R.x, max(R.y, 0.015), R.z)); float tt = 0.15 + z * 0.01; const int MS = 22;
        for (int i = 0; i < MS; i++) { float s = tt * (1.0 + 0.28 * rnd); vec4 q = u.viewProj * vec4(P + N * 0.02 + Rm * s, 1); if (q.w < 0.1) break; vec2 h = q.xy / q.w * vec2(.5, -.5) + .5; if (any(lessThan(h, vec2(0))) || any(greaterThan(h, vec2(1)))) break;
            float sd = textureLod(U_D, h, 0.0).x, dz = q.w - linDepth(sd);
            if (sd > 0.0 && dz > 0.02 && dz < 0.5 + s * 0.35) { ivec2 hi = ivec2(h * u.renderSize.xy); vec3 ha = sq(texelFetch(U_G0, hi, 0).rgb), hn = octDec(texelFetch(U_G1, hi, 0).xy); vec2 ed = smoothstep(0.0, 0.06, h) * smoothstep(1.0, 0.94, h);
                vec3 seen = ha / PI * (shIrradiance(U_sh, hn) * 0.8 + u.sunColor.rgb * terrainSun(P, U_SH) * (saturate(dot(hn, L)) * 0.5 + 0.12)); spec = mix(spec, seen, mirror * ed.x * ed.y); break; }
            tt = tt * 1.3 + 0.1; } }
    vec3 ks = F0 + (max(vec3(1.0 - rough) * f90, F0) - F0) * pow(1.0 - nv, 5.0); vec2 ab = vec2(-1.04, 1.04) * (min(sq(1.0 - rough), exp2(-9.28 * nv)) * (1.0 - rough) + rough * 0.0 + (0.0425 - 0.0275 * rough)) + vec2(1.0 - rough * .5, 0) ; c += spec * ks * aoT * saturate(1.15 - 0.65 * rough) * sky * mix(1.0, 0.5, canopy);
    if (sky < .999 && u.counts.w > 0u && u.skySun.w < .99) { vec3 mirrored, day = windowLight(P + N * .05, N, R, rough, mirrored);
        c += dif / PI * day * aoC * 1.6 + mirrored * (F0 + .25 * pow(1.0 - nv, 4.0)) * (1.0 - .6 * rough) * aoT; if (cloth) c += fuzz * day / PI * pow(1.0 - min(nv, 1.0), 3.0) * 1.6 * aoT; }
    // lamps: the falloff is soft near the flame, so a lamp can light far without burning out close by
    // the lamp that lights a point the most also casts a short shadow there, traced on the screen: grass, posts and feet stand in its light
    vec3 best = vec3(0), bestL = vec3(0); float bestY = 0.0, bestD = 0.0;
    for (uint i = 0u; i < u.counts.x; i++) { vec3 l = u.lightPos[i].xyz - P; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 > r * r) continue; float at = sq(saturate(1.0 - sq(d2 / (r * r)))) / (d2 + 0.7); l = normalize(l); vec3 h = normalize(l + V); float k = saturate(dot(N, l)); at *= lampOpen(i, l.y);
        vec3 add = u.lightCol[i].rgb * at * (k * (dif / PI + F0 * D_GGX(saturate(dot(N, h)), a) * 0.25) + dif * (tr * 0.12 + .022)) * mix(1.0, aoT, .65);      // a little comes back from the ground and the things around
        c += add; float y = luma(u.lightCol[i].rgb) * at; if (y > bestY) { bestY = y; best = add; bestL = l; bestD = sqrt(d2); } }
    if (bestY > 0.03 && z < 45.0 && (u.skySun.w > 0.05 || sky < 0.9)) {
        float len = min(1.3, bestD * 0.6), thick = 0.12 + z * 0.012, st = 1.0; vec3 ro = P + N * (0.01 + z * 0.0015); const int LS = 8;
        for (int i = 0; i < LS; i++) { float t = (float(i) + rnd) / float(LS); vec4 q = u.viewProj * vec4(ro + bestL * len * t * (.3 + .7 * t), 1); if (q.w <= 0.0) break; vec2 s = q.xy / q.w * vec2(.5, -.5) + .5; if (any(lessThan(s, vec2(0))) || any(greaterThan(s, vec2(1)))) break;
            float dz = q.w - linDepth(textureLod(U_D, s, 0.0).x); if (dz > 0.012 + z * 0.001 && dz < thick) { st = 0.25 + 0.5 * t; break; } }
        c -= best * (1.0 - mix(st, 1.0, smoothstep(30.0, 45.0, z))); }
    // the eye never sees nothing: a faint cool light everywhere, even under storm clouds, and more in the forest. It is there as soon as the sun is
    // down: at dusk and dawn neither sun nor moon gives any light, and under the trees all would be black
    float dim = max(u.skySun.w, smoothstep(0.05, -0.04, u.skySun.y));
    c += dif / PI * vec3(.50, .60, .85) * 0.15 * dim * mix(1.0, 2.2, canopy) * mix(vec3(0.6), vec3(1.0), aoC) * mix(0.12, 1.0, sky);
    c += alb * emi * u.moon.w;
    o = vec4(min(c, 600.0), 1);
}
#pragma end

// ================================================================ froxel volumetrics
float froxelZ(float s) { return 0.4 * pow(FROXEL_FAR / 0.4, s); }
float froxelS(float z) { return saturate(log(max(z, 0.4) / 0.4) / log(FROXEL_FAR / 0.4)); }
float fogDensity(vec3 p, sampler3D N3) {
    float n = textureLod(N3, (p + vec3(u.wind.x, 0.05, u.wind.y) * 1.3 * u.camPos.w) / vec3(95, 42, 95), 0.0).x; float n2 = textureLod(N3, (p + vec3(u.wind.x, 0, u.wind.y) * 2.1 * u.camPos.w) / vec3(31, 17, 31), 0.0).y;
    float low = exp(-max(p.y - 1.0, 0.0) / 7.5), hi = exp(-max(p.y, 0.0) / 85.0); float m = smoothstep(0.15, 0.85, n * .7 + n2 * .45), mist = (u.weather.y - 1.0) * exp(-max(p.y - 1.0 - 10.0 * n2 * m, 0.0) / 7.0);      // sunrise mist lies in the valley in banks, treetops and hills stand out of it
    // a low sun lights up a thin haze, which glows towards it (the phase function's forward lobe); at night fog gathers on the ground
    float gold = smoothstep(0.3, 0.03, u.skySun.y) * (1.0 - u.skySun.w) * (1.0 - 0.7 * u.weather2.x), dusk = exp(-max(p.y - 1.0, 0.0) / 30.0);
    return u.post.z * (0.00042 * hi + 0.0034 * low * m + 0.0042 * mist * mix(0.12, 1.0, m) + 0.0004 * gold * dusk + 0.007 * u.skySun.w * low * m);
}
vec3 fogAmbient(sampler2D sh) { return texelFetch(sh, ivec2(0, 0), 0).rgb * 0.282095 * 1.15; }
/** How closed the cloud deck is: 0 open sky, 1 overcast */
float deckClosed() { return smoothstep(0.3, 0.9, u.weather2.x); }
/** The light of the cloud deck over the horizon towards d, broadly (sky_sh). Under a closed deck this, not the clear sky above it or the mean of
 *  the whole dome, is what the distance fades into: otherwise far mountains shine brighter than the clouds behind them */
vec3 deckLight(vec3 d, sampler2D sh) {
    vec3 m = texelFetch(sh, ivec2(9, 0), 0).rgb; vec2 h = d.xz / max(length(d.xz), 1e-3);
    return max(m + 2.0 * (texelFetch(sh, ivec2(10, 0), 0).rgb * h.x + texelFetch(sh, ivec2(11, 0), 0).rgb * h.y), m * 0.3) * (1.0 - 0.45 * u.skySun.w);
}
vec3 precipHaze(vec3 deck, sampler2D sh) { return mix(fogAmbient(sh) * 0.92, deck, deckClosed()) + u.flashCol.rgb * 0.05; }
/** Rain between here and there, per metre */
float rainVeil() { return u.weather.x * 0.0009; }
#pragma kernel froxel_inject
layout(location = 0) out vec4 o[FOG_GROUP];      // slices U_slice and on
uniform int U_slice;
uniform sampler3D U_hist;  // sLin
uniform sampler2DArray U_SM;
uniform sampler2DArrayShadow U_SM_c;
uniform sampler2D U_SH;  // sLin
uniform sampler2D U_noise;  // sLinRep
uniform sampler3D U_N3;  // sLinRep
uniform sampler2D U_sh;
uniform sampler2D U_treeT;  // sLin
uniform sampler2D U_H;  // sLin
// the light scattered in one cell, and its density
vec4 inject(int slice) {
    uvec3 id = uvec3(uvec2(gl_FragCoord.xy), uint(slice));
    float fr = fmod(u.params.x, 16.0); float j = fract(ign(vec2(id.xy), 0.0) + fr * 0.61803); vec3 dim = vec3(FROXEL_W, FROXEL_H, FROXEL_D);
    vec2 uv = (vec2(id.xy) + 0.5 + (vec2(fract(fr * .7549), fract(fr * .5698)) - .5) * 0.9) / dim.xy; float z = froxelZ((float(id.z) + j) / dim.z);
    vec3 dir = u.camFwd.xyz + u.camRight.xyz * (uv.x * 2.0 - 1.0) + u.camUp.xyz * (1.0 - uv.y * 2.0); vec3 p = u.camPos.xyz + dir * z; float den = fogDensity(p, U_N3);
    // a faint haze under the trees, for the sun coming through gaps in the canopy to show as shafts
    den += 0.0032 * u.post.z * underCanopy(p, U_treeT, U_H);
    // the air close by is clear and the distance keeps its haze: near things stay crisp and deep instead of milky
    den *= mix(0.25, 1.0, smoothstep(4.0, 55.0, z));
    float vis = terrainSun(p, U_SH); if (vis > 0.01) vis *= shadowHard(p, U_SM, U_SM_c) * mix(1.0, cloudShadow(p, U_noise), .7); float c = dot(normalize(dir), u.sunDir.xyz); float ph = mix(hg(c, 0.76), hg(c, 0.15), 0.45);
    vec3 S = (u.sunColor.rgb * vis * ph + fogAmbient(U_sh)) * den;
    // at night the air near the ground is damp and drifts in wisps, even close by, where only the lamps show it
    float damp_ = 0.0; if (u.skySun.w > .02) { float g = p.y - heightAt(U_H, p.xz); vec3 q = p * vec3(.16, .34, .16) + vec3(u.wind.x, -.12, u.wind.y) * u.camPos.w * .10;
        damp_ = .030 * u.post.z * u.skySun.w * exp(-max(g, 0.0) / 3.2) * smoothstep(.35, .75, textureLod(U_N3, q / 3.0, 0.0).x) * shelter(p).y; den += damp_ * .35; }
    for (uint i = 0u; i < u.counts.x; i++) { vec3 l = u.lightPos[i].xyz - p; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 < r * r) S += u.lightCol[i].rgb * sq(saturate(1.0 - d2 / (r * r))) / (d2 + .4) * (den * mix(0.25, 0.8, u.skySun.w) + damp_) * lampOpen(i, l.y / max(sqrt(d2), .01)); }      // lamps glow in the night fog
    vec4 cur = vec4(S, den);
    // reproject at the froxel centre
    float zc = froxelZ((float(id.z) + 0.5) / dim.z); vec2 uc = (vec2(id.xy) + 0.5) / dim.xy; vec3 pc = u.camPos.xyz + (u.camFwd.xyz + u.camRight.xyz * (uc.x * 2.0 - 1.0) + u.camUp.xyz * (1.0 - uc.y * 2.0)) * zc; vec4 q = u.prevViewProjNJ * vec4(pc, 1);
    if (q.w > 0.3 && u.params.x > 1.0) { vec3 h = vec3(q.x / q.w * .5 + .5, .5 - q.y / q.w * .5, froxelS(q.w)); if (all(greaterThan(h, vec3(0))) && all(lessThan(h, vec3(1)))) cur = mix(cur, textureLod(U_hist, h, 0.0), 0.93); }
    return cur;
}
void main() {
    o[0] = inject(U_slice + 0); o[1] = inject(U_slice + 1); o[2] = inject(U_slice + 2); o[3] = inject(U_slice + 3);
#if FOG_GROUP == 8
    o[4] = inject(U_slice + 4); o[5] = inject(U_slice + 5); o[6] = inject(U_slice + 6); o[7] = inject(U_slice + 7);
#endif
}
#pragma end
// sums the scattered light and the transmittance of all cells up to each slice of the group
#pragma kernel froxel_integrate
layout(location = 0) out vec4 o[FOG_GROUP];      // slices U_slice and on
uniform int U_slice;
uniform sampler3D U_s;      // the cells
void main() {
    vec2 uv = gl_FragCoord.xy / vec2(FROXEL_W, FROXEL_H); float len = length(u.camFwd.xyz + u.camRight.xyz * (uv.x * 2.0 - 1.0) + u.camUp.xyz * (1.0 - uv.y * 2.0));
    vec4 r[FOG_GROUP]; vec3 L = vec3(0); float T = 1.0, pz = 0.0;
    for (int k = 0; k < U_slice + FOG_GROUP; k++) {
        float z = froxelZ(float(k + 1) / float(FROXEL_D)); vec4 c = texelFetch(U_s, ivec3(gl_FragCoord.xy, k), 0); float st = exp(-c.a * (z - pz) * len); pz = z;
        L += T * c.rgb * (1.0 - st) / max(c.a, 1e-7); T *= st; if (k >= U_slice) r[k - U_slice] = vec4(L, T);
    }
    o[0] = r[0]; o[1] = r[1]; o[2] = r[2]; o[3] = r[3];
#if FOG_GROUP == 8
    o[4] = r[4]; o[5] = r[5]; o[6] = r[6]; o[7] = r[7];
#endif
}
#pragma end
// distant haze beyond the froxel volume: blue extinction, sky-coloured in-scatter
vec3 applyFar(vec3 c, vec3 P, sampler2D Sky, sampler2D sh) {
    vec3 v = P - u.camPos.xyz; float dist = length(v); vec3 d = v / max(dist, 1e-3); float x = max(dist - FROXEL_FAR * 0.0, 0.0);
    float y0 = max(u.camPos.y, 0.0), y1 = max(P.y, 0.0); float H = 130.0; float dy = y1 - y0; float avg = abs(dy) > 1.0 ? H * (exp(-y0 / H) - exp(-y1 / H)) / dy : exp(-y0 / H); vec3 ext = (vec3(.00011, .00016, .00026) + 0.00022 * avg * u.post.z * (1.0 - 0.09 * (u.weather.y - 1.0))) * x; vec3 T = exp(-ext);
    vec3 in_ = skyLUT(Sky, normalize(vec3(d.x, max(d.y, 0.0) * 0.5 + 0.035, d.z)), u.skySun.xyz); in_ = mix(in_, fogAmbient(sh), 0.35);
    in_ *= mix(vec3(1), vec3(.80, .97, 1.24), min(.55 * u.look.w, 1.2) * smoothstep(-.02, .10, u.skySun.y) * (1.0 - .8 * smoothstep(.3, .95, dot(d, u.skySun.xyz))));      // distance is blue, but for where the sun stands
    float shut = deckClosed(); vec3 deck = shut > 0.0 ? deckLight(d, sh) : vec3(0); in_ = mix(in_, deck, shut); c = c * T + in_ * (1.0 - T);
    float pr = rainVeil(); if (pr > 0.0) { float k = exp(-pr * max(dist - 6.0, 0.0)); c = c * k + precipHaze(deck, sh) * (1.0 - k); } return c;
}
// Mist in the far valley, where the froxels do not reach: banks of it on the low ground, that treetops and hills stand out of. Around sunrise
// thick, at dusk a little
vec3 farMist(vec3 c, vec3 P, vec3 sunL, sampler2D sh, sampler2D noise) {
    float much = min((u.weather.y - 1.0) / 3.5, 2.5) * (1.0 - deckClosed()); const float TOP = 26.0; if (much < .02) return c;
    vec3 v = P - u.camPos.xyz; float dist = length(v), a = 180.0 / dist, b = 1.0; if (a >= 1.0) return c;
    if (abs(v.y) > .01) { float t0 = -u.camPos.y / v.y, t1 = (TOP - u.camPos.y) / v.y; a = max(a, min(t0, t1)); b = min(b, max(t0, t1)); } else if (u.camPos.y > TOP) return c;
    if (b <= a) return c; float tau = 0.0; const int N = 6;
    for (int i = 0; i < N; i++) {
        float t = mix(a, b, (float(i) + ign(gl_FragCoord.xy, u.params.x)) / float(N)); vec3 p = u.camPos.xyz + v * t; vec2 q = p.xz + u.wind.xy * u.camPos.w * .6;
        float n = textureLod(noise, q / 1450.0, 0.0).x * .6 + textureLod(noise, q / 390.0 + .37, 0.0).w * .4, bank = smoothstep(.47, .58, n);
        tau += bank * exp(-max(p.y - 2.0 - 9.0 * (n - .4) * 2.0, 0.0) / 5.0) * smoothstep(180.0, 480.0, t * dist);
    }
    float T = exp(-min(tau / float(N) * (b - a) * dist * .030 * much, 3.5)); vec3 d = v / dist; float ph = mix(hg(dot(d, u.sunDir.xyz), .6), hg(dot(d, u.sunDir.xyz), .1), .6);
    return mix(fogAmbient(sh) * 1.25 + sunL * ph * 1.3, c, T);
}
// clouds and sky seen through falling rain
vec3 skyHaze(vec3 c, vec3 d, sampler2D sh) { float pr = rainVeil(); if (pr <= 0.0) return c; float k = exp(-pr * min(420.0 / max(d.y, 0.03), 6000.0)); return c * k + precipHaze(deckLight(d, sh), sh) * (1.0 - k); }
#pragma kernel composite
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_Lit;
uniform sampler2D U_D;
uniform sampler3D U_Fx;  // sLin
uniform sampler2D U_Sky;  // sLin
uniform sampler2D U_Cl;  // sLinRepU
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_sh;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) * u.renderSize.zw; float d = texelFetch(U_D, ivec2(id), 0).x; vec3 c; float z = FROXEL_FAR;
    if (d <= 0.0) { vec3 rd = rayDir(uv); c = skyWithClouds(rd, U_Sky, U_Cl, true) * (1.0 - 0.45 * u.skySun.w); if (u.skySun.w > 0.01 && rd.y > 0.0) c += nightSky(rd, U_noise) * textureLod(U_Cl, cloudUV(rd), 0.0).a; c = skyHaze(c, rd, U_sh); } else { z = linDepth(d); vec3 P = worldFromDepth(uv, d); c = farMist(texelFetch(U_Lit, ivec2(id), 0).rgb, P, u.sunColor.rgb, U_sh, U_noise); c = applyFar(c, P, U_Sky, U_sh); }
    float rnd = ign(vec2(id), u.params.x + 3.0) - .5; vec3 fc = vec3(uv + vec2(rnd, fract(rnd * 17.3) - .5) * 0.9 / vec2(FROXEL_W, FROXEL_H), froxelS(z) - 0.5 / float(FROXEL_D)); vec4 f = textureLod(U_Fx, fc, 0.0); c = c * f.a + f.rgb; o = vec4(c, 1);
}
#pragma end
