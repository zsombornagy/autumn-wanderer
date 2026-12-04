// ================================================================ world generation (runs once at start-up)
// Large tileable noise used everywhere: r fbm, g worley fbm, b high-frequency, a second fbm
kernel void gen_noise2d(texture2d<float, access::write> o [[texture(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float(o.get_width());
    float a = tfbm(uv * 4, 4, 7, 1) * 0.85f + 0.5f;
    float w = 1 - worley(uv * 8, 8, 2).x; w = w * 0.6f + (1 - worley(uv * 16, 16, 3).x) * 0.3f + (1 - worley(uv * 32, 32, 4).x) * 0.1f;
    float h = tfbm(uv * 32, 32, 4, 5) * 0.85f + 0.5f;
    float b = tfbm(uv * 4 + 0.37f, 4, 6, 9) * 0.85f + 0.5f;
    o.write(saturate(float4(a, w, h, b)), id);
}

struct GenParams { float4 sunAz; float4 a; };

inline float lakeField(float2 p) {           // <1 inside the lake
    float2 q = (p - float2(50, -45)) / float2(205, 125);
    float a = atan2(q.y, q.x);
    float wob = 0.12f * sin(a * 3 + 0.8f) + 0.07f * sin(a * 5 + 2.1f) + 0.04f * sin(a * 11);
    wob += 0.10f * tfbm(p / 60.0f, 4096, 3, 3);
    return length(q) / (1 + wob);
}

kernel void gen_height_base(texture2d<float, access::write> o [[texture(0)]], constant GenParams& g [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 p = ((float2(id) + 0.5f) / HEIGHT_RES - 0.5f) * WORLD_SIZE;
    float2 c = p - float2(0, -60);
    float2 w = p + 90 * float2(tfbm(p / 420, 4096, 3, 21), tfbm(p / 420, 4096, 3, 22));
    float r = length(c);
    float hills = tfbm(p / 230, 4096, 4, 31) * 17 + tfbm(p / 60, 4096, 3, 32) * 2.2f;
    float h = 8.5f + hills;
    h = 2.2f + 0.5f * ((h - 2.2f) + sqrt(sq(h - 2.2f) + 9));     // soft floor above the water table
    h += 9 * exp(-dot(p - float2(0, 205), p - float2(0, 205)) / sq(85.0f));

    // mountain ring
    float2 d = normalize(c + 1e-3f);
    float gap = smoothstep(0.72f, 0.98f, dot(d, g.sunAz.xy));
    float m = smoothstep(380, 1650, r + 190 * tfbm(p / 500, 4096, 2, 41));
    float ridge = tridge(w / 900, 4096, 5, 51);
    float massif = 0.5f + 0.75f * tfbm(p / 1300 + 3.3f, 4096, 2, 61);
    float mh = pow(m, 1.45f) * (250 + 720 * ridge * massif + 260 * massif);
    mh *= mix(1.0f, 0.22f, gap);
    float back = saturate(dot(d, normalize(float2(-0.35f, -1))));         // hero peaks behind the pagoda
    mh *= 0.72f + 0.62f * back * back;
    h += mh;

    // pagoda hill with a flat top
    float2 hp = p - float2(-130, -262);
    float hr = length(hp);
    float plateau = 1 - smoothstep(26, 118, hr + 8 * tfbm(p / 40, 4096, 2, 71));
    h = mix(h, max(h, 0.0f) * 0.25f + 40, plateau);
    h = mix(h, 46, 1 - smoothstep(20, 34, hr));

    // lake basin
    float l = lakeField(p);
    float basin = smoothstep(1.42f, 0.98f, l);
    h = mix(h, 1.0f + 0.5f * tfbm(p / 35, 4096, 3, 81), basin * step(h, 45.0f) * 0.97f);
    h -= 10 * smoothstep(1.08f, 0.45f, l);
    o.write(float4(h), id);
}

// Slope-aligned gullies: an analytic stand-in for hydraulic erosion
inline float3 gully(float2 p, float2 dir) {
    float2 ip = floor(p), fp = fract(p);
    float3 va = 0; float wt = 0;
    for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++) {
        float2 o = float2(i, j);
        float2 h = hash22(ip - o) * 0.5f;
        float2 pp = fp + o - h;
        float w = exp(-dot(pp, pp) * 2);
        wt += w;
        float mag = dot(pp, dir) * 2 * PI;
        va += float3(cos(mag), -sin(mag) * dir) * w;
    }
    return va / wt;
}

kernel void gen_height_erode(texture2d<float> src [[texture(0)]], texture2d<float, access::write> o [[texture(1)]], uint2 id [[thread_position_in_grid]]) {
    float2 p = ((float2(id) + 0.5f) / HEIGHT_RES - 0.5f) * WORLD_SIZE;
    float h = heightAt(src, p);
    float e = 9;
    float2 grad = float2(heightAt(src, p + float2(e, 0)) - heightAt(src, p - float2(e, 0)), heightAt(src, p + float2(0, e)) - heightAt(src, p - float2(0, e))) / (2 * e);
    float r = length(p - float2(0, -60));
    float mask = smoothstep(430, 900, r) * smoothstep(0.06f, 0.5f, length(grad));
    if (mask > 0.001f) {
        float2 dir = grad * float2(1, 1);
        dir = float2(dir.y, -dir.x); dir *= 1.05f / (1 + 0.55f * length(dir));
        float a = 0.5f, f = 1.0f / 165.0f; float3 acc = 0;
        for (int i = 0; i < 5; i++) {
            float2 dd = dir + float2(acc.z, -acc.y) * 0.9f;
            float3 g = gully(p * f + i * 13.7f, dd);
            acc += g * a * float3(1, 1, 1);
            a *= 0.40f; f *= 2.03f;
        }
        h += (acc.x - 0.12f) * 74 * mask;
    }
    o.write(float4(h), id);
}

// Path flattening and control map. Path points: xyz position, w half width
kernel void gen_height_final(texture2d<float> src [[texture(0)]], texture2d<float, access::write> o [[texture(1)]], texture2d<float, access::write> ctrl [[texture(2)]],
                             constant float4* path [[buffer(0)]], constant uint& n [[buffer(1)]], constant float4* pads [[buffer(2)]], constant uint& nPads [[buffer(3)]],
                             uint2 id [[thread_position_in_grid]]) {
    float2 p = ((float2(id) + 0.5f) / HEIGHT_RES - 0.5f) * WORLD_SIZE;
    float h = src.read(id).x;
    float best = 1e9, ph = h, pw = 1;
    for (uint i = 0; i + 1 < n; i++) {
        if (path[i].w < 0) continue;
        float2 a = path[i].xz, b = path[i + 1].xz, ab = b - a;
        float t = saturate(dot(p - a, ab) / max(dot(ab, ab), 1e-4f));
        float d = length(p - a - ab * t);
        if (d < best) { best = d; ph = mix(path[i].y, path[i + 1].y, t); pw = path[i].w; }
    }
    float flat = 1 - smoothstep(pw * 0.8f, pw * 0.8f + 11.0f, best);
    h = mix(h, ph, flat * flat * (3 - 2 * flat));
    float kill = 0;
    for (uint i = 0; i < nPads; i++) {          // building pads: xz, radius, height
        float d = length(p - pads[i].xy);
        h = mix(h, pads[i].w, 1 - smoothstep(pads[i].z, pads[i].z * 1.5f + 3, d));
        kill = max(kill, 1 - smoothstep(pads[i].z * 0.9f, pads[i].z * 1.1f, d));
    }
    float edge = tfbm(p / 3.0f, 4096, 3, 7) * 1.3f;
    float pm = 1 - smoothstep(pw * 0.55f, pw * 1.25f, best + edge);
    o.write(float4(h), id);
    ctrl.write(float4(pm, saturate(1 - best / 14), 0, kill), id);
}

// Height above which a point is reached by the sun (horizon propagated along the light direction)
kernel void gen_sun_height(texture2d<float> h [[texture(0)]], texture2d<float, access::write> o [[texture(1)]], constant float4& sun [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 p = ((float2(id) + 0.5f) / float(o.get_width()) - 0.5f) * WORLD_SIZE;
    float2 d = normalize(sun.xz + 1e-5f);
    float tanE = max(sun.y, 0.01f) / max(length(sun.xz), 1e-4f);
    float m = -1000, t = 6;
    for (int i = 0; i < 160; i++) {
        float2 q = p + d * t;
        if (any(abs(q) > WORLD_SIZE * 0.5f)) break;
        m = max(m, heightBilinear(h, q) - t * tanE);
        t += 5 + t * 0.022f;
    }
    o.write(float4(m), id);
}

// ================================================================ procedural PBR materials
struct MatOut { float3 alb; float h; float rough; };

static MatOut evalMaterial(uint layer, float2 uv) {
    MatOut m; m.alb = 0.5f; m.h = 0.5f; m.rough = 0.9f;
    switch (layer) {
    case MAT_SOIL: {
        float n = tfbm(uv * 6, 6, 6, 1) + 0.5f;
        float streak = 0;
        for (int i = 0; i < 5; i++) {                       // dry grass litter in several directions
            float a = float(i) * 1.257f + 0.3f;
            int2 k = int2(round(float2(cos(a), sin(a)) * 5)), k2 = int2(-k.y, k.x);
            float2 q = float2(dot(uv, float2(k)), dot(uv, float2(k2)));
            float s = gnoise(q * float2(5, 46), float2(5 * 4096, 46 * 4096), 0);
            streak = max(streak, smoothstep(0.35f, 0.75f, s) * (0.4f + 0.6f * hash11(i * 3.1f)));
        }
        float3 soil = mix(float3(.060f, .045f, .028f), float3(.125f, .098f, .058f), saturate(n));
        float3 litter = mix(float3(.20f, .16f, .075f), float3(.115f, .125f, .045f), saturate(tfbm(uv * 9, 9, 3, 8) + .5f));
        m.alb = mix(soil, litter, streak * 0.85f);
        m.h = n * 0.5f + streak * 0.35f; m.rough = 0.95f; break; }
    case MAT_PATH: {
        float n = tfbm(uv * 5, 5, 7, 2) + 0.5f;
        float3 w1 = worley(uv * 14, 14, 3), w2 = worley(uv * 38, 38, 4), w3 = worley(uv * 90, 90, 5);
        float p1 = step(0.80f, w1.z) * smoothstep(0.36f, 0.12f, w1.x), p2 = step(0.6f, w2.z) * smoothstep(0.42f, 0.12f, w2.x), p3 = step(0.5f, w3.z) * smoothstep(0.45f, 0.1f, w3.x);
        float3 dirt = mix(float3(.135f, .098f, .064f), float3(.235f, .178f, .118f), saturate(n * 1.1f));
        float3 st = mix(float3(.17f, .155f, .14f), float3(.30f, .275f, .24f), fract(w1.z * 7.7f));
        m.alb = mix(dirt, st, saturate(p1 * 3)); m.alb = mix(m.alb, st * (0.7f + 0.6f * fract(w2.z * 13)), saturate(p2 * 2.5f) * .8f);
        m.alb = mix(m.alb, st * 0.9f, p3 * .4f);
        m.h = n * 0.35f + sqrt(p1) * 0.45f + sqrt(p2) * 0.2f * (1 - p1) + p3 * 0.07f; m.rough = 0.92f - 0.15f * p1; break; }
    case MAT_ROCK: {
        float2 q = uv + 0.06f * float2(tfbm(uv * 3, 3, 3, 11), tfbm(uv * 3, 3, 3, 12));
        float big = tridge(q * 3, 3, 7, 13);
        float3 w = worley(q * 5, 5, 14);
        float crack = mix(1.0f, smoothstep(0.0f, 0.035f, w.y - w.x + 0.02f * tfbm(uv * 30, 30, 3, 20)), smoothstep(-0.05f, 0.3f, tfbm(uv * 3, 3, 3, 23)));
        float3 wb = worley(q * 13 + 0.5f * tfbm(uv * 8, 8, 3, 19), 13, 18);
        float crack2 = mix(1.0f, smoothstep(0.0f, 0.06f, wb.y - wb.x), smoothstep(0.0f, 0.3f, tfbm(uv * 6, 6, 3, 24)));
        float fine = tfbm(uv * 24, 24, 5, 15) + 0.5f;
        m.h = 0.46f * big + 0.12f * w.z * crack + 0.12f * crack + 0.07f * crack2 + 0.16f * fine;
        float3 c = mix(float3(.135f, .128f, .12f), float3(.29f, .272f, .248f), saturate(big * 0.75f + fine * 0.45f - 0.15f));
        c *= 0.94f + 0.12f * w.z;
        float lichen = smoothstep(0.12f, 0.35f, tfbm(uv * 7, 7, 5, 16));
        c = mix(c, float3(.30f, .29f, .20f), lichen * 0.35f);
        c = mix(c, float3(.21f, .145f, .09f), smoothstep(0.1f, 0.4f, tfbm(uv * 4, 4, 4, 17)) * 0.3f);
        m.alb = c * (0.45f + 0.55f * crack) * (0.8f + 0.2f * crack2); m.rough = 0.82f + 0.12f * fine; break; }
    case MAT_SNOW: {
        float n = tfbm(uv * 4, 4, 6, 21) + 0.5f;
        m.alb = mix(float3(.72f, .77f, .84f), float3(.88f, .9f, .92f), n); m.h = n; m.rough = 0.65f; break; }
    case MAT_PEBBLE: {
        float3 w1 = worley(uv * 11, 11, 31, 0.9f), w2 = worley(uv * 27, 27, 32, 0.95f);
        float s1 = step(0.35f, w1.z) * sqrt(saturate(1 - sq(w1.x / 0.48f))) * smoothstep(0.0f, 0.1f, w1.y - w1.x);
        float s2 = sqrt(saturate(1 - sq(w2.x / 0.5f))) * smoothstep(0.0f, 0.12f, w2.y - w2.x);
        float id = s1 > 0.02f ? w1.z : w2.z;
        float h = max(s1, s2 * 0.5f);
        float3 c = mix(float3(.11f, .105f, .10f), float3(.32f, .29f, .25f), fract(id * 17.3f));
        c = mix(c, float3(.27f, .18f, .13f), step(0.8f, fract(id * 5.3f)) * 0.6f);
        c *= 0.85f + 0.3f * (tfbm(uv * 40, 40, 3, 33) + .5f);
        m.alb = mix(float3(.10f, .08f, .06f), c, smoothstep(0.05f, 0.3f, h)); m.h = h; m.rough = 0.7f; break; }
    case MAT_BARK: {
        float2 q = uv + 0.05f * float2(tfbm(uv * 4, 4, 4, 41), 0);
        float r = tridge(q * float2(12, 3), float2(12, 3), 5, 42);
        float3 w = worley(q * float2(10, 3), float2(10, 3), 43);
        float plate = smoothstep(0.02f, 0.28f, w.y - w.x);
        m.h = plate * 0.62f + r * 0.38f;
        m.alb = mix(float3(.045f, .034f, .026f), float3(.205f, .165f, .13f), saturate(m.h * 1.1f - .1f));
        m.alb = mix(m.alb, float3(.13f, .15f, .085f), smoothstep(.1f, .4f, tfbm(uv * 5, 5, 4, 44)) * .4f); m.rough = 0.93f; break; }
    case MAT_WOOD: {                                        // neutral, tinted by vertex colour; grain along v
        float b = floor(uv.x * 6); float fx = fract(uv.x * 6);
        float2 q = float2(uv.x * 6, uv.y);
        float g = gnoise(float2(q.x * 8 + 2.0f * gnoise(uv * float2(6, 4), float2(6, 4), 51), uv.y * 3 + b), float2(48, 3), 52);
        float f = tfbm(uv * float2(90, 4), float2(90, 4), 4, 53);
        float gapd = smoothstep(0.0f, 0.035f, min(fx, 1 - fx));
        m.h = (0.6f + 0.18f * g + 0.22f * f) * gapd + 0.06f * hash11(b + 3);
        float v = 0.62f + 0.22f * g + 0.3f * f + 0.18f * (hash11(b * 3.7f) - .5f);
        m.alb = float3(v) * mix(0.35f, 1.0f, gapd);
        float worn = smoothstep(0.12f, 0.4f, tfbm(uv * float2(8, 3), float2(8, 3), 5, 55));
        m.alb *= mix(1.0f, 0.72f, worn); m.rough = 0.55f + 0.2f * worn + 0.12f * f; break; }
    case MAT_TILE: {                                        // kawara roof: u across, v down the slope
        float2 q = uv * float2(8, 8);
        float row = floor(q.y), fx = fract(q.x), fy = fract(q.y);
        float id = hash12(float2(floor(q.x), row) + 61);
        float round_ = sqrt(saturate(1 - sq((fx - 0.5f) / 0.26f)));
        float pan = 0.28f * sq((fx < 0.5f ? fx : 1 - fx) * 2);
        m.h = max(round_ * 0.75f, 0.28f - pan) * (0.82f + 0.18f * fy);
        m.h *= smoothstep(0.0f, 0.08f, fy);
        float n = tfbm(uv * 20, 20, 4, 62) + .5f;
        m.alb = mix(float3(.060f, .066f, .074f), float3(.145f, .15f, .155f), saturate(n * .6f + id * .5f)) * (0.5f + 0.5f * smoothstep(0.05f, 0.4f, m.h));
        m.alb = mix(m.alb, float3(.10f, .115f, .05f), smoothstep(.12f, .42f, tfbm(uv * 4, 4, 5, 63)) * .6f);
        m.rough = 0.5f + 0.3f * n; break; }
    case MAT_CLOTH: {
        float2 q = uv * 128;
        float wx = abs(sin(q.x * PI)), wy = abs(sin(q.y * PI));
        float chk = fmod(floor(q.x) + floor(q.y), 2.0f);
        float th = mix(wx, wy, chk);
        float slub = tfbm(uv * float2(90, 8), float2(90, 8), 3, 71) + tfbm(uv * float2(8, 90), float2(8, 90), 3, 72);
        m.h = th * .6f + slub * .25f + .2f;
        m.alb = float3(0.72f + 0.2f * th + 0.35f * slub) * (0.9f + 0.25f * tfbm(uv * 5, 5, 4, 73)); m.rough = 0.92f; break; }
    case MAT_MASONRY: {
        float2 q = uv * float2(4, 6); float row = floor(q.y); q.x += 0.5f * fmod(row, 2.0f);
        float2 wob = 0.06f * float2(tfbm(uv * 10, 10, 3, 81), tfbm(uv * 10, 10, 3, 82));
        float2 f = fract(q + wob), c = wrapc(floor(q + wob), float2(4, 6));
        float id = hash12(c + 83);
        float2 e2 = min(f, 1 - f) * float2(1.5f, 1);
        float e = smoothstep(0.015f, 0.11f, min(e2.x, e2.y) + 0.03f * tfbm(uv * 30, 30, 3, 84));
        float n = tfbm(uv * 12, 12, 6, 85) + .5f, pit = worley(uv * 50, 50, 86).x;
        m.h = e * (0.6f + 0.16f * id) + 0.2f * n + 0.05f * pit;
        float3 col = mix(float3(.17f, .163f, .15f), float3(.31f, .295f, .268f), saturate(n * .7f + id * .4f - .1f));
        m.alb = mix(float3(.05f, .052f, .035f), col, e);
        m.alb = mix(m.alb, float3(.10f, .12f, .045f), smoothstep(.1f, .45f, tfbm(uv * 5, 5, 5, 87) + .25f * (1 - e)) * .65f); m.rough = .88f; break; }
    case MAT_MOSS: {
        float3 w = worley(uv * 46, 46, 91), w2 = worley(uv * 17, 17, 92);
        float n = tfbm(uv * 7, 7, 5, 93) + .5f;
        m.h = (1 - w.x) * .5f + (1 - w2.x) * .35f + n * .2f;
        m.alb = mix(float3(.028f, .042f, .010f), float3(.125f, .155f, .038f), saturate(m.h * 1.3f - .45f));
        m.alb = mix(m.alb, float3(.18f, .165f, .05f), smoothstep(.55f, .9f, n) * .5f); m.rough = .97f; break; }
    case MAT_STRAW: {                                       // u around, v along the strands
        float s = gnoise(uv * float2(120, 5), float2(120, 5), 101), s2 = gnoise(uv * float2(48, 2), float2(48, 2), 102);
        float ring = smoothstep(0.0f, 0.12f, abs(fract(uv.y * 10) - .5f));
        m.h = .5f + .3f * s + .2f * s2; m.h *= .6f + .4f * ring;
        m.alb = mix(float3(.20f, .135f, .06f), float3(.56f, .43f, .23f), saturate(m.h + .1f * s2)) * (.55f + .45f * ring); m.rough = .75f; break; }
    }
    m.alb = max(m.alb, 0.0f);
    return m;
}

constant float matBump[MAT_COUNT] = { 5, 4, 11, 2.0f, 9, 10, 3, 9, 1.6f, 10, 5, 4 };

kernel void gen_material_color(texture2d_array<float, access::write> o [[texture(0)]], constant uint& layer [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    MatOut m = evalMaterial(layer, (float2(id) + 0.5f) / float(o.get_width()));
    o.write(float4(sqrt(saturate(m.alb)), saturate(m.h)), id, layer);
}
kernel void gen_material_normal(texture2d_array<float, access::write> o [[texture(0)]], texture2d_array<float> c [[texture(1)]], constant uint& layer [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    int n = int(o.get_width());
    #define H(dx, dy) c.read(uint2((int2(id) + int2(dx, dy) + n) % n), layer).w
    float hx = (H(1, 0) - H(-1, 0)) * 2 + H(1, 1) - H(-1, 1) + H(1, -1) - H(-1, -1);
    float hy = (H(0, 1) - H(0, -1)) * 2 + H(1, 1) - H(1, -1) + H(-1, 1) - H(-1, -1);
    float h0 = H(0, 0), ao = 0;
    for (int i = 0; i < 16; i++) { float a = i * 2.4f, r = 2 + i * 1.7f; ao += max(0.0f, H(int(cos(a) * r), int(sin(a) * r)) - h0); }
    #undef H
    float3 nn = normalize(float3(-hx * matBump[layer] * 0.5f, -hy * matBump[layer] * 0.5f, 1));
    float rough = evalMaterial(layer, (float2(id) + 0.5f) / float(n)).rough;
    o.write(float4(nn.xy * 0.5f + 0.5f, rough, saturate(1 - ao / 16 * 4.5f)), id, layer);
}

// ================================================================ foliage atlas (4 tiles: maple, ginkgo, cedar, shrub)
inline float sdSeg(float2 p, float2 a, float2 b, thread float& t) { float2 pa = p - a, ba = b - a; t = saturate(dot(pa, ba) / dot(ba, ba)); return length(pa - ba * t); }

// returns >0 inside the leaf; vein gets the distance to the midrib
static float leafShape(uint kind, float2 p, float size, thread float& vein) {
    p /= size;                                // stem at origin, leaf grows along +y, unit length
    vein = 1;
    if (kind == 0) {                          // maple: pointed lobes around the stem
        p.y -= 0.18f;
        float r = length(p), a = atan2(p.x, p.y);
        float best = -1;
        for (int i = -3; i <= 3; i++) {
            float la = i * 0.68f, len = 0.86f - abs(i) * 0.13f;
            float d = a - la;
            float along = r * cos(d), across = abs(r * sin(d));
            float w = 0.145f * smoothstep(len, len * 0.35f, along) * smoothstep(-0.1f, 0.25f, along) + 0.012f;
            w *= 1 + 0.12f * sin(along * 60);
            if (along > 0 && along < len) { best = max(best, (w - across) * 6); vein = min(vein, across); }
        }
        return best;
    } else if (kind == 1) {                   // ginkgo: fan
        float r = length(p), a = atan2(p.x, p.y);
        float edge = 0.85f + 0.05f * sin(a * 11) - 0.22f * smoothstep(0.10f, 0.0f, abs(a));
        vein = abs(fract(a * 9) - 0.5f) * 0.25f;
        float fan = min(edge - r, (1.02f - abs(a)) * r);
        return r < 0.22f ? (0.02f - abs(p.x)) * 4 * step(0.0f, p.y) : fan * 4;
    } else {                                  // oval leaf
        float w = 0.23f * sin(saturate(p.y) * PI) * (1.15f - 0.45f * p.y);
        vein = abs(p.x);
        return (p.y > 0 && p.y < 1) ? (w - abs(p.x)) * 5 : -1.0f;
    }
}

// out0: rgb tint variation, a coverage.  out1: normal xy, thickness, ao
kernel void gen_foliage(texture2d_array<float, access::write> o0 [[texture(0)]], texture2d_array<float, access::write> o1 [[texture(1)]], constant uint& layer [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float2 uv = (float2(id) + 0.5f) / float(o0.get_width());
    float2 p = uv * 2 - 1; p.y = -p.y;        // y up, branch enters from the bottom centre
    float4 c = float4(0.5f, 0.5f, 0.5f, 0); float3 n = float3(0, 0, 1); float ao = 1, thick = 0.5f;
    if (layer == 2) {                         // cedar spray: drooping twigs covered by needles
        float cover = -1;
        for (int b = 0; b < 15; b++) {
            float s = (b % 2 == 0) ? 1 : -1;
            float y0 = -0.95f + 0.118f * b;
            float2 a = float2(0, y0);
            float L = b == 14 ? 0.2f : 0.92f * (1 - 0.052f * b) * (0.8f + 0.3f * hash11(b * 1.7f));
            float2 d = b == 14 ? float2(0, 1) : normalize(float2(s, 0.62f + 0.25f * hash11(b + 4.0f)));
            float t; float ds = sdSeg(p, a, a + d * L, t);
            float2 rel = p - (a + d * L * t);
            float side = dot(rel, float2(-d.y, d.x));
            float nid = floor((t * L - abs(side) * 0.7f) * 46) + (side > 0 ? 100 : 0) + b * 200;
            float nl = 0.115f * (1 - 0.55f * t) * (0.7f + 0.5f * hash11(nid));
            float stripe = abs(fract((t * L - abs(side) * 0.7f) * 46) - 0.5f);
            float cov = (ds < 0.011f) ? 1 : ((ds < nl && stripe < 0.36f * (1 - 0.6f * ds / nl)) ? 1 : -1);
            if (cov > 0) {
                cover = 1;
                float v = ds < 0.011f ? 0.35f : 0.55f + 0.5f * hash11(nid + 9) * smoothstep(0.0f, nl, ds) + 0.25f * t;
                c.rgb = float3(v); n = normalize(float3(side > 0 ? 0.45f : -0.45f, 0.2f, 1)); ao = 0.6f + 0.4f * smoothstep(0.0f, 0.07f, ds);
            }
        }
        c.a = cover > 0 ? 1 : 0;
    } else {
        uint kind = layer == 3 ? 2 : layer;
        int N = kind == 0 ? 66 : (kind == 1 ? 84 : 84);
        // twigs first
        for (int b = 0; b < 3; b++) {
            float a = (b - 1) * 0.55f + .1f; float t;
            float ds = sdSeg(p, float2(0, -1), float2(sin(a), cos(a)) * (0.8f + .2f * hash11(b)) + float2(0, -0.35f), t);
            if (ds < 0.010f * (1 - 0.8f * t)) { c = float4(0.42f, 0.34f, 0.3f, 1); thick = 0; n = float3(0, 0, 1); }
        }
        for (int i = 0; i < N; i++) {
            float4 h = hashCell(int2(i, layer), 77), h2 = hashCell(int2(i, layer), 78);
            float ra = h.x * 2 * PI, rr = sqrt(h.y) * 0.84f * (0.72f + 0.28f * sin(ra * 5 + layer));
            float2 pos = float2(cos(ra), sin(ra)) * rr + float2(0, 0.02f);
            float2 outw = normalize(pos - float2(0, -0.9f));
            float ang = atan2(outw.x, outw.y) + (h.z - 0.5f) * 1.9f;
            float size = (kind == 0 ? 0.235f : kind == 1 ? 0.165f : 0.19f) * (0.7f + 0.5f * h.w);
            float2 q = p - pos; q = float2(q.x * cos(ang) - q.y * sin(ang), q.x * sin(ang) + q.y * cos(ang));
            float fore = 0.65f + 0.35f * h2.x; q.x /= fore;
            float vein; float s = leafShape(kind, q, size, vein);
            if (s > 0) {
                float depth = float(i) / N;
                float v = 0.6f + 0.35f * depth + 0.3f * (h2.y - 0.5f);
                c.rgb = float3(v, v * (0.82f + 0.36f * h2.z), v) * (vein < 0.018f ? 1.18f : 1.0f);
                c.a = 1; thick = 1;
                float2 tilt = float2(h2.w - 0.5f, h2.x - 0.5f) * 1.5f;
                tilt += float2(q.x / size, 0) * 0.5f;
                n = normalize(float3(tilt, 1)); ao = 0.55f + 0.45f * depth;
            }
        }
        if (max(abs(p.x), abs(p.y)) > 0.985f) c.a = 0;
    }
    o0.write(float4(saturate(c.rgb), c.a), id, layer);
    o1.write(float4(n.xy * 0.5f + 0.5f, thick, ao), id, layer);
}
// colour-dilating, coverage-preserving downsample
kernel void foliage_mip(texture2d_array<float> s0 [[texture(0)]], texture2d_array<float, access::write> o0 [[texture(1)]], constant uint4& k [[buffer(0)]], uint2 id [[thread_position_in_grid]]) {
    float4 acc = 0; float3 any3 = 0; float wa = 0;
    for (uint y = 0; y < 2; y++) for (uint x = 0; x < 2; x++) { float4 c = s0.read(id * 2 + uint2(x, y), k.x, 0); acc += float4(c.rgb * c.a, c.a); any3 += c.rgb; wa += c.a; }
    float3 rgb = wa > 0.001f ? acc.rgb / wa : any3 / 4;
    o0.write(float4(rgb, saturate(acc.a / 4 * 1.13f)), id, k.x);
}
