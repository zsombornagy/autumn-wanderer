// ================================================================ physically based sky (Hillaire 2020 style LUTs). Units: km
const float RG = 6360.0, RT = 6460.0;
const vec3 RAY_S = vec3(5.802, 13.558, 33.1) * 1e-3;
const float MIE_S = 3.996e-3 * 1.6, MIE_A = 4.4e-3 * 1.6;
const vec3 OZO_A = vec3(0.650, 1.881, 0.085) * 1e-3;
const float SUN_E = 20.0;

struct Medium { vec3 rayS; float mieS; vec3 ext; };
Medium mediumAt(float h) {
    Medium m; float r = exp(-h / 8.0), mi = exp(-h / 1.2), oz = max(0.0, 1.0 - abs(h - 25.0) / 15.0);
    m.rayS = RAY_S * r; m.mieS = MIE_S * mi; m.ext = m.rayS + (MIE_S + MIE_A * 0.1) * mi + OZO_A * oz; return m;
}
float raySphere(vec3 o, vec3 d, float r) {   // nearest positive hit or -1
    float b = dot(o, d), c = dot(o, o) - r * r, D = b * b - c;
    if (D < 0.0) return -1.0; D = sqrt(D);
    return (-b - D > 0.0) ? -b - D : ((-b + D > 0.0) ? -b + D : -1.0);
}
vec2 transUV(float h, float mu) { return vec2(mu * 0.5 + 0.5, sqrt(saturate(h / (RT - RG)))); }
vec3 sunTrans(sampler2D T, vec3 p, vec3 sd) {
    float r = length(p); float mu = dot(p / r, sd);
    return textureLod(T, transUV(r - RG, mu), 0.0).rgb;
}
#pragma kernel atm_transmittance
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / vec2(uint(U_outSize.x), uint(U_outSize.y));
    float mu = uv.x * 2.0 - 1.0, h = uv.y * uv.y * (RT - RG);
    vec3 p = vec3(0, RG + h + 1e-3, 0), d = vec3(sqrt(1.0 - mu * mu), mu, 0);
    if (raySphere(p, d, RG) > 0.0 && mu < -0.0) { float soft = 0.0; o = vec4(soft); return; }
    float t = raySphere(p, d, RT), dt = t / 48.0; vec3 od = vec3(0);
    for (int i = 0; i < 48; i++) { vec3 q = p + d * (float(i) + 0.5) * dt; od += mediumAt(max(0.0, length(q) - RG)).ext * dt; }
    o = vec4(exp(-od), 1);
}
#pragma end
#pragma kernel atm_multiscatter
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_T;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / float(U_outSize.x);
    float mu = uv.x * 2.0 - 1.0, h = uv.y * (RT - RG);
    vec3 sd = vec3(sqrt(1.0 - mu * mu), mu, 0), p = vec3(0, RG + h + 1e-3, 0);
    vec3 L2 = vec3(0), f = vec3(0);
    for (int i = 0; i < 64; i++) {
        float z = 1.0 - 2.0 * (float(i) + 0.5) / 64.0, a = float(i) * 2.39996, s = sqrt(1.0 - z * z);
        vec3 d = vec3(cos(a) * s, z, sin(a) * s);
        float tg = raySphere(p, d, RG), t = tg > 0.0 ? tg : raySphere(p, d, RT), dt = t / 20.0; vec3 tr = vec3(1);
        for (int k = 0; k < 20; k++) {
            vec3 q = p + d * (float(k) + 0.5) * dt; Medium m = mediumAt(max(0.0, length(q) - RG));
            vec3 st = exp(-m.ext * dt), sc = m.rayS + m.mieS, in_ = (1.0 - st) / max(m.ext, 1e-7);
            f += tr * sc * in_; L2 += tr * sc * sunTrans(U_T, q, sd) * in_ / (4.0 * PI); tr *= st;
        }
        if (tg > 0.0) { vec3 q = p + d * tg; vec3 n = normalize(q); L2 += tr * sunTrans(U_T, q, sd) * saturate(dot(n, sd)) * 0.25 / PI; }
    }
    L2 /= 64.0; f /= 64.0;
    o = vec4(L2 / (1.0 - f), 1);
}
#pragma end
vec2 skyUV(vec3 d, vec3 sd) {
    float el = asin(clamp(d.y, -1.0, 1.0));
    float v = 0.5 + 0.5 * sign(el) * sqrt(abs(el) / (PI * 0.5));
    vec2 a = normalize(d.xz + 1e-6), b = normalize(sd.xz + 1e-6);
    float az = acos(clamp(dot(a, b), -1.0, 1.0));
    return vec2(sqrt(az / PI), v);
}
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * c, 1e-4), 1.5)); }
#pragma kernel atm_skyview
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_T;  // sLin
uniform sampler2D U_MS;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / vec2(uint(U_outSize.x), uint(U_outSize.y));
    float az = uv.x * uv.x * PI, e = uv.y * 2.0 - 1.0; float el = sign(e) * e * e * PI * 0.5;
    vec3 sd0 = u.skySun.xyz; vec3 sd = vec3(length(sd0.xz), sd0.y, 0), md = -sd; bool moonlit = u.moon.y > 0.001;      // sun and full moon share one vertical plane, so the table stays symmetric
    vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
    vec3 p = vec3(0, RG + 0.12, 0);
    float tg = raySphere(p, d, RG), t = tg > 0.0 ? tg : raySphere(p, d, RT);
    float c = dot(d, sd), pr = 3.0 / (16.0 * PI) * (1.0 + c * c), pm = mix(hg(c, 0.8), hg(c, 0.3), 0.35), pmM = mix(hg(-c, 0.8), hg(-c, 0.3), 0.35);
    vec3 L = vec3(0), tr = vec3(1); float prev = 0.0; const int N = 40;
    for (int i = 0; i < N; i++) {
        float x = (float(i) + 1.0) / float(N), tt = t * x * x, dt = tt - prev; vec3 q = p + d * (prev + dt * 0.5); prev = tt;
        float r = length(q), h = max(0.0, r - RG); Medium m = mediumAt(h);
        vec3 st = exp(-m.ext * dt); float mu = dot(q / r, sd);
        vec3 ms = textureLod(U_MS, vec2(mu * 0.5 + 0.5, h / (RT - RG)), 0.0).rgb;
        vec3 S = (sunTrans(U_T, q, sd) * (m.rayS * pr + m.mieS * pm) + ms * (m.rayS + m.mieS)) * SUN_E;
        if (moonlit) { vec3 mm = textureLod(U_MS, vec2(-mu * 0.5 + 0.5, h / (RT - RG)), 0.0).rgb; S += (sunTrans(U_T, q, md) * (m.rayS * pr + m.mieS * pmM) + mm * (m.rayS + m.mieS)) * u.moon.rgb; }
        L += tr * S * (1.0 - st) / max(m.ext, 1e-7); tr *= st;
    }
    L += vec3(.0011, .0019, .0034) * u.skySun.w * smoothstep(-0.2, 0.1, d.y);                  // airglow
    float ov = u.weather2.x; L = mix(L, luma(L) * vec3(.86, .95, 1.04) * mix(0.75, 0.50, u.weather.x), smoothstep(0.2, 0.95, ov) * 0.94);      // light below a closed cloud deck is grey
    o = vec4(L, 1);
}
#pragma end
vec3 skyLUT(sampler2D S, vec3 d, vec3 sd) { return textureLod(S, skyUV(d, sd), 0.0).rgb; }

// ================================================================ volumetric clouds, rendered into a panoramic map (1/16th of the texels every frame)
const float CLOUD_B = 1350.0, CLOUD_T = 2850.0;
float gnoise3(vec3 p, float per, float seed) {
    vec3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); float r = 0.0;
    for (int k = 0; k < 8; k++) {
        vec3 o = vec3(k & 1, (k >> 1) & 1, (k >> 2) & 1), c = i + o; c -= per * floor(c / per);
        vec3 g = normalize(hash33(c + seed) * 2.0 - 1.0 + 1e-4); vec3 w = mix(1.0 - u, u, o); r += w.x * w.y * w.z * dot(g, f - o);
    }
    return r;
}
float worley3(vec3 p, float per, float seed) {
    vec3 i = floor(p), f = fract(p); float d = 9.0;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        vec3 o = vec3(x, y, z), c = i + o; c -= per * floor(c / per); vec3 q = o + hash33(c + seed) - f; d = min(d, dot(q, q)); }
    return 1.0 - saturate(sqrt(d));
}
#pragma kernel gen_cloud_noise
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform int U_slice;
void main() {
    uvec3 id = uvec3(uvec2(gl_FragCoord.xy), uint(U_slice));
    vec3 p = (vec3(id) + 0.5) / float(U_outSize.x);
    float pf = 0.0, a = 0.5, f = 4.0; for (int i = 0; i < 4; i++) { pf += a * gnoise3(p * f, f, float(i) * 11.3); a *= 0.5; f *= 2.0; }
    pf = saturate(pf * 1.3 + 0.5);
    float w1 = worley3(p * 5.0, 5.0, 1.0) * .625 + worley3(p * 10.0, 10.0, 2.0) * .25 + worley3(p * 20.0, 20.0, 3.0) * .125;
    float w2 = worley3(p * 10.0, 10.0, 4.0) * .625 + worley3(p * 20.0, 20.0, 5.0) * .25 + worley3(p * 40.0, 40.0, 6.0) * .125;
    float pw = remap01(pf, 1.0 - w1 * 1.15, 1.0);      // perlin-worley
    o = vec4(pw, w1, w2, pf);
}
#pragma end
float cloudDensity(vec3 p, float t, float ov, sampler3D N, sampler2D N2, bool detail) {
    float h = (p.y - CLOUD_B) / (CLOUD_T - CLOUD_B); if (h < 0.0 || h > 1.0) return 0.0;
    vec2 w = p.xz + vec2(9, 3) * t;
    float cov = textureLod(N2, w / 21000.0 + vec2(.13, .41), 3.0).x;
    float cov2 = textureLod(N2, w / 8200.0, 5.0).w;
    float c = smoothstep(mix(0.50, 0.02, ov), mix(0.72, 0.44, ov), cov * 0.55 + cov2 * 0.45); if (c <= 0.0) return 0.0;
    // flat base, height grows with coverage; noise only ever carves, so no stray puffs
    float top = 0.12 + 0.85 * sqrt(c); float prof = smoothstep(0.0, 0.05, h) * sqrt(saturate(1.0 - h / top)); float shape = prof * (0.42 + 0.75 * c);
    vec4 n = textureLod(N, vec3(w.x, p.y * 1.2, w.y) / 3900.0, 0.0); vec4 n2 = textureLod(N, vec3(w.y, p.y * 1.1, -w.x) / 1650.0, 0.0);
    float bil = n.y * 0.55 + n2.y * 0.30 + n.w * 0.15; float d = saturate((shape - (1.0 - bil) * 1.12) * 2.6);
    if (detail && d > 0.0 && d < 1.0) { vec4 m = textureLod(N, vec3(w.x + 3.0 * t, p.y, w.y) / 720.0, 0.0), m2 = textureLod(N, p / 235.0, 0.0); float e = m.y * 0.6 + m2.y * 0.4; e = mix(1.0 - e, e, saturate(h * 8.0)); d = saturate(d - (1.0 - e) * 0.62 * (1.0 - d)); }
    return d * 0.046;
}
vec3 cloudDirFromUV(vec2 uv) { float az = uv.x * 2.0 * PI, el = pow(uv.y, 1.6) * PI * 0.5; return vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az)); }
vec2 cloudUV(vec3 d) { float az = atan(d.z, d.x); if (az < 0.0) az += 2.0 * PI; return vec2(az / (2.0 * PI), pow(saturate(asin(saturate(d.y)) / (PI * 0.5)), 1.0 / 1.6)); }
const uint BAYER4[16] = uint[16]( 0u, 10u, 2u, 8u, 5u, 15u, 7u, 13u, 1u, 11u, 3u, 9u, 4u, 14u, 6u, 12u );

#pragma kernel render_clouds
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler3D U_N;  // sLinRep
uniform sampler2D U_N2;  // sLinRep
uniform sampler2D U_S;  // sLin
uniform sampler2D U_T;  // sLin
void main() {
    uvec2 gid = uvec2(gl_FragCoord.xy);
    uint k = BAYER4[uint(u.params.x) & 15u]; uvec2 id = gid * 4u + uvec2(k & 3u, k >> 2);
    vec2 uv = (vec2(id) + 0.5) / vec2(uint(U_outSize.x), uint(U_outSize.y));
    vec3 d = cloudDirFromUV(uv), sr = u.skySun.xyz; bool day = sr.y > -0.026; vec3 sd = day ? sr : -sr; float t = u.camPos.w, ov = u.weather2.x;
    // curved shell: treat the planet as a sphere below us
    vec3 o3 = vec3(0, RG * 1000.0 + 60.0, 0);
    float t0 = raySphere(o3, d, RG * 1000.0 + CLOUD_B), t1 = raySphere(o3, d, RG * 1000.0 + CLOUD_T);
    vec3 L = vec3(0); float tr = 1.0;
    float c = dot(d, sd);
    vec3 sunT = sunTrans(U_T, vec3(0, RG + 2.0, 0), sd) * (day ? vec3(SUN_E) : u.moon.rgb);
    vec3 amb = (skyLUT(U_S, normalize(vec3(-sr.x, 1.1, -sr.z)), sr) * 0.6 + skyLUT(U_S, vec3(0, 1, 0), sr) * 0.4) * 3.6 * mix(1.0, 0.62, ov * u.weather.x);
    vec3 skyH = skyLUT(U_S, normalize(vec3(d.x, max(d.y, 0.015), d.z)), sr);
    float far_ = 62000.0;
    if (t0 > 0.0 && t0 < far_) {
        int steps = int(mix(88.0, 46.0, saturate(d.y * 2.0)));
        float len = min(t1 - t0, 15000.0), dt = len / float(steps);
        float tt = t0 + dt * (float((id.x % 3u) * 3u + (id.y + id.x) % 3u * 4u % 9u % 3u) + 0.5) / 9.0;
        float wD = 0.0, wS = 0.0;
        for (int i = 0; i < steps && tr > 0.01; i++, tt += dt) {
            vec3 q = o3 + d * tt; vec3 p = vec3(q.x, length(q) - RG * 1000.0, q.z);
            float den = cloudDensity(p, t, ov, U_N, U_N2, true); if (den <= 0.0) continue;
            float od = 0.0, ls = 45.0; vec3 lp = p;
            for (int j = 0; j < 6; j++) { lp += sd * ls; od += cloudDensity(lp, t, ov, U_N, U_N2, j < 2) * ls; ls *= 1.75; }
            float lit = 0.0, ga = 1.0, ea = 1.0, ba = 1.0;                       // multiple-scattering octaves
            for (int m = 0; m < 3; m++) { float ph = mix(hg(c, 0.82 * ga), hg(c, -0.22 * ga), 0.35) ; lit += ba * ph * exp(-od * ea); ba *= 0.55; ea *= 0.32; ga *= 0.5; }
            float h = (p.y - CLOUD_B) / (CLOUD_T - CLOUD_B);
            float powder = 1.0 - 0.6 * exp(-den * 420.0) ;
            vec3 Sc = sunT * lit * powder * 1.9 + amb * (0.35 + 0.65 * h) / (4.0 * PI) * 3.4;
            float st = exp(-den * dt);
            L += tr * Sc * (1.0 - st); wD += tt * tr * (1.0 - st); wS += tr * (1.0 - st); tr *= st;
        }
        if (wS > 0.0) { float dist = wD / wS; float fog = 1.0 - exp(-dist / 26000.0); L = mix(L, skyH * (1.0 - tr), fog); }
    }
    // thin cirrus layer far above
    float tc = raySphere(o3, d, RG * 1000.0 + 8200.0);
    if (tc > 0.0) {
        vec2 q = (d * tc).xz + vec2(16, 5) * t; vec2 rq = vec2(q.x * 0.8 + q.y * 0.6, -q.x * 0.6 + q.y * 0.8);
        float n = textureLod(U_N2, rq / vec2(52000, 17000), 0.0).x * textureLod(U_N2, rq / vec2(15000, 4100) + .3, 0.0).w;
        float ci = smoothstep(0.24, 0.55, n) * 0.42 * exp(-tc / 70000.0);
        vec3 cl = sunT * (hg(c, 0.72) * 0.75 + 0.035) + amb * 0.09;
        L += tr * cl * ci; tr *= 1.0 - ci;
    }
    float hz = smoothstep(0.0, 0.035, d.y); L *= hz; tr = mix(1.0, tr, hz);
    if (ov > 0.3) { float k = smoothstep(0.3, 0.9, ov) * smoothstep(0.16, 0.02, d.y); L = mix(L, skyH, k); tr *= 1.0 - k; }      // the deck closes down to the horizon
    o = vec4(min(L, 400.0), tr);
}
#pragma end

// stars and the moon's disc
vec3 nightSky(vec3 d, sampler2D noise) {
    float a = u.camPos.w * 0.0006; vec3 q = vec3(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a), d.z), b = abs(q); vec3 c = vec3(0);
    vec2 f; float face; if (b.x > b.y && b.x > b.z) { f = q.yz / b.x; face = float(q.x > 0.0 ? 0 : 1); } else if (b.y > b.z) { f = q.xz / b.y; face = float(q.y > 0.0 ? 2 : 3); } else { f = q.xy / b.z; face = float(q.z > 0.0 ? 4 : 5); }
    float px = length(u.camUp.xyz) * 2.0 * u.renderSize.w;
    vec3 pole = normalize(vec3(.62, .35, -.70)); float band = exp(-sq(dot(q, pole) * 4.2)); vec2 bu = vec2(atan(q.z, q.x), dot(q, pole)); float mw = band * smoothstep(.30, .75, textureLod(noise, bu * vec2(.55, 1.3), 1.0).x * .65 + textureLod(noise, bu * vec2(2.1, 4.0) + .4, 0.0).w * .35);
    for (int l = 0; l < 2; l++) {
        float g = float(l == 0 ? 70 : 210); vec2 p = f * g, i = floor(p); vec4 h = hashCell(ivec2(i), uint(face) * 7u + uint(l) + 300u); if (h.x > (l == 0 ? 0.16 : 0.10 + 0.42 * mw)) continue;
        vec2 o = i + 0.2 + 0.6 * h.yz - p; float r = length(o) / g, s = max(px * 0.75, 0.0006); float m = pow(h.w, l == 0 ? 5.0 : 3.0);
        float tw = 0.75 + 0.25 * sin(u.camPos.w * (3.0 + 5.0 * h.y) + h.z * 40.0); c += mix(vec3(1.0, .82, .62), vec3(.66, .80, 1.0), h.y) * exp(-sq(r / s) * 1.6) * (l == 0 ? 0.05 + 1.2 * m : 0.03 + .22 * m) * tw; }
    c += mw * vec3(.0050, .0056, .0078);
    c *= u.skySun.w * smoothstep(0.0, 0.22, d.y) * 0.55;
    vec3 m = -u.skySun.xyz; float k = dot(d, m); const float R = 0.0155;
    if (u.moon.y > 0.001 && k > 0.99) { vec3 x = normalize(cross(vec3(0, 1, 0), m)), y = cross(m, x); vec2 p = vec2(dot(d, x), dot(d, y)) / R; float r = length(p); float disc = smoothstep(1.0, 1.0 - 2.5 * px / R, r);
        float mare = textureLod(noise, p * .11 + .37, 1.0).x * .7 + textureLod(noise, p * .31 + .1, 0.0).w * .3; vec3 col = mix(vec3(.62, .66, .74), vec3(1.0, .97, .90), smoothstep(.36, .60, mare)); float limb = 0.72 + 0.28 * sqrt(saturate(1.0 - r * r));
        c = mix(c, col * limb * luma(u.moon.rgb) * 4.6, disc); c += u.moon.rgb * 0.055 * exp(-max(r - 1.0, 0.0) * 0.55) * (1.0 - disc); }
    return c;
}
vec3 skyWithClouds(vec3 d, sampler2D S, sampler2D C, bool disk) {
    vec3 dd = normalize(vec3(d.x, max(d.y, 0.001), d.z));
    vec3 sky = skyLUT(S, dd, u.skySun.xyz);
    vec2 cu = cloudUV(dd); vec4 cl;
    // the clouds are marched from a start dithered over 3 x 3 texels: seen directly, the mean over just as many cancels the pattern (in four taps)
    if (disk) { vec2 n = vec2(textureSize(C, 0)), x = cu * n - 0.5, f = fract(x), g = floor(x) + 0.5, lo = (g - 1.0 + 1.0 / (2.0 - f)) / n, hi = (g + 1.0 + f / (1.0 + f)) / n, wl = (2.0 - f) / 3.0, wh = (1.0 + f) / 3.0;
        cl = textureLod(C, lo, 0.0) * wl.x * wl.y + textureLod(C, vec2(hi.x, lo.y), 0.0) * wh.x * wl.y + textureLod(C, vec2(lo.x, hi.y), 0.0) * wl.x * wh.y + textureLod(C, hi, 0.0) * wh.x * wh.y; }
    else cl = textureLod(C, cu, 0.0);
    if (disk && u.skySun.y > -0.02 && u.counts.z == 0u) { float c = dot(d, u.skySun.xyz); float s = smoothstep(0.999955, 0.999985, c); sky += s * u.sunColor.rgb * 1800.0 * cl.a * cl.a * (1.0 - smoothstep(.3, .7, u.weather2.x)); }
    vec3 c = sky * cl.a + cl.rgb;
    if (u.flash.w > 0.001) { vec3 f = normalize(u.flash.xyz * vec3(1, 0, 1) + vec3(0, 0.30, 0)); float k = dot(dd, f); c += u.flashCol.rgb * (1.0 - cl.a) * (0.015 + 0.11 * pow(saturate(k), 9.0)) * (0.5 + 1.5 * saturate(luma(cl.rgb) / max(luma(sky), 1e-4) * .6)); }      // the deck lights up from inside
    return c;
}

// L2 spherical harmonics of the sky dome (0..8), and the light of the band of sky a little over the horizon, where far mountains stand: its mean
// and how it changes towards +x and +z (9..11, see deckLight). Temporally smoothed
#pragma kernel sky_sh
layout(location = 0) out vec4 o;      // coefficient number x
uniform sampler2D U_sh;      // the last ones
uniform sampler2D U_S;  // sLin
uniform sampler2D U_C;  // sLinRepU
void main() {
    vec3 c[12]; for (int i = 0; i < 12; i++) c[i] = vec3(0); float band = 0.0; const int N = 320;
    vec3 ground = u.sunColor.rgb * max(u.sunDir.y, 0.0) * vec3(.17, .145, .075) / PI;
    for (int i = 0; i < N; i++) {
        float y = 1.0 - 2.0 * (float(i) + 0.5) / float(N), a = float(i) * 2.39996, s = sqrt(1.0 - y * y); vec3 d = vec3(cos(a) * s, y, sin(a) * s);
        vec3 L = y > 0.0 ? min(skyWithClouds(d, U_S, U_C, false), 12.0) : ground * 1.15 + skyLUT(U_S, vec3(0, 1, 0), u.skySun.xyz) * 0.08;
        if (y > 0.2 && y < 0.5) { band += 1.0; c[9] += L; c[10] += L * cos(a); c[11] += L * sin(a); }
        L *= 4.0 * PI / float(N);
        c[0] += L * 0.282095; c[1] += L * 0.488603 * d.y; c[2] += L * 0.488603 * d.z; c[3] += L * 0.488603 * d.x;
        c[4] += L * 1.092548 * d.x * d.y; c[5] += L * 1.092548 * d.y * d.z; c[6] += L * 0.315392 * (3.0 * d.z * d.z - 1.0); c[7] += L * 1.092548 * d.x * d.z; c[8] += L * 0.546274 * (d.x * d.x - d.y * d.y);
    }
    for (int i = 9; i < 12; i++) c[i] /= band;
    float b = u.params.x < 24.0 ? 1.0 : 0.06;
    int k = int(gl_FragCoord.x); o = vec4(mix(texelFetch(U_sh, ivec2(k, 0), 0).rgb, c[k], b), 0);
}
#pragma end
vec3 shIrradiance(sampler2D s, vec3 n) {
    const float A0 = 3.141593, A1 = 2.094395, A2 = 0.785398;
    vec3 r = texelFetch(s, ivec2(0, 0), 0).rgb * 0.282095 * A0 + (texelFetch(s, ivec2(1, 0), 0).rgb * n.y + texelFetch(s, ivec2(2, 0), 0).rgb * n.z + texelFetch(s, ivec2(3, 0), 0).rgb * n.x) * 0.488603 * A1
        + (texelFetch(s, ivec2(4, 0), 0).rgb * n.x * n.y + texelFetch(s, ivec2(5, 0), 0).rgb * n.y * n.z + texelFetch(s, ivec2(7, 0), 0).rgb * n.x * n.z) * 1.092548 * A2 + texelFetch(s, ivec2(6, 0), 0).rgb * 0.315392 * (3.0 * n.z * n.z - 1.0) * A2 + texelFetch(s, ivec2(8, 0), 0).rgb * 0.546274 * (n.x * n.x - n.y * n.y) * A2;
    return max(r, 0.0);
}


#pragma kernel cloud_scatter
layout(location = 0) out vec4 o;
uniform sampler2D U_s;      // the renewed texels
uniform ivec2 U_cell;       // which texel of each block
void main() { ivec2 p = ivec2(gl_FragCoord.xy); if ((p & 3) != U_cell) discard; o = texelFetch(U_s, p >> 2, 0); }
#pragma end
