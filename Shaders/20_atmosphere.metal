// ================================================================ physically based sky (Hillaire 2020 style LUTs). Units: km
constant float RG = 6360.0f, RT = 6460.0f;
constant float3 RAY_S = float3(5.802f, 13.558f, 33.1f) * 1e-3f;
constant float MIE_S = 3.996e-3f * 1.6f, MIE_A = 4.4e-3f * 1.6f;
constant float3 OZO_A = float3(0.650f, 1.881f, 0.085f) * 1e-3f;
constant float SUN_E = 20.0f;

struct Medium { float3 rayS; float mieS; float3 ext; };
inline Medium mediumAt(float h) {
    Medium m; float r = exp(-h / 8.0f), mi = exp(-h / 1.2f), oz = max(0.0f, 1 - abs(h - 25) / 15);
    m.rayS = RAY_S * r; m.mieS = MIE_S * mi; m.ext = m.rayS + (MIE_S + MIE_A * 0.1f) * mi + OZO_A * oz; return m;
}
inline float raySphere(float3 o, float3 d, float r) {   // nearest positive hit or -1
    float b = dot(o, d), c = dot(o, o) - r * r, D = b * b - c;
    if (D < 0) return -1; D = sqrt(D);
    return (-b - D > 0) ? -b - D : ((-b + D > 0) ? -b + D : -1);
}
inline float2 transUV(float h, float mu) { return float2(mu * 0.5f + 0.5f, sqrt(saturate(h / (RT - RG)))); }
inline float3 sunTrans(texture2d<float> T, float3 p, float3 sd) {
    float r = length(p); float mu = dot(p / r, sd);
    return T.sample(sLin, transUV(r - RG, mu), level(0)).rgb;
}
kernel void atm_transmittance(texture2d<float, access::write> o [[texture(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float2(o.get_width(), o.get_height());
    float mu = uv.x * 2 - 1, h = uv.y * uv.y * (RT - RG);
    float3 p = float3(0, RG + h + 1e-3f, 0), d = float3(sqrt(1 - mu * mu), mu, 0);
    if (raySphere(p, d, RG) > 0 && mu < -0.0f) { float soft = 0; o.write(float4(soft), id); return; }
    float t = raySphere(p, d, RT), dt = t / 48; float3 od = 0;
    for (int i = 0; i < 48; i++) { float3 q = p + d * (i + 0.5f) * dt; od += mediumAt(max(0.0f, length(q) - RG)).ext * dt; }
    o.write(float4(exp(-od), 1), id);
}
kernel void atm_multiscatter(texture2d<float, access::write> o [[texture(0)]], texture2d<float> T [[texture(1)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float(o.get_width());
    float mu = uv.x * 2 - 1, h = uv.y * (RT - RG);
    float3 sd = float3(sqrt(1 - mu * mu), mu, 0), p = float3(0, RG + h + 1e-3f, 0);
    float3 L2 = 0, f = 0;
    for (int i = 0; i < 64; i++) {
        float z = 1 - 2 * (i + 0.5f) / 64, a = i * 2.39996f, s = sqrt(1 - z * z);
        float3 d = float3(cos(a) * s, z, sin(a) * s);
        float tg = raySphere(p, d, RG), t = tg > 0 ? tg : raySphere(p, d, RT), dt = t / 20; float3 tr = 1;
        for (int k = 0; k < 20; k++) {
            float3 q = p + d * (k + 0.5f) * dt; Medium m = mediumAt(max(0.0f, length(q) - RG));
            float3 st = exp(-m.ext * dt), sc = m.rayS + m.mieS, in = (1 - st) / max(m.ext, 1e-7f);
            f += tr * sc * in; L2 += tr * sc * sunTrans(T, q, sd) * in / (4 * PI); tr *= st;
        }
        if (tg > 0) { float3 q = p + d * tg; float3 n = normalize(q); L2 += tr * sunTrans(T, q, sd) * saturate(dot(n, sd)) * 0.25f / PI; }
    }
    L2 /= 64; f /= 64;
    o.write(float4(L2 / (1 - f), 1), id);
}
inline float2 skyUV(float3 d, float3 sd) {
    float el = asin(clamp(d.y, -1.0f, 1.0f));
    float v = 0.5f + 0.5f * sign(el) * sqrt(abs(el) / (PI * 0.5f));
    float2 a = normalize(d.xz + 1e-6f), b = normalize(sd.xz + 1e-6f);
    float az = acos(clamp(dot(a, b), -1.0f, 1.0f));
    return float2(sqrt(az / PI), v);
}
inline float hg(float c, float g) { return (1 - g * g) / (4 * PI * pow(max(1 + g * g - 2 * g * c, 1e-4f), 1.5f)); }
kernel void atm_skyview(texture2d<float, access::write> o [[texture(0)]], texture2d<float> T [[texture(1)]], texture2d<float> MS [[texture(2)]], constant Frame& u [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float2(o.get_width(), o.get_height());
    float az = uv.x * uv.x * PI, e = uv.y * 2 - 1; float el = sign(e) * e * e * PI * 0.5f;
    float3 sd0 = u.skySun.xyz; float3 sd = float3(length(sd0.xz), sd0.y, 0), md = -sd; bool moonlit = u.moon.y > 0.001f;      // sun and full moon share one vertical plane, so the table stays symmetric
    float3 d = float3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
    float3 p = float3(0, RG + 0.12f, 0);
    float tg = raySphere(p, d, RG), t = tg > 0 ? tg : raySphere(p, d, RT);
    float c = dot(d, sd), pr = 3 / (16 * PI) * (1 + c * c), pm = mix(hg(c, 0.8f), hg(c, 0.3f), 0.35f), pmM = mix(hg(-c, 0.8f), hg(-c, 0.3f), 0.35f);
    float3 L = 0, tr = 1; float prev = 0; const int N = 40;
    for (int i = 0; i < N; i++) {
        float x = (i + 1.0f) / N, tt = t * x * x, dt = tt - prev; float3 q = p + d * (prev + dt * 0.5f); prev = tt;
        float r = length(q), h = max(0.0f, r - RG); Medium m = mediumAt(h);
        float3 st = exp(-m.ext * dt); float mu = dot(q / r, sd);
        float3 ms = MS.sample(sLin, float2(mu * 0.5f + 0.5f, h / (RT - RG)), level(0)).rgb;
        float3 S = (sunTrans(T, q, sd) * (m.rayS * pr + m.mieS * pm) + ms * (m.rayS + m.mieS)) * SUN_E;
        if (moonlit) { float3 mm = MS.sample(sLin, float2(-mu * 0.5f + 0.5f, h / (RT - RG)), level(0)).rgb; S += (sunTrans(T, q, md) * (m.rayS * pr + m.mieS * pmM) + mm * (m.rayS + m.mieS)) * u.moon.rgb; }
        L += tr * S * (1 - st) / max(m.ext, 1e-7f); tr *= st;
    }
    L += float3(.0011f, .0019f, .0034f) * u.skySun.w * smoothstep(-0.2f, 0.1f, d.y);                  // airglow
    float ov = u.weather2.x; L = mix(L, luma(L) * float3(.86f, .95f, 1.04f) * mix(0.75f, 0.50f, u.weather.x), smoothstep(0.2f, 0.95f, ov) * 0.94f);      // light below a closed cloud deck is grey
    o.write(float4(L, 1), id);
}
inline float3 skyLUT(texture2d<float> S, float3 d, float3 sd) { return S.sample(sLin, skyUV(d, sd), level(0)).rgb; }

// ================================================================ volumetric clouds, rendered into a panoramic map (1/16th of the texels every frame)
constant float CLOUD_B = 1350, CLOUD_T = 2850;
inline float gnoise3(float3 p, float per, float seed) {
    float3 i = floor(p), f = fract(p), u = f * f * f * (f * (f * 6 - 15) + 10); float r = 0;
    for (int k = 0; k < 8; k++) {
        float3 o = float3(k & 1, (k >> 1) & 1, (k >> 2) & 1), c = i + o; c -= per * floor(c / per);
        float3 g = normalize(hash33(c + seed) * 2 - 1 + 1e-4f); float3 w = mix(1 - u, u, o); r += w.x * w.y * w.z * dot(g, f - o);
    }
    return r;
}
inline float worley3(float3 p, float per, float seed) {
    float3 i = floor(p), f = fract(p); float d = 9;
    for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
        float3 o = float3(x, y, z), c = i + o; c -= per * floor(c / per); float3 q = o + hash33(c + seed) - f; d = min(d, dot(q, q)); }
    return 1 - saturate(sqrt(d));
}
kernel void gen_cloud_noise(texture3d<float, access::write> o [[texture(0)]], uint3 id [[thread_position_in_grid]]) {
    float3 p = (float3(id) + 0.5f) / float(o.get_width());
    float pf = 0, a = 0.5f, f = 4; for (int i = 0; i < 4; i++) { pf += a * gnoise3(p * f, f, i * 11.3f); a *= 0.5f; f *= 2; }
    pf = saturate(pf * 1.3f + 0.5f);
    float w1 = worley3(p * 5, 5, 1) * .625f + worley3(p * 10, 10, 2) * .25f + worley3(p * 20, 20, 3) * .125f;
    float w2 = worley3(p * 10, 10, 4) * .625f + worley3(p * 20, 20, 5) * .25f + worley3(p * 40, 40, 6) * .125f;
    float pw = remap01(pf, 1 - w1 * 1.15f, 1.0f);      // perlin-worley
    o.write(float4(pw, w1, w2, pf), id);
}
inline float cloudDensity(float3 p, float t, float ov, texture3d<float> N, texture2d<float> N2, bool detail) {
    float h = (p.y - CLOUD_B) / (CLOUD_T - CLOUD_B); if (h < 0 || h > 1) return 0;
    float2 w = p.xz + float2(9, 3) * t;
    float cov = N2.sample(sLinRep, w / 21000.0f + float2(.13f, .41f), level(3)).x;
    float cov2 = N2.sample(sLinRep, w / 8200.0f, level(5)).w;
    float c = smoothstep(mix(0.50f, 0.02f, ov), mix(0.72f, 0.44f, ov), cov * 0.55f + cov2 * 0.45f); if (c <= 0) return 0;
    // flat base, height grows with coverage; noise only ever carves, so no stray puffs
    float top = 0.12f + 0.85f * sqrt(c); float prof = smoothstep(0.0f, 0.05f, h) * sqrt(saturate(1 - h / top)); float shape = prof * (0.42f + 0.75f * c);
    float4 n = N.sample(sLinRep, float3(w.x, p.y * 1.2f, w.y) / 3900.0f, level(0)); float4 n2 = N.sample(sLinRep, float3(w.y, p.y * 1.1f, -w.x) / 1650.0f, level(0));
    float bil = n.y * 0.55f + n2.y * 0.30f + n.w * 0.15f; float d = saturate((shape - (1 - bil) * 1.12f) * 2.6f);
    if (detail && d > 0 && d < 1) { float4 m = N.sample(sLinRep, float3(w.x + 3 * t, p.y, w.y) / 720.0f, level(0)), m2 = N.sample(sLinRep, p / 235.0f, level(0)); float e = m.y * 0.6f + m2.y * 0.4f; e = mix(1 - e, e, saturate(h * 8)); d = saturate(d - (1 - e) * 0.62f * (1 - d)); }
    return d * 0.046f;
}
inline float3 cloudDirFromUV(float2 uv) { float az = uv.x * 2 * PI, el = pow(uv.y, 1.6f) * PI * 0.5f; return float3(cos(el) * cos(az), sin(el), cos(el) * sin(az)); }
inline float2 cloudUV(float3 d) { float az = atan2(d.z, d.x); if (az < 0) az += 2 * PI; return float2(az / (2 * PI), pow(saturate(asin(saturate(d.y)) / (PI * 0.5f)), 1 / 1.6f)); }
constant uint BAYER4[16] = { 0, 10, 2, 8, 5, 15, 7, 13, 1, 11, 3, 9, 4, 14, 6, 12 };

kernel void render_clouds(texture2d<float, access::write> o [[texture(0)]], texture3d<float> N [[texture(1)]], texture2d<float> N2 [[texture(2)]], texture2d<float> S [[texture(3)]], texture2d<float> T [[texture(4)]],
                          constant Frame& u [[buffer(0)]], uint2 gid [[thread_position_in_grid]]) {
    uint k = BAYER4[uint(u.params.x) & 15]; uint2 id = gid * 4 + uint2(k & 3, k >> 2);
    float2 uv = (float2(id) + 0.5f) / float2(o.get_width(), o.get_height());
    float3 d = cloudDirFromUV(uv), sr = u.skySun.xyz; bool day = sr.y > -0.026f; float3 sd = day ? sr : -sr; float t = u.camPos.w, ov = u.weather2.x;
    // curved shell: treat the planet as a sphere below us
    float3 o3 = float3(0, RG * 1000 + 60, 0);
    float t0 = raySphere(o3, d, RG * 1000 + CLOUD_B), t1 = raySphere(o3, d, RG * 1000 + CLOUD_T);
    float3 L = 0; float tr = 1;
    float c = dot(d, sd);
    float3 sunT = sunTrans(T, float3(0, RG + 2.0f, 0), sd) * (day ? float3(SUN_E) : u.moon.rgb);
    float3 amb = (skyLUT(S, normalize(float3(-sr.x, 1.1f, -sr.z)), sr) * 0.6f + skyLUT(S, float3(0, 1, 0), sr) * 0.4f) * 3.6f * mix(1.0f, 0.62f, ov * u.weather.x);
    float3 skyH = skyLUT(S, normalize(float3(d.x, max(d.y, 0.015f), d.z)), sr);
    float far = 62000;
    if (t0 > 0 && t0 < far) {
        int steps = int(mix(88.0f, 46.0f, saturate(d.y * 2)));
        float len = min(t1 - t0, 15000.0f), dt = len / steps;
        float tt = t0 + dt * ign(float2(id), u.params.x * 0.0625f);
        float wD = 0, wS = 0;
        for (int i = 0; i < steps && tr > 0.01f; i++, tt += dt) {
            float3 q = o3 + d * tt; float3 p = float3(q.x, length(q) - RG * 1000, q.z);
            float den = cloudDensity(p, t, ov, N, N2, true); if (den <= 0) continue;
            float od = 0, ls = 45; float3 lp = p;
            for (int j = 0; j < 6; j++) { lp += sd * ls; od += cloudDensity(lp, t, ov, N, N2, j < 2) * ls; ls *= 1.75f; }
            float lit = 0, ga = 1, ea = 1, ba = 1;                       // multiple-scattering octaves
            for (int m = 0; m < 3; m++) { float ph = mix(hg(c, 0.82f * ga), hg(c, -0.22f * ga), 0.35f) ; lit += ba * ph * exp(-od * ea); ba *= 0.55f; ea *= 0.32f; ga *= 0.5f; }
            float h = (p.y - CLOUD_B) / (CLOUD_T - CLOUD_B);
            float powder = 1 - 0.6f * exp(-den * 420) ;
            float3 Sc = sunT * lit * powder * 1.9f + amb * (0.35f + 0.65f * h) / (4 * PI) * 3.4f;
            float st = exp(-den * dt);
            L += tr * Sc * (1 - st); wD += tt * tr * (1 - st); wS += tr * (1 - st); tr *= st;
        }
        if (wS > 0) { float dist = wD / wS; float fog = 1 - exp(-dist / 26000.0f); L = mix(L, skyH * (1 - tr), fog); }
    }
    // thin cirrus layer far above
    float tc = raySphere(o3, d, RG * 1000 + 8200);
    if (tc > 0) {
        float2 q = (d * tc).xz + float2(16, 5) * t; float2 rq = float2(q.x * 0.8f + q.y * 0.6f, -q.x * 0.6f + q.y * 0.8f);
        float n = N2.sample(sLinRep, rq / float2(52000, 17000), level(0)).x * N2.sample(sLinRep, rq / float2(15000, 4100) + .3f, level(0)).w;
        float ci = smoothstep(0.24f, 0.55f, n) * 0.42f * exp(-tc / 70000.0f);
        float3 cl = sunT * (hg(c, 0.72f) * 0.75f + 0.035f) + amb * 0.09f;
        L += tr * cl * ci; tr *= 1 - ci;
    }
    float hz = smoothstep(0.0f, 0.035f, d.y); L *= hz; tr = mix(1.0f, tr, hz);
    if (ov > 0.3f) { float k = smoothstep(0.3f, 0.9f, ov) * smoothstep(0.16f, 0.02f, d.y); L = mix(L, skyH, k); tr *= 1 - k; }      // the deck closes down to the horizon
    o.write(float4(min(L, 400.0f), tr), id);
}

// stars and the moon's disc
inline float3 nightSky(float3 d, constant Frame& u, texture2d<float> noise) {
    float a = u.camPos.w * 0.0006f; float3 q = float3(d.x * cos(a) - d.y * sin(a), d.x * sin(a) + d.y * cos(a), d.z), b = abs(q); float3 c = 0;
    float2 f; float face; if (b.x > b.y && b.x > b.z) { f = q.yz / b.x; face = q.x > 0 ? 0 : 1; } else if (b.y > b.z) { f = q.xz / b.y; face = q.y > 0 ? 2 : 3; } else { f = q.xy / b.z; face = q.z > 0 ? 4 : 5; }
    float px = length(u.camUp.xyz) * 2 * u.renderSize.w;
    float3 pole = normalize(float3(.62f, .35f, -.70f)); float band = exp(-sq(dot(q, pole) * 4.2f)); float2 bu = float2(atan2(q.z, q.x), dot(q, pole)); float mw = band * smoothstep(.30f, .75f, noise.sample(sLinRep, bu * float2(.55f, 1.3f), level(1)).x * .65f + noise.sample(sLinRep, bu * float2(2.1f, 4.0f) + .4f, level(0)).w * .35f);
    for (int l = 0; l < 2; l++) {
        float g = l == 0 ? 70 : 210; float2 p = f * g, i = floor(p); float4 h = hashCell(int2(i), uint(face) * 7 + l + 300); if (h.x > (l == 0 ? 0.16f : 0.10f + 0.42f * mw)) continue;
        float2 o = i + 0.2f + 0.6f * h.yz - p; float r = length(o) / g, s = max(px * 0.75f, 0.0006f); float m = pow(h.w, l == 0 ? 5.0f : 3.0f);
        float tw = 0.75f + 0.25f * sin(u.camPos.w * (3 + 5 * h.y) + h.z * 40); c += mix(float3(1.0f, .82f, .62f), float3(.66f, .80f, 1.0f), h.y) * exp(-sq(r / s) * 1.6f) * (l == 0 ? 0.05f + 1.2f * m : 0.03f + .22f * m) * tw; }
    c += mw * float3(.0050f, .0056f, .0078f);
    c *= u.skySun.w * smoothstep(0.0f, 0.22f, d.y) * 0.55f;
    float3 m = -u.skySun.xyz; float k = dot(d, m); const float R = 0.0155f;
    if (u.moon.y > 0.001f && k > 0.99f) { float3 x = normalize(cross(float3(0, 1, 0), m)), y = cross(m, x); float2 p = float2(dot(d, x), dot(d, y)) / R; float r = length(p); float disc = smoothstep(1.0f, 1.0f - 2.5f * px / R, r);
        float mare = noise.sample(sLinRep, p * .11f + .37f, level(1)).x * .7f + noise.sample(sLinRep, p * .31f + .1f, level(0)).w * .3f; float3 col = mix(float3(.62f, .66f, .74f), float3(1.0f, .97f, .90f), smoothstep(.36f, .60f, mare)); float limb = 0.72f + 0.28f * sqrt(saturate(1 - r * r));
        c = mix(c, col * limb * luma(u.moon.rgb) * 4.6f, disc); c += u.moon.rgb * 0.055f * exp(-max(r - 1, 0.0f) * 0.55f) * (1 - disc); }
    return c;
}
inline float3 skyWithClouds(float3 d, texture2d<float> S, texture2d<float> C, constant Frame& u, bool disk) {
    float3 dd = normalize(float3(d.x, max(d.y, 0.001f), d.z));
    float3 sky = skyLUT(S, dd, u.skySun.xyz);
    float4 cl = C.sample(sLinRepU, cloudUV(dd), level(0));
    if (disk && u.skySun.y > -0.02f && u.counts.z == 0) { float c = dot(d, u.skySun.xyz); float s = smoothstep(0.999955f, 0.999985f, c); sky += s * u.sunColor.rgb * 1800 * cl.a * cl.a * (1 - smoothstep(.3f, .7f, u.weather2.x)); }
    float3 c = sky * cl.a + cl.rgb;
    if (u.flash.w > 0.001f) { float3 f = normalize(u.flash.xyz * float3(1, 0, 1) + float3(0, 0.30f, 0)); float k = dot(dd, f); c += u.flashCol.rgb * (1 - cl.a) * (0.015f + 0.11f * pow(saturate(k), 9.0f)) * (0.5f + 1.5f * saturate(luma(cl.rgb) / max(luma(sky), 1e-4f) * .6f)); }      // the deck lights up from inside
    return c;
}

// L2 spherical harmonics of the sky dome, temporally smoothed
kernel void sky_sh(device float4* sh [[buffer(1)]], constant Frame& u [[buffer(0)]], texture2d<float> S [[texture(0)]], texture2d<float> C [[texture(1)]], uint id [[thread_position_in_grid]]) {
    float3 c[9]; for (int i = 0; i < 9; i++) c[i] = 0; const int N = 320;
    float3 ground = u.sunColor.rgb * max(u.sunDir.y, 0.0f) * float3(.17f, .145f, .075f) / PI;
    for (int i = 0; i < N; i++) {
        float y = 1 - 2 * (i + 0.5f) / N, a = i * 2.39996f, s = sqrt(1 - y * y); float3 d = float3(cos(a) * s, y, sin(a) * s);
        float3 L = y > 0 ? min(skyWithClouds(d, S, C, u, false), 12.0f) : ground * 1.15f + skyLUT(S, float3(0, 1, 0), u.skySun.xyz) * 0.08f;
        L *= 4 * PI / N;
        c[0] += L * 0.282095f; c[1] += L * 0.488603f * d.y; c[2] += L * 0.488603f * d.z; c[3] += L * 0.488603f * d.x;
        c[4] += L * 1.092548f * d.x * d.y; c[5] += L * 1.092548f * d.y * d.z; c[6] += L * 0.315392f * (3 * d.z * d.z - 1); c[7] += L * 1.092548f * d.x * d.z; c[8] += L * 0.546274f * (d.x * d.x - d.y * d.y);
    }
    float b = u.params.x < 24 ? 1.0f : 0.06f;
    for (int i = 0; i < 9; i++) sh[i] = float4(mix(sh[i].rgb, c[i], b), 0);
}
inline float3 shIrradiance(constant float4* s, float3 n) {
    const float A0 = 3.141593f, A1 = 2.094395f, A2 = 0.785398f;
    float3 r = s[0].rgb * 0.282095f * A0 + (s[1].rgb * n.y + s[2].rgb * n.z + s[3].rgb * n.x) * 0.488603f * A1
        + (s[4].rgb * n.x * n.y + s[5].rgb * n.y * n.z + s[7].rgb * n.x * n.z) * 1.092548f * A2 + s[6].rgb * 0.315392f * (3 * n.z * n.z - 1) * A2 + s[8].rgb * 0.546274f * (n.x * n.x - n.y * n.y) * A2;
    return max(r, 0.0f);
}
