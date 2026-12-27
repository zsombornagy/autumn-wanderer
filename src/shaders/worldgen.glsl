// ================================================================ world generation (runs once at start-up)
// Large tileable noise used everywhere: r fbm, g worley fbm, b high-frequency, a second fbm
#pragma kernel gen_noise2d
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / float(U_outSize.x);
    float a = tfbm(uv * 4.0, vec2(4), 7, 1.0) * 0.85 + 0.5;
    float w = 1.0 - worley(uv * 8.0, vec2(8), 2.0, 1.0).x; w = w * 0.6 + (1.0 - worley(uv * 16.0, vec2(16), 3.0, 1.0).x) * 0.3 + (1.0 - worley(uv * 32.0, vec2(32), 4.0, 1.0).x) * 0.1;
    float h = tfbm(uv * 32.0, vec2(32), 4, 5.0) * 0.85 + 0.5;
    float b = tfbm(uv * 4.0 + 0.37, vec2(4), 6, 9.0) * 0.85 + 0.5;
    o = saturate(vec4(a, w, h, b));
}
#pragma end

struct GenParams { vec4 sunAz; vec4 a; };

float lakeField(vec2 p) {           // <1 inside the lake
    vec2 q = (p - vec2(50, -45)) / vec2(205, 125);
    float a = atan(q.y, q.x);
    float wob = 0.12 * sin(a * 3.0 + 0.8) + 0.07 * sin(a * 5.0 + 2.1) + 0.04 * sin(a * 11.0);
    wob += 0.10 * tfbm(p / 60.0, vec2(4096), 3, 3.0);
    return length(q) / (1.0 + wob);
}

#pragma kernel gen_height_base
layout(location = 0) out vec4 o;
uniform GenParams U_g;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 p = ((vec2(id) + 0.5) / float(HEIGHT_RES) - 0.5) * WORLD_SIZE;
    vec2 c = p - vec2(0, -60);
    vec2 w = p + 90.0 * vec2(tfbm(p / 420.0, vec2(4096), 3, 21.0), tfbm(p / 420.0, vec2(4096), 3, 22.0));
    float r = length(c);
    float hills = tfbm(p / 230.0, vec2(4096), 4, 31.0) * 17.0 + tfbm(p / 60.0, vec2(4096), 3, 32.0) * 2.2;
    float h = 8.5 + hills;
    h = 2.2 + 0.5 * ((h - 2.2) + sqrt(sq(h - 2.2) + 9.0));     // soft floor above the water table
    h += 9.0 * exp(-dot(p - vec2(0, 205), p - vec2(0, 205)) / sq(85.0));

    // mountain ring
    vec2 d = normalize(c + 1e-3);
    float gap = smoothstep(0.72, 0.98, dot(d, U_g.sunAz.xy));
    float m = smoothstep(380.0, 1650.0, r + 190.0 * tfbm(p / 500.0, vec2(4096), 2, 41.0));
    float ridge = tridge(w / 900.0, vec2(4096), 7, 51.0);
    float massif = 0.5 + 0.75 * tfbm(p / 1300.0 + 3.3, vec2(4096), 2, 61.0);
    float mh = pow(m, 1.45) * (250.0 + 720.0 * ridge * massif + 260.0 * massif);
    mh *= mix(1.0, 0.22, gap);
    float back = saturate(dot(d, normalize(vec2(-0.35, -1))));         // hero peaks behind the pagoda
    mh *= 0.72 + 0.62 * back * back;
    // broken, rocky relief, more of it the higher it stands: without it the ridges' faces are flat planes between straight creases
    float rough = smoothstep(60.0, 320.0, mh);
    mh += rough * (tfbm(w / 150.0 + 7.1, vec2(4096), 4, 81.0) * 26.0 + tfbm(p / 41.0, vec2(4096), 3, 82.0) * 6.0 * (0.4 + 0.6 * ridge));
    h += mh;

    // pagoda hill with a flat top
    vec2 hp = p - vec2(-130, -262);
    float hr = length(hp);
    float plateau = 1.0 - smoothstep(26.0, 118.0, hr + 8.0 * tfbm(p / 40.0, vec2(4096), 2, 71.0));
    h = mix(h, max(h, 0.0) * 0.25 + 40.0, plateau);
    h = mix(h, 46.0, 1.0 - smoothstep(20.0, 34.0, hr));

    // lake basin
    float l = lakeField(p);
    float basin = smoothstep(1.42, 0.98, l);
    h = mix(h, 1.0 + 0.5 * tfbm(p / 35.0, vec2(4096), 3, 81.0), basin * step(h, 45.0) * 0.97);
    h -= 10.0 * smoothstep(1.08, 0.45, l);
    o = vec4(h);
}
#pragma end

// Slope-aligned gullies: an analytic stand-in for hydraulic erosion
vec3 gully(vec2 p, vec2 dir) {
    vec2 ip = floor(p), fp = fract(p);
    vec3 va = vec3(0); float wt = 0.0;
    for (int i = -2; i <= 1; i++) for (int j = -2; j <= 1; j++) {
        vec2 o = vec2(i, j);
        vec2 h = hash22(ip - o) * 0.5;
        vec2 pp = fp + o - h;
        float w = exp(-dot(pp, pp) * 2.0);
        wt += w;
        float mag = dot(pp, dir) * 2.0 * PI;
        va += vec3(cos(mag), -sin(mag) * dir) * w;
    }
    return va / wt;
}

#pragma kernel gen_height_erode
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_src;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 p = ((vec2(id) + 0.5) / float(HEIGHT_RES) - 0.5) * WORLD_SIZE;
    float h = heightAt(U_src, p);
    float e = 9.0;
    vec2 grad = vec2(heightAt(U_src, p + vec2(e, 0)) - heightAt(U_src, p - vec2(e, 0)), heightAt(U_src, p + vec2(0, e)) - heightAt(U_src, p - vec2(0, e))) / (2.0 * e);
    float r = length(p - vec2(0, -60));
    float mask = smoothstep(430.0, 900.0, r) * smoothstep(0.06, 0.5, length(grad));
    if (mask > 0.001) {
        vec2 dir = grad * vec2(1, 1);
        dir = vec2(dir.y, -dir.x); dir *= 1.05 / (1.0 + 0.55 * length(dir));
        float a = 0.5, f = 1.0 / 165.0; vec3 acc = vec3(0);
        for (int i = 0; i < 5; i++) {
            vec2 dd = dir + vec2(acc.z, -acc.y) * 0.9;
            vec3 g = gully(p * f + float(i) * 13.7, dd);
            acc += g * a * vec3(1, 1, 1);
            a *= 0.40; f *= 2.03;
        }
        h += (acc.x - 0.12) * 74.0 * mask;
    }
    o = vec4(h);
}
#pragma end

// Path flattening and control map. Path points: xyz position, w half width
#pragma kernel gen_height_final
layout(location = 0) out vec4 o;
layout(location = 1) out vec4 ctrl;
uniform uint U_n;
uniform uint U_nPads;
uniform ivec3 U_outSize;
uniform sampler2D U_src;
uniform sampler2D U_path;
uniform sampler2D U_pads;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 p = ((vec2(id) + 0.5) / float(HEIGHT_RES) - 0.5) * WORLD_SIZE;
    float h = texelFetch(U_src, ivec2(id), 0).x;
    float best = 1e9, ph = h, pw = 1.0;
    for (uint i = 0u; i + 1u < U_n; i++) {
        if (texelFetch(U_path, ivec2(int(i), 0), 0).w < 0.0) continue;
        vec2 a = texelFetch(U_path, ivec2(int(i), 0), 0).xz, b = texelFetch(U_path, ivec2(int(i + 1u), 0), 0).xz, ab = b - a;
        float t = saturate(dot(p - a, ab) / max(dot(ab, ab), 1e-4));
        float d = length(p - a - ab * t);
        if (d < best) { best = d; ph = mix(texelFetch(U_path, ivec2(int(i), 0), 0).y, texelFetch(U_path, ivec2(int(i + 1u), 0), 0).y, t); pw = texelFetch(U_path, ivec2(int(i), 0), 0).w; }
    }
    float flat_ = 1.0 - smoothstep(pw * 0.8, pw * 0.8 + 11.0, best);
    h = mix(h, ph, flat_ * flat_ * (3.0 - 2.0 * flat_));
    float kill = 0.0;
    for (uint i = 0u; i < U_nPads; i++) {          // building pads, two texels each: xz, radius, height; the radius cleared of grass
        vec4 pad = texelFetch(U_pads, ivec2(int(i) * 2, 0), 0); float clear = texelFetch(U_pads, ivec2(int(i) * 2 + 1, 0), 0).x, d = length(p - pad.xy);
        if (pad.z > 0.0) h = mix(h, pad.w, 1.0 - smoothstep(pad.z, pad.z * 1.5 + 3.0, d));
        if (clear > 0.0) kill = max(kill, 1.0 - smoothstep(clear * 0.9, clear * 1.1, d));
    }
    float edge = tfbm(p / 3.0, vec2(4096), 3, 7.0) * 1.3;
    float pm = 1.0 - smoothstep(pw * 0.55, pw * 1.25, best + edge);
    o = vec4(h);
    ctrl = vec4(pm, saturate(1.0 - best / 14.0), 0, kill);
}
#pragma end

// Height above which a point is reached by the sun (horizon propagated along the light direction)
#pragma kernel gen_sun_height
layout(location = 0) out vec4 o;
uniform vec4 U_sun;
uniform ivec3 U_outSize;
uniform sampler2D U_h;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 p = ((vec2(id) + 0.5) / float(U_outSize.x) - 0.5) * WORLD_SIZE;
    vec2 d = normalize(U_sun.xz + 1e-5);
    float tanE = max(U_sun.y, 0.01) / max(length(U_sun.xz), 1e-4);
    float m = -1000.0, t = 6.0;
    for (int i = 0; i < 160; i++) {
        vec2 q = p + d * t;
        if (any(greaterThan(abs(q), vec2(WORLD_SIZE * 0.5)))) break;
        m = max(m, heightBilinear(U_h, q) - t * tanE);
        t += 5.0 + t * 0.022;
    }
    o = vec4(m);
}
#pragma end

// ================================================================ procedural PBR materials
struct MatOut { vec3 alb; float h; float rough; };

MatOut evalMaterial(uint layer, vec2 uv) {
    MatOut m; m.alb = vec3(0.5); m.h = 0.5; m.rough = 0.9;
    switch (layer) {
    case MAT_SOIL: {
        float n = tfbm(uv * 6.0, vec2(6), 6, 1.0) + 0.5;
        float streak = 0.0;
        for (int i = 0; i < 5; i++) {                       // dry grass litter in several directions
            float a = float(i) * 1.257 + 0.3;
            ivec2 k = ivec2(round(vec2(cos(a), sin(a)) * 5.0)), k2 = ivec2(-k.y, k.x);
            vec2 q = vec2(dot(uv, vec2(k)), dot(uv, vec2(k2)));
            float s = gnoise(q * vec2(5, 46), vec2(5 * 4096, 46 * 4096), 0.0);
            streak = max(streak, smoothstep(0.35, 0.75, s) * (0.4 + 0.6 * hash11(float(i) * 3.1)));
        }
        vec3 soil = mix(vec3(.060, .045, .028), vec3(.125, .098, .058), saturate(n));
        vec3 litter = mix(vec3(.20, .16, .075), vec3(.115, .125, .045), saturate(tfbm(uv * 9.0, vec2(9), 3, 8.0) + .5));
        m.alb = mix(soil, litter, streak * 0.85);
        m.h = n * 0.5 + streak * 0.35; m.rough = 0.95; break; }
    case MAT_PATH: {
        float n = tfbm(uv * 5.0, vec2(5), 7, 2.0) + 0.5;
        vec3 w1 = worley(uv * 14.0, vec2(14), 3.0, 1.0), w2 = worley(uv * 38.0, vec2(38), 4.0, 1.0), w3 = worley(uv * 90.0, vec2(90), 5.0, 1.0);
        float p1 = step(0.80, w1.z) * smoothstep(0.36, 0.12, w1.x), p2 = step(0.6, w2.z) * smoothstep(0.42, 0.12, w2.x), p3 = step(0.5, w3.z) * smoothstep(0.45, 0.1, w3.x);
        vec3 dirt = mix(vec3(.135, .098, .064), vec3(.235, .178, .118), saturate(n * 1.1));
        vec3 st = mix(vec3(.17, .155, .14), vec3(.30, .275, .24), fract(w1.z * 7.7));
        m.alb = mix(dirt, st, saturate(p1 * 3.0)); m.alb = mix(m.alb, st * (0.7 + 0.6 * fract(w2.z * 13.0)), saturate(p2 * 2.5) * .8);
        m.alb = mix(m.alb, st * 0.9, p3 * .4);
        m.h = n * 0.35 + sqrt(p1) * 0.45 + sqrt(p2) * 0.2 * (1.0 - p1) + p3 * 0.07; m.rough = 0.92 - 0.15 * p1; break; }
    case MAT_ROCK: {
        vec2 q = uv + 0.06 * vec2(tfbm(uv * 3.0, vec2(3), 3, 11.0), tfbm(uv * 3.0, vec2(3), 3, 12.0));
        float big = tridge(q * 3.0, vec2(3), 7, 13.0);
        vec3 w = worley(q * 5.0, vec2(5), 14.0, 1.0);
        float crack = mix(1.0, smoothstep(0.0, 0.035, w.y - w.x + 0.02 * tfbm(uv * 30.0, vec2(30), 3, 20.0)), smoothstep(-0.05, 0.3, tfbm(uv * 3.0, vec2(3), 3, 23.0)));
        vec3 wb = worley(q * 13.0 + 0.5 * tfbm(uv * 8.0, vec2(8), 3, 19.0), vec2(13), 18.0, 1.0);
        float crack2 = mix(1.0, smoothstep(0.0, 0.06, wb.y - wb.x), smoothstep(0.0, 0.3, tfbm(uv * 6.0, vec2(6), 3, 24.0)));
        float fine = tfbm(uv * 24.0, vec2(24), 5, 15.0) + 0.5;
        m.h = 0.46 * big + 0.12 * w.z * crack + 0.12 * crack + 0.07 * crack2 + 0.16 * fine;
        vec3 c = mix(vec3(.135, .128, .12), vec3(.29, .272, .248), saturate(big * 0.75 + fine * 0.45 - 0.15));
        c *= 0.94 + 0.12 * w.z;
        float lichen = smoothstep(0.12, 0.35, tfbm(uv * 7.0, vec2(7), 5, 16.0));
        c = mix(c, vec3(.30, .29, .20), lichen * 0.35);
        c = mix(c, vec3(.21, .145, .09), smoothstep(0.1, 0.4, tfbm(uv * 4.0, vec2(4), 4, 17.0)) * 0.3);
        m.alb = c * (0.45 + 0.55 * crack) * (0.8 + 0.2 * crack2); m.rough = 0.82 + 0.12 * fine; break; }
    case MAT_SNOW: {
        float n = tfbm(uv * 4.0, vec2(4), 6, 21.0) + 0.5;
        m.alb = mix(vec3(.72, .77, .84), vec3(.88, .9, .92), n); m.h = n; m.rough = 0.65; break; }
    case MAT_PEBBLE: {
        vec3 w1 = worley(uv * 11.0, vec2(11), 31.0, 0.9), w2 = worley(uv * 27.0, vec2(27), 32.0, 0.95);
        float s1 = step(0.35, w1.z) * sqrt(saturate(1.0 - sq(w1.x / 0.48))) * smoothstep(0.0, 0.1, w1.y - w1.x);
        float s2 = sqrt(saturate(1.0 - sq(w2.x / 0.5))) * smoothstep(0.0, 0.12, w2.y - w2.x);
        float id = s1 > 0.02 ? w1.z : w2.z;
        float h = max(s1, s2 * 0.5);
        vec3 c = mix(vec3(.11, .105, .10), vec3(.32, .29, .25), fract(id * 17.3));
        c = mix(c, vec3(.27, .18, .13), step(0.8, fract(id * 5.3)) * 0.6);
        c *= 0.85 + 0.3 * (tfbm(uv * 40.0, vec2(40), 3, 33.0) + .5);
        m.alb = mix(vec3(.10, .08, .06), c, smoothstep(0.05, 0.3, h)); m.h = h; m.rough = 0.7; break; }
    case MAT_BARK: {                                        // a cedar's: long strips of fibre that part, overlap and fray, rust brown below and weathered grey on top
        vec2 q = uv + vec2(.022 * tfbm(uv * vec2(3, 2), vec2(3, 2), 4, 41.0) + .006 * gnoise(uv * vec2(14, 9), vec2(14, 9), 47.0), 0);
        float a = gnoise(q * vec2(15, 1), vec2(15, 1), 42.0), b = gnoise(q * vec2(31, 3), vec2(31, 3), 43.0), fib = tfbm(q * vec2(96, 6), vec2(96, 6), 3, 45.0), hair = gnoise(q * vec2(230, 11), vec2(230, 11), 46.0);
        float strip = 1.0 - abs(a + .45 * b) * 1.7, gap = smoothstep(.10, .0, abs(a + .35 * b)) * smoothstep(-.35, .2, gnoise(q * vec2(9, 4), vec2(9, 4), 48.0));
        m.h = saturate(.46 + .26 * strip * .5 + .34 * fib + .10 * hair + .12 * b - .34 * gap);
        float grey = smoothstep(.40, .78, m.h + .35 * tfbm(uv * vec2(5, 3), vec2(5, 3), 4, 49.0));
        m.alb = mix(vec3(.105, .066, .046), vec3(.195, .150, .118), grey) * (.72 + .55 * fib + .22 * hair + .25 * (m.h - .4)) * mix(1.0, .45, gap);
        m.alb = mix(m.alb, vec3(.12, .14, .075), smoothstep(.12, .42, tfbm(uv * 5.0, vec2(5), 4, 44.0)) * .35); m.rough = .94; break; }
    case MAT_WOOD: {                                        // neutral, tinted by vertex colour; grain along v
        float b = floor(uv.x * 6.0); float fx = fract(uv.x * 6.0);
        vec2 q = vec2(uv.x * 6.0, uv.y);
        float g = gnoise(vec2(q.x * 10.0 + 1.1 * gnoise(uv * vec2(6, 3), vec2(6, 3), 51.0), uv.y * 2.0 + b), vec2(60, 2), 52.0);
        float check = smoothstep(0.42, 0.62, gnoise(vec2(q.x * 7.0 + 0.4 * g, uv.y * 5.0 + b * 1.7), vec2(42, 5), 56.0)) * smoothstep(0.1, 0.5, hash11(b * 5.1 + 2.0)); // cracks along the grain
        float f = tfbm(uv * vec2(110, 5), vec2(110, 5), 4, 53.0);
        float gapd = smoothstep(0.0, 0.035, min(fx, 1.0 - fx));
        m.h = (0.6 + 0.10 * g + 0.20 * f - 0.22 * check) * gapd + 0.06 * hash11(b + 3.0);
        float v = 0.62 + 0.11 * g + 0.24 * f - 0.16 * check + 0.18 * (hash11(b * 3.7) - .5);
        m.alb = vec3(v) * mix(0.35, 1.0, gapd);
        float worn = smoothstep(0.12, 0.4, tfbm(uv * vec2(8, 3), vec2(8, 3), 5, 55.0));
        m.alb *= mix(1.0, 0.72, worn); m.rough = 0.55 + 0.2 * worn + 0.12 * f; break; }
    case MAT_TIMBER: {                                      // one old piece: grain along v that swings round knots, drying cracks that open and close, silvery ridges
        vec2 q = uv; float bend = 0.0, knot = 0.0;
        for (int k = 0; k < 5; k++) { vec4 r = vec4(hash12(vec2(float(k), 131.0)), hash12(vec2(float(k), 132.0)), hash12(vec2(float(k), 133.0)), hash12(vec2(float(k), 134.0)));
            vec2 d = uv - r.xy; d -= round(d); float w = exp(-(sq(d.x / .035) + sq(d.y / .09))); bend += sign(d.x) * w * .022; knot = max(knot, smoothstep(1.0, .55, length(d / vec2(.011, .019)) + .3 * r.w)); }
        q.x += bend + .012 * tfbm(uv * vec2(3, 2), vec2(3, 2), 3, 135.0);
        float ring = gnoise(vec2(q.x * 46.0, uv.y * 2.0), vec2(46, 2), 136.0), fib = tfbm(vec2(q.x * 190.0, uv.y * 7.0), vec2(190, 7), 3, 137.0), fine = gnoise(vec2(q.x * 420.0, uv.y * 14.0), vec2(420, 14), 138.0);
        float where_ = smoothstep(.02, .30, gnoise(vec2(q.x * 21.0, uv.y * 3.0), vec2(21, 3), 139.0)), line = abs(gnoise(vec2(q.x * 30.0, uv.y * 1.0), vec2(30, 1), 140.0)), crack = where_ * smoothstep(.055, .012, line);
        m.h = saturate(.62 + .13 * ring + .20 * fib + .06 * fine - .5 * crack - .12 * knot);
        m.alb = vec3(.62, .60, .57) * (1.0 + .24 * ring + .34 * fib + .14 * fine) * (1.0 + .22 * tfbm(uv * vec2(5, 2), vec2(5, 2), 4, 141.0)) * mix(1.0, .22, crack);
        m.alb = mix(m.alb, vec3(.24, .17, .12), .8 * knot); m.rough = .74 + .12 * fib + .1 * crack; break; }
    case MAT_THATCH: {                                      // reed laid down the roof, v along it: thousands of thin stalks, in tufts, greyed on top, dark between
        float tuft = gnoise(uv * vec2(34, 7), vec2(34, 7), 151.0); vec2 q = uv + vec2(.010 * tuft + .004 * gnoise(uv * vec2(60, 24), vec2(60, 24), 152.0), 0);
        float top = 0.0, id = 0.0;
        for (int k = 0; k < 3; k++) {                       // three layers of stalks, each broken off somewhere along its length
            float n = 150.0 + 40.0 * float(k); vec2 g = vec2(q.x * n, uv.y * (7.0 + 2.0 * float(k)) + 3.0 * hash12(vec2(mod(floor(q.x * n), n), float(k) + 153.0))); float c = mod(floor(g.x), n), r = hash12(vec2(c, mod(floor(g.y), 7.0 + 2.0 * float(k)) + 17.0 * float(k) + 154.0));
            float across = sqrt(saturate(1.0 - sq((fract(g.x) - .5) * 2.1))), hh = across * (.45 + .55 * r) * smoothstep(0.0, .06, fract(g.y)); if (hh > top) { top = hh; id = r; } }
        m.h = saturate(.15 + .62 * top + .16 * tuft); float grey = saturate(.5 + 1.4 * tfbm(uv * vec2(6, 4), vec2(6, 4), 4, 155.0));
        m.alb = mix(vec3(.55, .43, .27), vec3(.45, .40, .32), grey) * (.62 + .75 * id) * (.22 + .92 * top); m.alb = mix(m.alb, vec3(.24, .17, .10), .5 * smoothstep(.1, .5, tfbm(uv * vec2(9, 3), vec2(9, 3), 4, 156.0))); m.rough = .92; break; }
    case MAT_TILE: {                                        // kawara roof: u across, v down the slope
        vec2 q = uv * vec2(8, 8);
        float row = floor(q.y), fx = fract(q.x), fy = fract(q.y);
        float id = hash12(vec2(floor(q.x), row) + 61.0);
        float round_ = sqrt(saturate(1.0 - sq((fx - 0.5) / 0.26)));
        float pan = 0.28 * sq((fx < 0.5 ? fx : 1.0 - fx) * 2.0);
        m.h = max(round_ * 0.75, 0.28 - pan) * (0.82 + 0.18 * fy);
        m.h *= smoothstep(0.0, 0.08, fy);
        float n = tfbm(uv * 20.0, vec2(20), 4, 62.0) + .5;
        m.alb = mix(vec3(.060, .066, .074), vec3(.145, .15, .155), saturate(n * .6 + id * .5)) * (0.5 + 0.5 * smoothstep(0.05, 0.4, m.h));
        m.alb = mix(m.alb, vec3(.10, .115, .05), smoothstep(.12, .42, tfbm(uv * 4.0, vec2(4), 5, 63.0)) * .6);
        m.rough = 0.5 + 0.3 * n; break; }
    case MAT_CLOTH: {
        vec2 q = uv * 128.0;
        float wx = abs(sin(q.x * PI)), wy = abs(sin(q.y * PI));
        float chk = fmod(floor(q.x) + floor(q.y), 2.0);
        float th = mix(wx, wy, chk);
        float slub = tfbm(uv * vec2(90, 8), vec2(90, 8), 3, 71.0) + tfbm(uv * vec2(8, 90), vec2(8, 90), 3, 72.0);
        m.h = th * .6 + slub * .25 + .2;
        m.alb = vec3(0.72 + 0.2 * th + 0.35 * slub) * (0.9 + 0.25 * tfbm(uv * 5.0, vec2(5), 4, 73.0)); m.rough = 0.92; break; }
    case MAT_MASONRY: {                                     // dressed stone, laid by hand: uneven joints, chipped arrises, cracks, odd stones
        vec2 q = uv * vec2(4, 6); float row = floor(q.y);
        q.x += hash12(vec2(fmod(row, 6.0), 88.0)) * 0.8 + 0.1;            // each course broken where it falls, not in a strict half-bond
        vec2 wob = 0.07 * vec2(tfbm(uv * 10.0, vec2(10), 3, 81.0), tfbm(uv * 10.0, vec2(10), 3, 82.0));
        vec2 f = fract(q + wob), c = wrapc(floor(q + wob), vec2(4, 6));
        float id = hash12(c + 83.0), id2 = hash12(c + 89.0);
        vec2 e2 = min(f, 1.0 - f) * vec2(1.5, 1);
        float chip = tfbm(uv * 30.0, vec2(30), 3, 84.0) + 0.6 * max(tfbm(uv * 70.0, vec2(70), 2, 94.0), 0.0);
        float e = smoothstep(0.01, 0.075 + 0.045 * id2, min(e2.x, e2.y) + 0.06 * chip);
        // a stone's face: some stand proud, some are sunk or tilted, a few are cracked across
        float tilt = (f.x - 0.5) * (id2 - 0.5) * 0.25 + (f.y - 0.5) * (id - 0.5) * 0.2;
        // one crack across about one stone in five: a wandering line at its own angle, petering out towards one end
        vec2 h = hash22(c + 97.0), dir = vec2(cos(h.x * 6.283), sin(h.x * 6.283)), rel = f - 0.5 - (h - 0.5) * 0.3;
        float along = dot(rel, dir), off = dot(rel, vec2(-dir.y, dir.x)) + 0.05 * tfbm(uv * 40.0, vec2(40), 3, 98.0);
        float crack = step(0.8, id2) * (1.0 - smoothstep(0.004, 0.018, abs(off))) * smoothstep(0.45, 0.1, abs(along + 0.15));
        float n = tfbm(uv * 12.0, vec2(12), 6, 85.0) + .5, pit = worley(uv * 50.0, vec2(50), 86.0, 1.0).x;
        m.h = 0.2 + e * (0.3 + 0.3 * id + tilt) + 0.2 * n + 0.05 * pit - 0.25 * crack * e;
        vec3 warm = vec3(.33, .30, .26), cool = vec3(.27, .28, .28);
        vec3 col = mix(vec3(.17, .163, .15), mix(cool, warm, id2), saturate(n * .7 + id * .4 - .1));
        col *= 0.8 + 0.4 * hash12(c + 96.0);                               // no two stones quite the same
        col = mix(col, vec3(.09, .085, .075), step(0.9, id) * 0.6);         // the odd dark, weathered one
        m.alb = mix(vec3(.095, .088, .066), col, e) * (1.0 - 0.5 * crack);
        m.alb = mix(m.alb, vec3(.10, .12, .045), smoothstep(.1, .45, tfbm(uv * 5.0, vec2(5), 5, 87.0) + .25 * (1.0 - e)) * .65); m.rough = .88; break; }
    case MAT_MOSS: {
        vec3 w = worley(uv * 46.0, vec2(46), 91.0, 1.0), w2 = worley(uv * 17.0, vec2(17), 92.0, 1.0);
        float n = tfbm(uv * 7.0, vec2(7), 5, 93.0) + .5;
        m.h = (1.0 - w.x) * .5 + (1.0 - w2.x) * .35 + n * .2;
        m.alb = mix(vec3(.028, .042, .010), vec3(.125, .155, .038), saturate(m.h * 1.3 - .45));
        m.alb = mix(m.alb, vec3(.18, .165, .05), smoothstep(.55, .9, n) * .5); m.rough = .97; break; }
    case MAT_STRAW: {                                       // u around, v along the strands
        float s = gnoise(uv * vec2(120, 5), vec2(120, 5), 101.0), s2 = gnoise(uv * vec2(48, 2), vec2(48, 2), 102.0);
        float ring = smoothstep(0.0, 0.12, abs(fract(uv.y * 10.0) - .5));
        m.h = .5 + .3 * s + .2 * s2; m.h *= .6 + .4 * ring;
        m.alb = mix(vec3(.20, .135, .06), vec3(.56, .43, .23), saturate(m.h + .1 * s2)) * (.55 + .45 * ring); m.rough = .75; break; }
    case MAT_PLASTER: {                                     // lime plaster, laid on by hand: trowel sweeps, blotches, pits, a few hairline cracks
        float big = tfbm(uv * 3.0, vec2(3), 5, 111.0), sweep = tfbm(uv * vec2(9, 2.5), vec2(9, 2.5), 4, 112.0);
        float fine = tfbm(uv * 40.0, vec2(40), 4, 113.0), pit = worley(uv * 60.0, vec2(60), 114.0, 1.0).x;
        vec3 w = worley(uv * 5.0, vec2(5), 115.0, 1.0);
        float crack = (1.0 - smoothstep(0.0, 0.012, w.y - w.x)) * step(0.7, hash12(floor(uv * 5.0 + 0.5) + 116.0)) * smoothstep(0.1, 0.3, tfbm(uv * 8.0, vec2(8), 3, 117.0) + 0.1);
        m.h = 0.5 + 0.12 * sweep + 0.06 * fine + 0.08 * big - 0.06 * smoothstep(0.07, 0.0, pit) * step(0.6, fine + 0.5) - 0.25 * crack;
        m.alb = vec3(1.0, 0.97, 0.9) * (0.86 + 0.12 * big + 0.05 * sweep + 0.03 * fine);
        m.alb = mix(m.alb, vec3(0.72, 0.66, 0.55), smoothstep(0.15, 0.45, tfbm(uv * 2.0, vec2(2), 4, 118.0)) * 0.45); // damp and dirt
        m.alb *= 1.0 - 0.45 * crack - 0.06 * smoothstep(0.07, 0.0, pit) * step(0.6, fine + 0.5); m.rough = 0.93; break; }
    }
    m.alb = max(m.alb, 0.0);
    return m;
}

const float matBump[MAT_COUNT] = float[MAT_COUNT]( 5.0, 4.0, 11.0, 2.0, 9.0, 10.0, 3.0, 9.0, 1.6, 10.0, 5.0, 4.0, 2.5, 7.0, 9.0 );

#pragma kernel gen_material_color
layout(location = 0) out vec4 o;
uniform uint U_layer;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    MatOut m = evalMaterial(U_layer, (vec2(id) + 0.5) / float(U_outSize.x));
    o = vec4(sqrt(saturate(m.alb)), saturate(m.h));
}
#pragma end
#pragma kernel gen_material_normal
layout(location = 0) out vec4 o;
uniform uint U_layer;
uniform ivec3 U_outSize;
uniform sampler2DArray U_c;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    int n = int(uint(U_outSize.x));
    #define H(dx, dy) texelFetch(U_c, ivec3((ivec2(id) + ivec2(dx, dy) + n) % n, U_layer), 0).w
    float hx = (H(1, 0) - H(-1, 0)) * 2.0 + H(1, 1) - H(-1, 1) + H(1, -1) - H(-1, -1);
    float hy = (H(0, 1) - H(0, -1)) * 2.0 + H(1, 1) - H(1, -1) + H(-1, 1) - H(-1, -1);
    float h0 = H(0, 0), ao = 0.0;
    for (int i = 0; i < 16; i++) { float a = float(i) * 2.4, r = 2.0 + float(i) * 1.7; ao += max(0.0, H(int(cos(a) * r), int(sin(a) * r)) - h0); }
    #undef H
    vec3 nn = normalize(vec3(-hx * matBump[U_layer] * 0.5, -hy * matBump[U_layer] * 0.5, 1));
    float rough = evalMaterial(U_layer, (vec2(id) + 0.5) / float(n)).rough;
    o = vec4(nn.xy * 0.5 + 0.5, rough, saturate(1.0 - ao / 16.0 * 4.5));
}
#pragma end

// ================================================================ foliage atlas (4 tiles: maple, ginkgo, cedar, shrub)
float sdSeg(vec2 p, vec2 a, vec2 b, inout float t) { vec2 pa = p - a, ba = b - a; t = saturate(dot(pa, ba) / dot(ba, ba)); return length(pa - ba * t); }

// returns >0 inside the leaf; vein gets the distance to the midrib
float leafShape(uint kind, vec2 p, float size, inout float vein) {
    p /= size;                                // stem at origin, leaf grows along +y, unit length
    vein = 1.0;
    if (kind == 0u) {                          // maple: pointed lobes around the stem
        p.y -= 0.18;
        float r = length(p), a = atan(p.x, p.y);
        float best = -1.0;
        for (int i = -3; i <= 3; i++) {
            float la = float(i) * 0.68, len = 0.86 - float(abs(i)) * 0.13;
            float d = a - la;
            float along = r * cos(d), across = abs(r * sin(d));
            float w = 0.145 * smoothstep(len, len * 0.35, along) * smoothstep(-0.1, 0.25, along) + 0.012;
            w *= 1.0 + 0.12 * sin(along * 60.0);
            if (along > 0.0 && along < len) { best = max(best, (w - across) * 6.0); vein = min(vein, across); }
        }
        return best;
    } else if (kind == 1u) {                   // ginkgo: fan
        float r = length(p), a = atan(p.x, p.y);
        float edge = 0.85 + 0.05 * sin(a * 11.0) - 0.22 * smoothstep(0.10, 0.0, abs(a));
        vein = abs(fract(a * 9.0) - 0.5) * 0.25;
        float fan = min(edge - r, (1.02 - abs(a)) * r);
        return r < 0.22 ? (0.02 - abs(p.x)) * 4.0 * step(0.0, p.y) : fan * 4.0;
    } else {                                  // oval leaf
        float w = 0.23 * sin(saturate(p.y) * PI) * (1.15 - 0.45 * p.y);
        vein = abs(p.x);
        return (p.y > 0.0 && p.y < 1.0) ? (w - abs(p.x)) * 5.0 : -1.0;
    }
}

// out0: rgb tint variation, a coverage.  out1: normal xy, thickness, ao
#pragma kernel gen_foliage
layout(location = 0) out vec4 o0;
layout(location = 1) out vec4 o1;
uniform uint U_layer;
uniform ivec3 U_outSize;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 uv = (vec2(id) + 0.5) / float(U_outSize.x);
    vec2 p = uv * 2.0 - 1.0; p.y = -p.y;        // y up, branch enters from the bottom centre
    vec4 c = vec4(0.5, 0.5, 0.5, 0); vec3 n = vec3(0, 0, 1); float ao = 1.0, thick = 0.5;
    if (U_layer == 2u) {                         // cedar spray: a twig with side twigs that fork again, each a slender rope of short needles that curve forward
        float top = -1.0;
        for (int b = 0; b < 12; b++) {
            float hb = hash11(float(b) * 1.7 + .3), hc = hash11(float(b) + 4.0), s = (b & 1) == 0 ? 1.0 : -1.0, y0 = -.90 + .128 * float(b) + .05 * (hc - .5);
            vec2 a = vec2(.02 * sin(y0 * 5.0), y0), d = b == 11 ? vec2(.05, 1) : normalize(vec2(s, .45 + .9 * hc + .05 * float(b)));
            float L = b == 11 ? .40 : (.98 - .052 * float(b)) * (.50 + .55 * hb);
            for (int k = 0; k < 5; k++) {                // the side twig itself, then its forks to both sides
                float at = k == 0 ? 0.0 : .14 + .15 * float(k) + .05 * hash11(float(b * 7 + k)), sk = (k & 1) == 0 ? 1.0 : -1.0, lk = k == 0 ? L : L * (.50 - .06 * float(k)) * (.55 + .7 * hash11(float(b * 11 + k)));
                float turn = k == 0 ? 0.0 : sk * (.55 + .25 * hash11(float(b * 5 + k))); vec2 dk = vec2(d.x * cos(turn) - d.y * sin(turn), d.x * sin(turn) + d.y * cos(turn)), o = a + d * L * at;
                vec2 rel = p - o; float along = clamp(dot(rel, dk), 0.0, lk), t = along / lk; vec2 mid = o + dk * along + vec2(0, .10 * lk * t * t); rel = p - mid;   // its end turns up to the light
                float side = dot(rel, vec2(-dk.y, dk.x)), ds = length(rel), id = float(b * 40 + k);
                float slant = (along - abs(side) * 1.25) * 40.0, cell = floor(slant) + (side > 0.0 ? 211.0 : 0.0) + id * 97.0, hn = hash11(cell), nl = .034 * (1.0 - .45 * t) * (.65 + .7 * hn);
                float needle = abs(fract(slant) - .5); bool on = ds < .010 * (1.0 - .6 * t) || (ds < nl && needle < .46 * (1.0 - .62 * ds / nl)); if (!on) continue;
                float level = float(k) * .1 + hash11(id) + .3 * hn; if (level < top) continue; top = level;
                float v = .50 + .30 * smoothstep(0.0, nl, ds) + .30 * t + .22 * (hn - .5) + .16 * (hash11(id + 3.0) - .5); c = vec4(v * .98, v, v * .92, 1);
                n = normalize(vec3(vec2(-dk.y, dk.x) * clamp(side / .03, -1.0, 1.0) * .75, 1)); ao = .5 + .5 * smoothstep(0.0, .026, ds) * (.6 + .4 * t);
            }
        }
        float ds = abs(p.x - .02 * sin(p.y * 5.0)); if (p.y < .7 && ds < .014 * (1.0 - .5 * (p.y + 1.0) * .5)) { c = vec4(.42, .33, .26, 1); thick = 0.0; n = vec3(0, 0, 1); ao = .7; }
        if (max(abs(p.x), abs(p.y)) > .985) c.a = 0.0;
    } else {
        uint kind = U_layer == 3u ? 2u : U_layer;
        int N = kind == 0u ? 66 : (kind == 1u ? 84 : 84);
        // twigs first
        for (int b = 0; b < 3; b++) {
            float a = (float(b - 1)) * 0.55 + .1; float t;
            float ds = sdSeg(p, vec2(0, -1), vec2(sin(a), cos(a)) * (0.8 + .2 * hash11(float(b))) + vec2(0, -0.35), t);
            if (ds < 0.010 * (1.0 - 0.8 * t)) { c = vec4(0.42, 0.34, 0.3, 1); thick = 0.0; n = vec3(0, 0, 1); }
        }
        for (int i = 0; i < N; i++) {
            vec4 h = hashCell(ivec2(i, U_layer), 77u), h2 = hashCell(ivec2(i, U_layer), 78u);
            float ra = h.x * 2.0 * PI, rr = sqrt(h.y) * 0.84 * (0.72 + 0.28 * sin(ra * 5.0 + float(U_layer)));
            vec2 pos = vec2(cos(ra), sin(ra)) * rr + vec2(0, 0.02);
            vec2 outw = normalize(pos - vec2(0, -0.9));
            float ang = atan(outw.x, outw.y) + (h.z - 0.5) * 1.9;
            float size = (kind == 0u ? 0.235 : kind == 1u ? 0.165 : 0.19) * (0.7 + 0.5 * h.w);
            vec2 q = p - pos; q = vec2(q.x * cos(ang) - q.y * sin(ang), q.x * sin(ang) + q.y * cos(ang));
            float fore = 0.65 + 0.35 * h2.x; q.x /= fore;
            float vein; float s = leafShape(kind, q, size, vein);
            if (s > 0.0) {
                float depth = float(i) / float(N);
                float v = 0.6 + 0.35 * depth + 0.3 * (h2.y - 0.5);
                c.rgb = vec3(v, v * (0.82 + 0.36 * h2.z), v) * (vein < 0.018 ? 1.18 : 1.0);
                c.a = 1.0; thick = 1.0;
                vec2 tilt = vec2(h2.w - 0.5, h2.x - 0.5) * 1.5;
                tilt += vec2(q.x / size, 0) * 0.5;
                n = normalize(vec3(tilt, 1)); ao = 0.55 + 0.45 * depth;
            }
        }
        if (max(abs(p.x), abs(p.y)) > 0.985) c.a = 0.0;
    }
    o0 = vec4(saturate(c.rgb), c.a);
    o1 = vec4(n.xy * 0.5 + 0.5, thick, ao);
}
#pragma end
// colour-dilating, coverage-preserving downsample
#pragma kernel foliage_mip
layout(location = 0) out vec4 o0;
uniform uvec4 U_k;
uniform ivec3 U_outSize;
uniform sampler2DArray U_s0;
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec4 acc = vec4(0); vec3 any3 = vec3(0); float wa = 0.0;
    for (uint y = 0u; y < 2u; y++) for (uint x = 0u; x < 2u; x++) { vec4 c = texelFetch(U_s0, ivec3(id * 2u + uvec2(x, y), U_k.x), 0); acc += vec4(c.rgb * c.a, c.a); any3 += c.rgb; wa += c.a; }
    vec3 rgb = wa > 0.001 ? acc.rgb / wa : any3 / 4.0;
    o0 = vec4(rgb, saturate(acc.a / 4.0 * 1.13));
}
#pragma end
