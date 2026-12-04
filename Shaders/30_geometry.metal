// ================================================================ terrain
kernel void gen_normals(texture2d<float> h [[texture(0)]], texture2d<float, access::write> o [[texture(1)]], uint2 id [[thread_position_in_grid]]) {
    float2 p = ((float2(id) + 0.5f) / float(o.get_width()) - 0.5f) * WORLD_SIZE;
    float3 n = terrainNormal(h, p, 1.5f);
    o.write(float4(n.xz, 0, 0), id);
}
inline float3 normalAt(texture2d<float> nt, float2 xz) { float2 n = nt.sample(sLin, worldToUV(xz), level(0)).xy; return float3(n.x, sqrt(saturate(1 - dot(n, n))), n.y); }

// Colour of the meadow. Shared by blades and by the terrain far away so both always agree
struct GrassLook { float3 root, tip; float height; float lush; };
inline GrassLook grassLook(float2 xz, texture2d<float> noise) {
    GrassLook g;
    float a = noise.sample(sLinRep, xz / 230.0f, level(0)).x, b = noise.sample(sLinRep, xz / 47.0f + .3f, level(0)).w, c = noise.sample(sLinRep, xz / 13.0f, level(0)).x;
    float gold = smoothstep(0.36f, 0.66f, a * 0.55f + b * 0.45f + (c - .5f) * 0.22f);
    g.lush = 1 - gold;
    float3 tipG = float3(.175f, .215f, .042f), tipA = float3(.46f, .315f, .095f), tipR = float3(.42f, .205f, .075f);
    g.tip = mix(tipG, tipA, gold);
    g.tip = mix(g.tip, tipR, smoothstep(.56f, .74f, b) * 0.55f * gold);
    g.root = mix(float3(.042f, .058f, .013f), float3(.10f, .078f, .026f), gold);
    g.height = 0.42f + 0.44f * smoothstep(.3f, .7f, b) + 0.22f * (c - .3f) + 0.12f * gold;
    return g;
}
inline float grassMask(float2 xz, float h, float3 n, float4 ctrl, float2 trees, texture2d<float> noise) {
    float m = smoothstep(0.70f, 0.82f, n.y);
    float e = (noise.sample(sLinRep, xz / 9.0f, level(0)).x - 0.5f);
    m *= smoothstep(0.75f, 1.35f, h + e * 1.1f);
    m *= 1 - smoothstep(0.08f, 0.6f, ctrl.x + e * 0.35f * step(0.02f, ctrl.x));
    m *= 1 - ctrl.w;
    m *= 1 - 0.55f * trees.x;
    m *= 1 - smoothstep(150, 230, h + e * 50);
    return m;
}

struct TerrOut { float4 pos [[position]]; float3 wp; float4 cur, prev; };
vertex TerrOut terrain_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], constant TerrainNode* nodes [[buffer(1)]], texture2d<float> H [[texture(0)]]) {
    const int G = 32; float4 nd = nodes[iid].origin;
    float2 g = float2(vid % (G + 1), vid / (G + 1));
    float2 xz = nd.xy + g * nd.z / G;
    float h0 = heightBilinear(H, xz);
    float dist = distance(float3(xz.x, h0, xz.y), u.camPos.xyz);
    float k = saturate((dist - nd.w * 0.72f) / (nd.w * 0.25f));
    float2 fr = fract(g * 0.5f) * 2; xz -= fr * k * nd.z / G;     // CDLOD morph to the parent grid
    float3 wp = float3(xz.x, heightAt(H, xz), xz.y);
    TerrOut o; o.wp = wp; o.pos = u.viewProj * float4(wp, 1); o.cur = u.viewProjNJ * float4(wp, 1); o.prev = u.prevViewProjNJ * float4(wp, 1); return o;
}

struct Surf { float3 alb; float3 nts; float h, rough, ao; };       // nts: tangent-space normal
inline Surf sampleMat(texture2d_array<float> C, texture2d_array<float> Nn, uint l, float2 uv) {
    float4 c = C.sample(sLinRep, uv, l), n = Nn.sample(sLinRep, uv, l); Surf s; s.alb = sq(c.rgb); s.h = c.a;
    s.nts.xy = n.xy * 2 - 1; s.nts.z = sqrt(saturate(1 - dot(s.nts.xy, s.nts.xy))); s.rough = n.z; s.ao = n.w; return s;
}
inline Surf mixS(Surf a, Surf b, float k) { a.alb = mix(a.alb, b.alb, k); a.nts = mix(a.nts, b.nts, k); a.h = mix(a.h, b.h, k); a.rough = mix(a.rough, b.rough, k); a.ao = mix(a.ao, b.ao, k); return a; }
inline float hblend(float ha, float hb, float w) { float d = 0.18f; float a = ha + 1 - w, b = hb + w; float m = max(a, b) - d; float x = max(a - m, 0.0f), y = max(b - m, 0.0f); return (w <= 0) ? 0 : (w >= 1 ? 1 : y / (x + y + 1e-5f)); }
// two scales blended with noise hide the tiling
inline Surf detile(texture2d_array<float> C, texture2d_array<float> Nn, uint l, float2 uv, float k) {
    Surf a = sampleMat(C, Nn, l, uv), b = sampleMat(C, Nn, l, float2(uv.y, -uv.x) * 0.41f + 0.37f);
    b.nts.xy = float2(-b.nts.y, b.nts.x); return mixS(a, b, smoothstep(0.35f, 0.65f, k + (b.h - a.h) * 0.25f));
}

fragment GBuf terrain_fs(TerrOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d<float> Nt [[texture(1)]], texture2d<float> noise [[texture(2)]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> Nn [[texture(4)]],
                         texture2d<float> ctrlT [[texture(5)]], texture2d<float> treeT [[texture(6)]]) {
    float3 p = in.wp; float2 xz = p.xz; float dist = distance(p, u.camPos.xyz);
    float3 N = normalAt(Nt, xz); float4 ctrl = ctrlT.sample(sLin, worldToUV(xz)); float2 tr = treeT.sample(sLin, worldToUV(xz)).xy;
    float n1 = noise.sample(sLinRep, xz / 37.0f).x, n2 = noise.sample(sLinRep, xz / 7.3f).w, n3 = noise.sample(sLinRep, xz / 310.0f).x;
    float slope = 1 - N.y;
    GrassLook gl = grassLook(xz, noise);
    float gm = grassMask(xz, p.y, N, ctrl, tr, noise);

    Surf s = detile(C, Nn, MAT_SOIL, xz / 2.6f, n2);
    Surf moss = detile(C, Nn, MAT_MOSS, xz / 2.1f, n1);
    float mossW = smoothstep(0.46f, 0.62f, n1 + tr.x * 0.22f - ctrl.x * .4f);
    s = mixS(s, moss, hblend(s.h, moss.h, mossW * 0.85f));
    // fallen leaves below the canopies
    if (tr.x > 0.02f) {
        float lv = 0; float3 lc = 0;
        for (int k = 0; k < 3; k++) {                           // three overlapping layers of leaves, one per cell
            float ra = k * 1.1f; float2 q = float2(xz.x * cos(ra) - xz.y * sin(ra), xz.x * sin(ra) + xz.y * cos(ra)) * (8.0f + k) + k * 37.7f; float2 c = floor(q), f = fract(q) - 0.5f; float4 h = hashCell(int2(c), 40 + k);
            if (h.x > tr.x * 1.25f) continue; f -= (h.yz - .5f) * 0.3f; float an = h.w * 6.283f; f = float2(f.x * cos(an) - f.y * sin(an), f.x * sin(an) + f.y * cos(an)); float vn; float s = leafShape(tr.y > 0.5f ? 1 : 0, f + float2(0, 0.32f), 0.72f, vn);
            if (s > 0) { float h5 = fract(h.x * 917.3f); lv = 1; lc = mix(float3(.40f, .040f, .012f), float3(.56f, .31f, .035f), saturate(tr.y * 1.1f + (h5 - .5f) * .5f)) * (0.40f + 0.8f * fract(h.y * 77.1f)) * (vn < .02f ? 1.25f : 1.0f); } }
        float3 la = mix(float3(.40f, .040f, .012f), float3(.56f, .31f, .035f), saturate(tr.y * 1.1f)) * .75f;
        float far = saturate(dist / 32); lc = mix(lc, la, lv > 0 ? far : 1.0f); lv = mix(lv, 0.5f * tr.x, far);
        s.alb = mix(s.alb, lc, lv * 0.9f);
    }
    // shore
    float shoreW = smoothstep(1.75f, 0.75f, p.y + (n2 - 0.5f) * 1.3f);
    if (shoreW > 0) { Surf pb = detile(C, Nn, MAT_PEBBLE, xz / 1.7f, n1); s = mixS(s, pb, hblend(s.h, pb.h, shoreW)); gl.tip = mix(gl.tip, pb.alb, shoreW); }
    if (ctrl.x > 0.01f) { Surf pa = detile(C, Nn, MAT_PATH, xz / 2.3f, n2); s = mixS(s, pa, hblend(s.h, pa.h, ctrl.x)); }
    // far meadow takes over the average look of the blades
    float farG = smoothstep(60, 230, dist) * gm;
    float3 meadow = mix(gl.root, gl.tip, 0.62f) * (0.78f + 0.5f * n2);
    float under = gm * (1 - farG);
    s.alb = mix(s.alb * (1 - 0.35f * under), meadow, max(farG, 0.35f * gm)); s.nts = normalize(mix(s.nts, float3(0, 0, 1), farG * .8f)); s.ao = mix(s.ao, 1.0f, farG);
    float transl = farG * 0.55f;
    // conifer-covered slopes out of instancing range
    float forest = smoothstep(0.42f, 0.56f, noise.sample(sLinRep, xz / 620.0f + .17f).x) * smoothstep(330, 230, p.y + (n1 - .5f) * 90) * smoothstep(0.55f, 0.70f, N.y) * smoothstep(900, 1250, dist);
    s.alb = mix(s.alb, float3(.034f, .046f, .02f) * (0.6f + 0.9f * n2), forest * 0.9f);

    float3 nrm = normalize(N + float3(s.nts.x, 0, s.nts.y) * 0.85f);

    // rock: triplanar, steep slopes and altitude
    float rk = smoothstep(0.185f, 0.30f, slope + (n1 - 0.5f) * 0.16f + (n2 - .5f) * 0.08f + smoothstep(200, 420, p.y) * 0.1f);
    if (rk > 0.002f) {
        float sc = dist > 350 ? 1 / 46.0f : 1 / 7.5f;
        float bl = smoothstep(250, 500, dist);
        float3 w = pow(abs(N), 5); w /= w.x + w.y + w.z;
        Surf r; float3 rn = 0; r.alb = 0; r.h = 0; r.ao = 0; r.rough = 0;
        for (int k = 0; k < 3; k++) {
            if (w[k] < 0.03f) continue;
            float2 q = k == 0 ? p.zy : k == 1 ? p.xz : p.xy;
            Surf a = sampleMat(C, Nn, MAT_ROCK, q / 7.5f); Surf b = sampleMat(C, Nn, MAT_ROCK, q / 46.0f);
            Surf e = sampleMat(C, Nn, MAT_ROCK, q / 210.0f + 0.31f); Surf t = mixS(mixS(a, b, 0.35f + 0.45f * bl), e, 0.15f + 0.45f * bl); t.alb *= mix(1.0f, 0.55f + 1.1f * e.h * b.h * 1.6f, bl);
            r.alb += t.alb * w[k]; r.h += t.h * w[k]; r.ao += t.ao * w[k]; r.rough += t.rough * w[k];
            rn += w[k] * (k == 0 ? float3(0, t.nts.y, t.nts.x) : k == 1 ? float3(t.nts.x, 0, t.nts.y) : float3(t.nts.x, t.nts.y, 0));
        }
        (void)sc;
        float strata = noise.sample(sLinRep, float2(n3 * 0.4f, p.y / 55.0f)).x; r.alb *= 0.65f + 0.7f * strata; r.alb *= mix(float3(1), float3(1.12f, 1.0f, .86f), n1);
        float k = hblend(s.h, r.h, rk);
        s.alb = mix(s.alb, r.alb, k); s.rough = mix(s.rough, r.rough, k); s.ao = mix(s.ao, r.ao, k); transl *= 1 - k;
        nrm = normalize(mix(nrm, normalize(N + rn * (1.1f + 1.3f * bl)), k));
    }
    // snow
    N = normalize(N); float3 Nb = normalize(normalAt(Nt, xz + float2(9, 0)) + normalAt(Nt, xz - float2(9, 0)) + normalAt(Nt, xz + float2(0, 9)) + normalAt(Nt, xz - float2(0, 9)) + N);
    float sn = smoothstep(255, 375, p.y + (n1 - 0.5f) * 110 + (n3 - .5f) * 120) * smoothstep(0.52f, 0.70f, Nb.y * .75f + N.y * .25f + (n2 - .5f) * .14f);
    if (sn > 0.002f) { s.alb = mix(s.alb, float3(.78f, .82f, .88f), sn); s.rough = mix(s.rough, 0.6f, sn); nrm = normalize(mix(nrm, N, sn * 0.75f)); transl *= 1 - sn; s.ao = mix(s.ao, 1.0f, sn * .7f); }
    // wet band at the waterline
    float wet = smoothstep(0.42f, 0.02f, p.y + (n2 - .5f) * .16f); s.alb *= mix(1.0f, 0.45f, wet); s.rough = mix(s.rough, 0.18f, wet * 0.9f);
    float cover = (1 - 0.45f * tr.x) * (1 - 0.75f * forest) * smoothstep(0.05f, 0.5f, p.y); weatherSurface(s.alb, s.rough, nrm, transl, p, N, 1 - 0.6f * rk, cover, u, noise);
    // puddles collect in the flat, worn parts
    if (u.weather.w > 0.05f && dist < 260) { float pn = noise.sample(sLinRep, xz / 6.1f + .2f).x * .62f + noise.sample(sLinRep, xz / 2.2f).w * .38f + 0.10f * ctrl.x - 0.35f * gm - s.h * 0.10f; float pud = smoothstep(0.66f - 0.15f * u.weather.w, 0.70f - 0.15f * u.weather.w, pn) * smoothstep(0.972f, 0.992f, N.y) * (1 - u.weather.z) * smoothstep(0.1f, 0.6f, u.weather.w);
        if (pud > 0) { float2 rg = rainRipple(xz, u.camPos.w, u.weather.x) * smoothstep(22, 6, dist) * u.weather.x; s.alb = mix(s.alb, s.alb * .42f, pud); s.rough = mix(s.rough, 0.05f, pud); nrm = normalize(mix(nrm, normalize(float3(-rg.x, 1, -rg.y)), pud)); transl *= 1 - pud; s.ao = mix(s.ao, 1.0f, pud); } }
    // footprints pressed into the snow
    if (u.weather.z > 0.12f && distance(xz, u.player.xz) < 24) { float dent = 0; float2 dg = 0;
        for (uint i = 0; i < u.counts.y; i++) { float2 d = xz - u.steps[i].xz; if (dot(d, d) > 0.09f) continue; float a = u.steps[i].w, c = cos(a), sn2 = sin(a); float2 q = float2(d.x * c - d.y * sn2, d.x * sn2 + d.y * c) / float2(0.062f, 0.145f); float r = length(q); float k = smoothstep(1.25f, 0.8f, r); dent = max(dent, k); dg += (d / 0.12f) * smoothstep(.65f, 1.0f, r) * smoothstep(1.45f, 1.05f, r); }
        float k = smoothstep(.12f, .5f, u.weather.z) * step(0.3f, s.alb.b); s.alb *= 1 - 0.42f * dent * k; s.ao *= 1 - 0.35f * dent * k; nrm = normalize(nrm + float3(dg.x, 0, dg.y) * 0.9f * k); }
    GBuf o; o.albedo = float4(sqrt(saturate(s.alb)), s.ao * (1 - 0.35f * under) * (1 - 0.35f * tr.x)); o.normal = octEnc(nrm); o.mat = float4(s.rough, transl, 0, 0.5f); o.motion = motionVec(in.cur, in.prev); return o;
}

// ================================================================ GPU-driven grass
// ids: x ring index, y blade capacity, z first instance, w grid dimension. grid: xy origin cell, z spacing, w type. range: r0 r1 fade
kernel void grass_cull(constant Frame& u [[buffer(0)]], constant GrassRing& r [[buffer(1)]], constant Frustum& fr [[buffer(2)]], device GrassBlade* out [[buffer(3)]], device atomic_uint* count [[buffer(4)]],
                       texture2d<float> H [[texture(0)]], texture2d<float> Nt [[texture(1)]], texture2d<float> noise [[texture(2)]], texture2d<float> ctrlT [[texture(3)]], texture2d<float> treeT [[texture(4)]], uint2 id [[thread_position_in_grid]]) {
    int2 cell = int2(r.grid.xy) + int2(id); float4 h = hashCell(cell, r.ids.x + 11);
    float2 xz = (float2(cell) + h.xy) * r.grid.z;
    float d = distance(xz, u.camPos.xz);
    if (d > r.range.y || d < r.range.x) return;
    float3 rough3 = float3(xz.x, u.camPos.y, xz.y); (void)rough3;
    float y = heightAt(H, xz); float3 p = float3(xz.x, y, xz.y);
    for (int i = 0; i < 5; i++) if (dot(fr.planes[i].xyz, p + float3(0, .4f, 0)) + fr.planes[i].w < -1.3f) return;
    float3 n = normalAt(Nt, xz); float4 c = ctrlT.sample(sLin, worldToUV(xz), level(0)); float2 tr = treeT.sample(sLin, worldToUV(xz), level(0)).xy;
    float m = grassMask(xz, y, n, c, tr, noise); float4 h2 = hashCell(cell, r.ids.x + 37);
    float fade = smoothstep(r.range.x, r.range.x + r.range.z, d + 1e-3f) * (1 - smoothstep(r.range.y - r.range.w, r.range.y, d));
    if (r.range.x <= 0) fade = 1 - smoothstep(r.range.y - r.range.w, r.range.y, d);
    GrassLook gl = grassLook(xz, noise); GrassBlade b; int type = int(r.grid.w);
    if (type == 0) {
        if (h2.x > m * (1 - 0.82f * u.weather.z)) return;                                                          // snow buries most blades
        float hh = gl.height * (0.55f + 0.75f * h2.y) * (0.45f + 0.55f * m) * (1 - 0.35f * tr.x);
        hh *= (1 - 0.55f * smoothstep(0.0f, 0.55f, c.y) * (c.y > 0 ? 1 : 0)) * (1 - 0.42f * u.weather.z);                                       // shorter towards the path
        b.b = float4(hh * fade, 0.0085f * (0.75f + 0.5f * h2.z) * (r.grid.z / 0.105f) * 0.62f + 0.0035f, h2.w, 0);
    } else if (type == 1) {                                     // pampas grass
        float pn = noise.sample(sLinRep, xz / 61.0f + .71f, level(0)).x; float pm = smoothstep(0.53f, 0.63f, pn + 0.05f * smoothstep(4.0f, 1.0f, y)) * m * (1 - smoothstep(.45f, .8f, c.y));
        if (h2.x > pm * 0.85f) return;
        b.b = float4((0.95f + 0.75f * h2.y) * fade, 0.050f * (0.8f + .5f * h2.z), h2.w, 1);
    } else {                                                    // red spider lilies line the path and the groves
        float pn = noise.sample(sLinRep, xz / 23.0f + .23f, level(0)).w; float pm = smoothstep(0.53f, 0.62f, pn) * saturate(smoothstep(.22f, .62f, c.y) + tr.x * .7f) * m;
        if (h2.x > pm * 0.75f) return;
        b.b = float4((0.40f + 0.22f * h2.y) * fade * (1 - 0.8f * u.weather.z), 0.115f * (0.8f + .4f * h2.z), h2.w, 2);
    }
    if (b.b.x < 0.02f) return;
    b.a = float4(p, h.z * 6.2831853f);
    uint i = atomic_fetch_add_explicit(count + r.ids.x * 5 + 1, 1, memory_order_relaxed);
    if (i < r.ids.y) out[r.ids.z + i] = b;
}
kernel void grass_args(device uint* a [[buffer(0)]], constant U4* caps [[buffer(1)]], uint id [[thread_position_in_grid]]) { a[id * 5 + 1] = min(a[id * 5 + 1], caps[id].x); }

struct GrassOut { float4 pos [[position]]; float3 n; float3 col; float2 uv; float4 cur, prev; float ao, transl; float kind [[flat]]; float hash [[flat]]; };
inline float3 bladePoint(float3 root, float h, float2 lean, float t) {
    float3 tip = normalize(float3(lean.x, 1.0f, lean.y)) * h; float3 mid = float3(lean.x * 0.16f * h, h * 0.58f, lean.y * 0.16f * h);
    return root + 2 * t * (1 - t) * mid + t * t * tip;
}
vertex GrassOut grass_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], device const GrassBlade* blades [[buffer(1)]], constant uint4& seg [[buffer(2)]], texture2d<float> noise [[texture(0)]], texture2d<float> Nt [[texture(1)]]) {
    GrassBlade b = blades[iid + seg.y]; float h = b.b.x; float3 root = b.a.xyz; int kind = int(b.b.w);
    uint n = seg.x; float t = float(vid / 2) / n; float s = (vid & 1) ? 1 : -1;
    if (kind == 0 && vid == n * 2) { t = 1; s = 0; }
    float2 f = float2(cos(b.a.w), sin(b.a.w));
    float flex = kind == 0 ? 1.35f : (kind == 1 ? 0.62f : 0.35f);
    float bend = (kind == 0 ? 0.30f + 0.65f * fract(b.b.z * 7.3f) : 0.16f);
    float ph = b.b.z * 6.28f;
    float2 w0 = windField(root.xz, u.camPos.w, u, noise), w1 = windField(root.xz, u.prevCamPos.w, u, noise);
    w0 += f.yx * 0.085f * sin(u.camPos.w * 5.2f + ph + root.x) * length(w0); w1 += f.yx * 0.085f * sin(u.prevCamPos.w * 5.2f + ph + root.x) * length(w1);
    float2 l0 = f * bend + w0 * flex, l1 = f * bend + w1 * flex;
    float2 dp = root.xz - u.player.xz; float pd = length(dp); float push = smoothstep(0.75f, 0.15f, pd) * step(abs(root.y - u.player.y), 1.5f);
    l0 += dp / max(pd, .05f) * push * 2.6f;
    float2 dq = root.xz - u.prevPlayer.xz; float qd = length(dq); l1 += dq / max(qd, .05f) * smoothstep(0.75f, 0.15f, qd) * step(abs(root.y - u.prevPlayer.y), 1.5f) * 2.6f;
    float3 p0 = bladePoint(root, h, l0, t), p1 = bladePoint(root, h, l1, t);
    float3 tan = normalize(bladePoint(root, h, l0, t + 0.06f) - bladePoint(root, h, l0, t - 0.06f));
    float dist = distance(root, u.camPos.xyz); float3 V = normalize(u.camPos.xyz - p0);
    float3 side = float3(-f.y, 0, f.x);
    float3 camSide = normalize(cross(tan, V));
    side = normalize(mix(side, camSide * sign(dot(camSide, side) + 1e-4f), kind == 0 ? 0.45f : 0.95f));
    float minW = dist * length(u.camRight.xyz) * u.renderSize.z * (kind == 0 ? 0.95f : 0.0f);
    float w = b.b.y;
    if (kind == 0) w = max(w * (1 - t * t * 0.9f), minW * (1 - t * 0.6f)); 
    if (kind != 0) w = max(w, dist * length(u.camRight.xyz) * u.renderSize.z * 0.6f);
    p0 += side * s * w; p1 += side * s * w;
    float3 nb = normalize(cross(side, tan)); if (dot(nb, V) < 0) nb = -nb;
    nb = normalize(nb + side * s * 0.55f);
    float3 tn = normalAt(Nt, root.xz);
    GrassOut o; o.n = normalize(mix(nb, tn, 0.45f + 0.4f * saturate(dist / 90)));
    GrassLook gl = grassLook(root.xz, noise);
    float v = 0.72f + 0.56f * b.b.z;
    o.col = mix(gl.root, gl.tip * v, pow(t, 0.85f)); o.col = mix(o.col, o.col * float3(1.25f, .95f, .6f), step(0.86f, fract(b.b.z * 13.7f)));
    float sk = u.weather.z * 0.8f * smoothstep(-0.1f, 0.8f, t) * (0.72f + 0.28f * fract(b.b.z * 5.1f)); o.col = mix(o.col, float3(.78f, .83f, .90f), sk); o.col *= 1 - 0.28f * u.weather.w * (1 - sk);
    o.ao = mix(0.22f, 1.0f, smoothstep(0.0f, 0.85f, t)); o.ao = mix(o.ao, 0.45f + .55f * t, saturate(dist / 120)); o.ao = mix(o.ao, 1.0f, 0.7f * u.weather.z); o.transl = 0.75f * t + .1f;
    o.uv = float2(s, t); o.kind = kind; o.hash = b.b.z;
    o.pos = u.viewProj * float4(p0, 1); o.cur = u.viewProjNJ * float4(p0, 1); o.prev = u.prevViewProjNJ * float4(p1, 1); return o;
}
fragment GBuf grass_fs(GrassOut in [[stage_in]], constant Frame& u [[buffer(0)]]) {
    GBuf o; o.albedo = float4(sqrt(saturate(in.col * (0.9f + 0.2f * smoothstep(0.0f, 0.4f, abs(in.uv.x))))), in.ao); o.normal = octEnc(normalize(in.n)); o.mat = float4(mix(0.52f, 0.28f, u.weather.w * (1 - u.weather.z)), in.transl * (1 - 0.6f * u.weather.z), 0, 0.35f); o.motion = motionVec(in.cur, in.prev); return o;
}
fragment GBuf plume_fs(GrassOut in [[stage_in]], constant Frame& u [[buffer(0)]]) {
    if (in.pos.z > 0.0f && smoothstep(0.5f, 1.8f, 1 / in.pos.w) < ign(in.pos.xy, u.params.x)) discard_fragment();
    float t = in.uv.y, x = in.uv.x; float3 col = in.col; float tr = in.transl;
    if (in.kind < 1.5f) {
        if (t > 0.6f) {
            float k = (t - 0.6f) / 0.4f; float prof = sin(pow(k, 0.75f) * PI) * 0.95f + 0.05f;
            float st = gnoise(float2((abs(x) * 1.1f - k * 5.5f) * 7, x * 2.5f + in.hash * 50), 4096, 3) + 0.6f * gnoise(float2(x * 9 + in.hash * 31, (k * 9 - abs(x) * 5) * 3), 4096, 5);
            if (abs(x) > 0.09f && abs(x) > prof * (0.62f + 0.55f * st)) discard_fragment();
            col = mix(float3(.50f, .40f, .27f), float3(.82f, .74f, .60f), saturate(.5f + st * .6f + k * .3f)) * (0.8f + .3f * in.hash); tr = 1.0f;
        } else { if (abs(x) > .085f) discard_fragment(); col = float3(.32f, .25f, .10f); }
    } else {
        if (t > 0.6f) {                                         // curled petals radiating from the stem top
            float2 q = float2(x, (t - 0.80f) / 0.20f); float r = length(q), a = atan2(q.y, q.x) + in.hash * 6;
            float pet = abs(fract(a * 1.75f + 0.35f * r) - 0.5f); float fil = abs(fract(a * 3.2f - 0.2f * r) - 0.5f);
            bool inside = (pet < 0.21f * (1.15f - r) + 0.03f && r < 0.86f) || (fil < 0.05f && r < 1.0f) || (abs(x) < 0.07f && q.y < 0);
            if (!inside) discard_fragment();
            col = mix(float3(.34f, .008f, .012f), float3(.78f, .035f, .025f), smoothstep(0.1f, .9f, r)); tr = .6f;
            if (abs(x) < 0.07f && q.y < -.15f) col = float3(.10f, .16f, .04f);
        } else { if (abs(x) > .05f) discard_fragment(); col = float3(.085f, .14f, .035f); }
    }
    col = mix(col, float3(.80f, .84f, .90f), u.weather.z * smoothstep(.5f, 1.0f, t) * .7f); col *= 1 - .25f * u.weather.w;
    GBuf o; o.albedo = float4(sqrt(saturate(col)), mix(0.35f, 1.0f, t)); o.normal = octEnc(normalize(in.n)); o.mat = float4(0.75f, tr, 0, 0.25f); o.motion = motionVec(in.cur, in.prev); return o;
}

// ================================================================ meshes
struct MeshOut { float4 pos [[position]]; float3 wp, op, n, on; float2 uv; float4 col; float4 cur, prev; uint mat [[flat]]; float fade [[flat]]; float4 q [[flat]]; };
inline float3 nv(float4 q, float x, float y, float z) { return qrot(q, float3(x, y, z)); }
vertex MeshOut mesh_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], device const MeshVertex* v [[buffer(1)]], device const Instance* inst [[buffer(2)]]) {
    device const MeshVertex& a = v[vid]; Instance I = inst[iid]; MeshOut o;
    o.op = float3(a.px, a.py, a.pz) * I.posScale.w; o.on = float3(a.nx, a.ny, a.nz); o.wp = qrot(I.quat, o.op) + I.posScale.xyz; o.n = qrot(I.quat, o.on);
    o.uv = float2(a.u, a.v); o.col = unpack_unorm4x8_to_float(a.color) * float4(I.tint.rgb, 1); o.mat = a.mat; o.fade = I.tint.w; o.q = I.quat;
    o.pos = u.viewProj * float4(o.wp, 1); o.cur = u.viewProjNJ * float4(o.wp, 1); o.prev = u.prevViewProjNJ * float4(o.wp, 1); return o;
}
inline void lodFade(float fade, float2 px, constant Frame& u) { if (fade != 0) { float d = ign(px, u.params.x); if (fade > 0 ? d > fade : d < -fade) discard_fragment(); } }
inline float3 perturb(float3 N, float3 p, float2 uv, float3 nts) {
    float3 dp1 = dfdx(p), dp2 = dfdy(p); float2 d1 = dfdx(uv), d2 = dfdy(uv);
    float3 a = cross(dp2, N), b = cross(N, dp1); float3 T = a * d1.x + b * d2.x, B = a * d1.y + b * d2.y;
    float m = max(dot(T, T), dot(B, B)); if (m < 1e-14f) return N; float inv = rsqrt(m); return normalize(T * inv * nts.x + B * inv * nts.y + N * nts.z);
}
static GBuf shadeMesh(MeshOut in, constant Frame& u, texture2d_array<float> C, texture2d_array<float> Nn, texture2d<float> noise) {
    uint l = in.mat & 0xff; float3 N = normalize(in.n); Surf s; float metal = 0, transl = 0;
    if (in.mat & MATF_TRIPLANAR) {
        float3 on = normalize(in.on); float3 w = pow(abs(on), 6); w /= w.x + w.y + w.z; float sc = l == MAT_ROCK ? 1 / 3.2f : (l == MAT_CLOTH ? 4.0f : 1 / 2.0f); float3 rn = 0; s.alb = 0; s.h = 0; s.ao = 0; s.rough = 0;
        for (int k = 0; k < 3; k++) { if (w[k] < 0.02f) continue; float2 q = k == 0 ? in.op.zy : k == 1 ? in.op.xz : in.op.xy; Surf t = sampleMat(C, Nn, l, q * sc);
            s.alb += t.alb * w[k]; s.h += t.h * w[k]; s.ao += t.ao * w[k]; s.rough += t.rough * w[k]; rn += w[k] * (k == 0 ? float3(0, t.nts.y, t.nts.x) : k == 1 ? float3(t.nts.x, 0, t.nts.y) : float3(t.nts.x, t.nts.y, 0)); }
        N = normalize(N + qrot(in.q, rn) * 0.9f);
    } else { s = sampleMat(C, Nn, l, in.uv); N = perturb(N, in.wp, in.uv, s.nts); }
    s.alb *= in.col.rgb;
    if (in.mat & MATF_MOSSY) {
        float n = noise.sample(sLinRep, in.wp.xz / 5.0f + in.wp.y * .13f).x; float up = normalize(in.n).y * 0.75f + N.y * 0.25f;
        float k = smoothstep(0.50f, 0.80f, up + (n - 0.5f) * 1.1f - s.h * .22f); Surf m = sampleMat(C, Nn, MAT_MOSS, in.wp.xz / 1.4f);
        s.alb = mix(s.alb, m.alb * 1.1f, k); s.rough = mix(s.rough, 0.96f, k); N = normalize(mix(N, normalize(in.n + float3(m.nts.x, 0, m.nts.y) * .7f), k));
        s.alb *= mix(0.5f, 1.0f, smoothstep(WATER_LEVEL - 0.05f, WATER_LEVEL + 0.3f, in.wp.y)); s.rough *= mix(0.35f, 1.0f, smoothstep(WATER_LEVEL, WATER_LEVEL + 0.35f, in.wp.y));
    }
    if (in.mat & MATF_METAL) { metal = 0.48f; s.rough = 0.34f + 0.2f * s.h; s.alb = in.col.rgb; }
    if (in.mat & MATF_SKIN) { s.alb = in.col.rgb; s.rough = .46f; transl = .22f; N = normalize(in.n); s.ao = 1; }
    else if (l == MAT_CLOTH) transl = 0.10f;
    if (in.mat & MATF_EMISSIVE) { metal = 1.0f; s.alb = in.col.rgb; } else weatherSurface(s.alb, s.rough, N, transl, in.wp, normalize(in.n), l == MAT_TILE || (in.mat & MATF_METAL) ? 0.4f : 0.9f, l == MAT_CLOTH ? (in.mat >> 16 == 4 ? 0.06f : 0.26f) : (l == MAT_STRAW ? 0.62f : 1.0f), u, noise);
    GBuf o; o.albedo = float4(sqrt(saturate(s.alb)), s.ao * in.col.a); o.normal = octEnc(N); o.mat = float4(saturate(s.rough), transl, metal, 0.5f); o.motion = motionVec(in.cur, in.prev); return o;
}
fragment GBuf mesh_fs(MeshOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> Nn [[texture(4)]], texture2d<float> noise [[texture(2)]]) { return shadeMesh(in, u, C, Nn, noise); }
fragment GBuf mesh_fade_fs(MeshOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> Nn [[texture(4)]], texture2d<float> noise [[texture(2)]]) { lodFade(in.fade, in.pos.xy, u); return shadeMesh(in, u, C, Nn, noise); }
inline float vn3(float3 p) { float3 i = floor(p), f = p - i, w = f * f * (3 - 2 * f); float r = 0; for (int k = 0; k < 8; k++) { float3 o = float3(k & 1, (k >> 1) & 1, k >> 2), m = mix(1 - w, w, o); r += m.x * m.y * m.z * hash33(i + o + 37.0f).x; } return r * 2 - 1; }
inline float wrinkle(float3 p, float3 stretch, float warp) { p += warp * float3(vn3(p * 6), vn3(p * 6 + 9), vn3(p * 6 + 21)); float a = 1 - abs(vn3(p * stretch)), b = 1 - abs(vn3(p * stretch * 2.1f + 5)); return a * a * .65f + b * b * .35f; }
inline float3 bump(float3 N, float3 wp, float h) { float3 dx = dfdx(wp), dy = dfdy(wp), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1); float3 g = sign(det) * (dfdx(h) * r1 + dfdy(h) * r2); return normalize(abs(det) * N - g + 1e-12f); }
// two-sided cloth
fragment GBuf cloth_fs(MeshOut in [[stage_in]], bool front [[front_facing]], constant Frame& u [[buffer(0)]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> Nn [[texture(4)]], texture2d<float> noise [[texture(2)]]) {
    float3 V = u.camPos.xyz - in.wp; float U = in.uv.x / 4.2f, W = in.uv.y / 4.0f, aa = max(fwidth(in.uv.y) + fwidth(in.uv.x), 1e-4f);
    // fine folds that the simulation grid cannot hold: they start at the collar and open towards the hem
    float fold = sin(U * 74 + 2.2f * vn3(float3(U * 9, W * 1.6f, 1))) * .6f + sin(U * 41 + 1.3f + 3 * vn3(float3(U * 5, W * 2.2f, 4))) * .4f; float amp = .0105f * smoothstep(.03f, .20f, W) * (1 - .45f * smoothstep(.3f, 1.0f, W)); in.n = bump(normalize(in.n), in.wp, fold * amp + .0035f * vn3(float3(U * 26, W * 17, 2)));
    if (dot(V, in.n) < 0) { in.n = -in.n; in.col.rgb *= 0.7f; }
    // family crest: ring with three leaves, worn print
    float2 q = (in.uv - float2(2.1f, 1.95f)) * float2(1.34f, 0.92f); float r = length(q), an = atan2(q.x, -q.y);
    float crest = smoothstep(aa, -aa, abs(r - .50f) - .030f); for (int k = 0; k < 3; k++) { float a = an + k * 2.0944f; a = a - 6.28318f * round(a / 6.28318f); float w = 0.50f * sin(saturate(r / .43f) * PI) * (1 + .18f * cos(a * 16)); crest = max(crest, smoothstep(.03f, -.02f, abs(a) * max(r, .02f) * 2.1f - w * .42f) * smoothstep(.43f, .41f, r) * smoothstep(.010f, .022f, abs(a) * r)); }
    float fray = noise.sample(sLinRep, in.uv * .9f).z; in.col.rgb = mix(in.col.rgb, float3(.58f, .47f, .30f), crest * smoothstep(.22f, .42f, fray) * .85f);
    float hem = smoothstep(3.62f, 3.62f + aa, in.uv.y) * smoothstep(3.80f, 3.80f - aa, in.uv.y); float zig = smoothstep(-aa * 3, aa * 3, (in.uv.y - 3.62f) / .18f - abs(fract(in.uv.x * 5.5f) - .5f) * 2); in.col.rgb = mix(in.col.rgb, mix(float3(.40f, .29f, .12f), float3(.035f, .03f, .035f), zig), hem);
    float ed = min(U, 1 - U); in.col.rgb = mix(in.col.rgb, float3(.40f, .28f, .10f), smoothstep(.014f + aa * .3f, .014f, ed)); in.col.rgb = mix(in.col.rgb, float3(.14f, .11f, .085f), .5f * smoothstep(.86f, 1.0f, W + .10f * vn3(float3(U * 14, W * 6, 8))));
    in.col.rgb *= .72f + .5f * noise.sample(sLinRep, in.uv * float2(.35f, .22f)).x; in.col.rgb *= 1 + .22f * fold * smoothstep(.05f, .3f, W); GBuf o = shadeMesh(in, u, C, Nn, noise); o.mat.g = 0.26f; return o;
}

// ---------------------------------------------------------------- the wanderer: garments are painted per pixel in rest-pose space, so no edge depends on the mesh
inline float band(float x, float c, float w, float aa) { return smoothstep(w + aa, w - aa, abs(x - c)); }
fragment GBuf hero_fs(MeshOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> Nn [[texture(4)]], texture2d<float> noise [[texture(2)]]) {
    uint part = in.mat >> 16; if (part == 0) return shadeMesh(in, u, C, Nn, noise);
    float3 p = in.op, N = normalize(in.n); float aa = max(length(fwidth(p)) * 0.7f, 0.0004f), h = 0; float3 c = in.col.rgb; float s = p.x > 0 ? 1 : -1; float ax = abs(p.x); bool skin = false; float rough = 0;
    const float3 SK = float3(.50f, .300f, .195f), INDIGO = float3(.020f, .030f, .066f), CREAM = float3(.60f, .54f, .42f), GOLD = float3(.52f, .36f, .12f), HAIR = float3(.016f, .012f, .010f);
    if (part == 1) {                                            // jacket: crossed lapels, small woven crosses, folds pulled towards the sash
        c = INDIGO; float2 q = p.xy * 34; q.x += step(1, fmod(floor(q.y), 2.0f)) * .5f; float2 f = abs(fract(q) - .5f); c = mix(c, float3(.22f, .25f, .32f), (max(band(f.x, 0, .05f, aa * 34) * step(f.y, .17f), band(f.y, 0, .05f, aa * 34) * step(f.x, .17f))) * .55f);
        h = 0.0060f * wrinkle(p + float3(0, 0, 0), float3(13, 4.5f, 13), 0.03f) + 0.004f * wrinkle(p + 3, float3(7, 17, 7), .03f) * smoothstep(1.22f, 1.10f, p.y);
        float fr = smoothstep(0.02f, 0.05f, p.z); float v = (p.y - 1.285f) * 0.46f;             // the V opening
        float e = p.y > 1.285f ? abs(ax - v) : abs(p.x + (p.y - 1.285f) * 0.46f); float inV = p.y > 1.285f ? smoothstep(aa, -aa, ax - v) : 0;
        c = mix(c, SK, inV * fr); float under = inV * fr * band(v - ax, .020f, .0055f, aa); c = mix(c, float3(.74f, .72f, .66f), under); skin = inV * fr > .5f && under < .5f; h *= 1 - inV * fr;
        float lap = band(e, 0, .0185f, aa) * fr; c = mix(c, CREAM, lap); c = mix(c, CREAM * .45f, band(e, .0150f, .0012f, aa) * fr); h += lap * .004f;
    } else if (part == 2) {                                     // sleeves: in.uv.x distance along the forearm from the cuff
        c = INDIGO; float2 q = (abs(in.on.x) > abs(in.on.z) ? p.zy : p.xy) * 34; q.x += step(1, fmod(floor(q.y), 2.0f)) * .5f; float2 f = abs(fract(q) - .5f); c = mix(c, float3(.22f, .25f, .32f), (max(band(f.x, 0, .05f, aa * 34) * step(f.y, .17f), band(f.y, 0, .05f, aa * 34) * step(f.x, .17f))) * .55f);
        float t = in.uv.x; h = 0.0085f * wrinkle(p, float3(9, 15, 9), .035f) * (.35f + .65f * exp(-sq((t - .22f) * 8))) + .004f * wrinkle(p + 7, float3(12, 5, 12), .02f);
        c = mix(c, CREAM, band(t, .016f, .012f, aa)); c = mix(c, GOLD, band(t, .040f, .0022f, aa));
    } else if (part == 3) {                                     // sash: three wraps, woven diamonds and a twisted cord
        float y = p.y - 1.045f; float an = atan2(p.x, p.z); float2 q = float2(an * 5.5f, y * 34); float2 f = abs(fract(q) - .5f); c = mix(float3(.155f, .020f, .016f), float3(.34f, .16f, .045f), smoothstep(.03f, -.03f, f.x + f.y - .30f) * .8f); c = mix(c, float3(.155f, .020f, .016f), smoothstep(.02f, -.02f, f.x + f.y - .15f));
        h = .0035f * (abs(fract(y * 30 + sin(an * 2) * .25f) - .5f)) + .002f * wrinkle(p, float3(8, 30, 8), .02f); float cord = band(y, 0.0f + .004f * sin(an * 3), .0075f, aa); c = mix(c, GOLD * (.6f + .6f * abs(sin(an * 60 + y * 400))), cord); h += cord * .005f;
    } else if (part == 4) {                                     // hakama: pinstripes, knife pleats and a dusty hem
        float st = abs(fract((atan2(p.z, ax - .12f)) * 9) - .5f); c = float3(.060f, .052f, .050f) * (1 + .35f * smoothstep(.10f, .02f, st)); h = .0075f * wrinkle(p, float3(15, 2.6f, 15), .025f) + .005f * wrinkle(p + 4, float3(6, 13, 6), .04f) * (exp(-sq((p.y - .52f) * 7)) + smoothstep(.30f, .18f, p.y));
        float dust = smoothstep(.42f, .14f, p.y + .10f * vn3(p * 13)); c = mix(c, float3(.135f, .105f, .072f), dust * .55f);
    } else if (part == 5) {                                     // hands in fingerless gloves. uv.x: distance from the wrist towards the finger tips
        float t = in.uv.x; float g = smoothstep(aa, -aa, t - .062f - .004f * sin(p.z * 150)); c = mix(SK * (1 - .10f * smoothstep(.5f, .9f, vn3(p * 90))), float3(.030f, .028f, .032f), g); skin = g < .5f; h = skin ? .0007f * vn3(p * 160) : .0016f * wrinkle(p, float3(40), .01f); for (int k = 0; k < 2; k++) { float cb = band(t, -.030f - .016f * k, .0035f, aa); c = mix(c, float3(.26f, .035f, .025f), cb); h += cb * .0022f; }
        c = mix(c, SK * float3(1.12f, .92f, .88f), (1 - g) * smoothstep(.118f, .135f, t) * .6f);
    } else if (part == 6) {                                     // split-toe socks in straw sandals
        float top = p.y; float cx = s * .11f; c = float3(.42f, .39f, .33f); h = .0022f * wrinkle(p, float3(16, 26, 16), .02f); c = mix(c, c * .35f, band(p.x - cx, -s * .012f, .0016f, aa) * smoothstep(.10f, .13f, p.z));
        float sole = smoothstep(.0265f + aa, .0265f - aa, top); c = mix(c, float3(.36f, .26f, .12f) * (.7f + .5f * abs(sin(p.z * 260)) ), sole); float strap = band(p.z - .085f - abs(p.x - cx) * .75f, 0, .0085f, aa) * step(.026f, top); strap = max(strap, band(top, .112f, .006f, aa)); c = mix(c, float3(.17f, .030f, .022f), strap); h += strap * .003f + sole * .0016f * abs(sin(p.z * 260));
        float leg = smoothstep(.125f, .135f, top); c = mix(c, float3(.055f, .052f, .060f), leg); h += leg * .003f * abs(sin((top + p.z * .25f) * 130)); c = mix(c, float3(.15f, .115f, .08f), smoothstep(.10f, .0f, top) * .35f);
    } else if (part == 7) {                                     // head
        skin = true; float3 q = p - float3(0, 1.640f, 0); c = SK; c = mix(c, SK * float3(1.22f, .78f, .70f), .45f * exp(-dot(float3(ax - .042f, q.y + .028f, 0), float3(ax - .042f, q.y + .028f, 0)) * 1800) + .22f * exp(-(sq(p.x) + sq(q.y + .03f)) * 5000) * step(.09f, p.z));
        float stub = smoothstep(1.592f, 1.572f, p.y - .018f * smoothstep(.02f, .06f, ax)) * smoothstep(-.015f, .02f, p.z) * smoothstep(1.50f, 1.52f, p.y); c = mix(c, HAIR * 3, stub * (.38f + .25f * vn3(p * 500)));
        if (p.z > .045f) {
            float2 e = float2(ax - .0325f, q.y); float lid = .0075f * (1 - sq(e.x / .0165f)); float open = smoothstep(aa, -aa, abs(e.y + .0005f) - lid * .72f) * step(abs(e.x), .0165f); float3 eye = mix(float3(.60f, .57f, .53f), float3(.035f, .020f, .012f), smoothstep(aa, -aa, length(e - float2(-.001f, .0005f)) - .0062f)); eye = mix(eye, float3(.85f), smoothstep(aa, -aa, length(e - float2(.0015f, .0030f)) - .0011f)); c = mix(c, eye, open);
            float lash = band(e.y, lid * .75f, .0013f, aa) * step(abs(e.x), .0175f); c = mix(c, HAIR, lash); c *= 1 - .30f * exp(-sq((e.y - .012f) * 160)) * step(abs(e.x), .02f);
            float br = band(e.y, .0245f - .10f * abs(e.x - .004f) - .25f * max(-e.x, 0.0f) * .4f, .0034f, aa * 2) * smoothstep(.022f, .016f, abs(e.x)); c = mix(c, HAIR * 1.5f, br * .9f);
            float m = band(p.y, 1.5705f + .12f * sq(ax) * 10, .0055f, aa * 2) * smoothstep(.024f, .016f, ax); c = mix(c, float3(.33f, .135f, .10f), m * .8f); c = mix(c, float3(.10f, .03f, .025f), band(p.y, 1.5715f, .0009f, aa) * step(ax, .021f)); }
        float hl = max(smoothstep(-.004f, .004f, p.y - (1.700f - max(0.0f, -(p.z - .05f)) * .62f)), smoothstep(.0f, -.01f, p.z + .022f) * smoothstep(1.555f, 1.575f, p.y)); float ear = smoothstep(.074f, .078f, ax) * step(abs(p.z + .008f), .022f) * step(p.y, 1.665f); hl *= 1 - ear;
        if (hl > .5f) { skin = false; float str = vn3(float3(p.x * 260, p.y * 30, p.z * 60)); c = HAIR * (1 + .6f * str); h = .0012f * str; rough = .42f; }
    } else {                                                    // scarf: soft knitted folds
        float an = atan2(p.x, p.z); c = float3(.30f, .255f, .19f) * (.86f + .14f * sin(p.y * 900 + an * 8)); h = .0100f * wrinkle(float3(an * .10f, p.y, length(p.xz) * .7f), float3(8, 30, 20), .02f); c *= .78f + .3f * smoothstep(.1f, .7f, h / .010f); }
    in.col.rgb = c; in.n = bump(N, in.wp, h); if (!skin) in.mat &= ~uint(MATF_SKIN); else in.mat |= MATF_SKIN;
    GBuf o = shadeMesh(in, u, C, Nn, noise); if (rough > 0) o.mat.r = rough; return o;
}

// skinned character
vertex MeshOut skin_vs(uint vid [[vertex_id]], constant Frame& u [[buffer(0)]], device const SkinVertex* v [[buffer(1)]], constant Skin& sk [[buffer(2)]]) {
    device const SkinVertex& a = v[vid]; float4 w = unpack_unorm4x8_to_float(a.weights); w /= max(w.x + w.y + w.z + w.w, 1e-4f); uint4 b = (uint4(a.bones) >> uint4(0, 8, 16, 24)) & 255;
    float4x4 m = sk.bones[b.x] * w.x + sk.bones[b.y] * w.y + sk.bones[b.z] * w.z + sk.bones[b.w] * w.w, mp = sk.prevBones[b.x] * w.x + sk.prevBones[b.y] * w.y + sk.prevBones[b.z] * w.z + sk.prevBones[b.w] * w.w;
    MeshOut o; float4 p = float4(a.px, a.py, a.pz, 1); o.op = p.xyz; o.on = float3(a.nx, a.ny, a.nz); o.wp = (m * p).xyz; o.n = normalize((m * float4(o.on, 0)).xyz); o.uv = float2(a.u, a.v); o.col = unpack_unorm4x8_to_float(a.color); o.mat = a.mat; o.fade = 0; o.q = float4(0, 0, 0, 1);
    o.pos = u.viewProj * float4(o.wp, 1); o.cur = u.viewProjNJ * float4(o.wp, 1); o.prev = u.prevViewProjNJ * float4((mp * p).xyz, 1); return o;
}
// simulated cloth: world-space vertices plus last frame's positions
vertex MeshOut cape_vs(uint vid [[vertex_id]], constant Frame& u [[buffer(0)]], device const MeshVertex* v [[buffer(1)]], device const float4* prev [[buffer(2)]]) {
    device const MeshVertex& a = v[vid]; MeshOut o; o.wp = float3(a.px, a.py, a.pz); o.op = o.wp; o.n = float3(a.nx, a.ny, a.nz); o.on = o.n; o.uv = float2(a.u, a.v); o.col = unpack_unorm4x8_to_float(a.color); o.mat = a.mat; o.fade = 0; o.q = float4(0, 0, 0, 1);
    o.pos = u.viewProj * float4(o.wp, 1); o.cur = u.viewProjNJ * float4(o.wp, 1); o.prev = u.prevViewProjNJ * float4(prev[vid].xyz, 1); return o;
}

// ================================================================ trees
inline float3 treeSway(float3 wp, float3 base, float lh, float leaf, float t, constant Frame& u, texture2d<float> noise) {
    float2 w = windField(base.xz, t, u, noise); float ph = hash12(base.xz) * 6.28f;
    float k = sq(lh / 12.0f) * 0.30f; float3 o = float3(w.x, 0, w.y) * k * (1 + 0.35f * sin(t * 1.3f + ph));
    if (leaf > 0) { float3 q = wp * 1.7f; float2 w2 = windField(wp.xz, t, u, noise); float s = length(w2);
        o += float3(sin(t * 2.6f + q.x + q.z), sin(t * 3.3f + q.y * 1.3f + q.x) * 0.8f, cos(t * 2.9f + q.z)) * 0.055f * s * leaf + float3(w2.x, -0.15f * s, w2.y) * 0.10f * leaf; }
    return o;
}
vertex MeshOut tree_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], device const MeshVertex* v [[buffer(1)]], device const Instance* inst [[buffer(2)]], texture2d<float> noise [[texture(2)]]) {
    device const MeshVertex& a = v[vid]; Instance I = inst[iid]; MeshOut o; float leaf = (a.mat & 0x10000) ? 1 : 0;
    o.op = float3(a.px, a.py, a.pz) * I.posScale.w; o.on = float3(a.nx, a.ny, a.nz); float3 p = qrot(I.quat, o.op) + I.posScale.xyz;
    o.wp = p + treeSway(p, I.posScale.xyz, o.op.y, leaf, u.camPos.w, u, noise); float3 pp = p + treeSway(p, I.posScale.xyz, o.op.y, leaf, u.prevCamPos.w, u, noise);
    o.n = qrot(I.quat, o.on); o.uv = float2(a.u, a.v); o.col = unpack_unorm4x8_to_float(a.color); if (leaf > 0) o.col.rgb *= I.tint.rgb; o.mat = a.mat; o.fade = I.tint.w; o.q = I.quat;
    o.pos = u.viewProj * float4(o.wp, 1); o.cur = u.viewProjNJ * float4(o.wp, 1); o.prev = u.prevViewProjNJ * float4(pp, 1); return o;
}
fragment GBuf leaf_fs(MeshOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d<float> noise [[texture(2)]], texture2d_array<float> F0 [[texture(5)]], texture2d_array<float> F1 [[texture(6)]]) {
    if (smoothstep(0.9f, 3.2f, 1 / in.pos.w) < ign(in.pos.xy + 5, u.params.x)) discard_fragment();       // never block the camera
    lodFade(in.fade, in.pos.xy, u); uint l = in.mat & 0xff; float4 c = F0.sample(sLinRep, in.uv, l); if (c.a < 0.42f) discard_fragment(); float4 n = F1.sample(sLinRep, in.uv, l);
    float3 N = normalize(in.n); float3 nts = float3(n.xy * 2 - 1, 1); N = normalize(N + (perturb(N, in.wp, in.uv, normalize(nts)) - N) * 0.6f);
    float3 alb = sq(c.rgb * 1.2f) * in.col.rgb; float rough = 0.55f, tr = n.z * (l == 2 ? 0.45f : 0.95f); weatherSurface(alb, rough, N, tr, in.wp, normalize(in.n), 0.45f, 0.72f, u, noise);
    GBuf o; o.albedo = float4(sqrt(saturate(alb)), n.w * in.col.a); o.normal = octEnc(N); o.mat = float4(rough, tr, 0, 0.35f); o.motion = motionVec(in.cur, in.prev); return o;
}

// impostors -------------------------------------------------------
struct BakeOut { float4 a [[color(0)]]; float4 n [[color(1)]]; };
vertex MeshOut bake_vs(uint vid [[vertex_id]], device const MeshVertex* v [[buffer(1)]], constant float4x4& vp [[buffer(2)]]) {
    device const MeshVertex& a = v[vid]; MeshOut o; o.op = float3(a.px, a.py, a.pz); o.on = float3(a.nx, a.ny, a.nz); o.wp = o.op; o.n = o.on; o.uv = float2(a.u, a.v); o.col = unpack_unorm4x8_to_float(a.color); o.mat = a.mat; o.fade = 0; o.q = float4(0, 0, 0, 1); o.pos = vp * float4(o.op, 1); o.cur = o.prev = o.pos; return o;
}
fragment BakeOut bake_fs(MeshOut in [[stage_in]], texture2d_array<float> C [[texture(3)]], texture2d_array<float> F0 [[texture(5)]], texture2d_array<float> F1 [[texture(6)]]) {
    uint l = in.mat & 0xff; float3 alb; float ao = in.col.a, leaf = 0;
    if (in.mat & 0x10000) { float4 c = F0.sample(sLinRep, in.uv, l); if (c.a < 0.4f) discard_fragment(); alb = sq(c.rgb * 1.2f) * in.col.rgb; ao *= F1.sample(sLinRep, in.uv, l).w; leaf = 1; } else alb = sq(C.sample(sLinRep, in.uv, l).rgb) * in.col.rgb;
    BakeOut o; o.a = float4(sqrt(saturate(alb)), 1); o.n = float4(octEnc(normalize(in.n)) * 0.5f + 0.5f, ao, leaf); return o;
}
struct ImpOut { float4 pos [[position]]; float3 wp; float2 uv0, uv1; float4 cur, prev; float4 q [[flat]]; float3 tint [[flat]]; float blend [[flat]]; float fade [[flat]]; float tr [[flat]]; };
// dims[variant]: x radius, y height, z atlas row, w leaf kind
vertex ImpOut imp_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], device const Instance* inst [[buffer(2)]], constant float4& dim [[buffer(3)]], constant float& rows [[buffer(4)]], texture2d<float> noise [[texture(2)]]) {
    Instance I = inst[iid]; float2 c = float2((vid == 1 || vid == 2 || vid == 4) ? 1 : -1, (vid == 2 || vid == 4 || vid == 5) ? 1 : 0); if (vid == 3) c = float2(-1, 0); 
    const float2 q6[6] = { float2(-1, 0), float2(1, 0), float2(1, 1), float2(-1, 0), float2(1, 1), float2(-1, 1) }; c = q6[vid];
    float3 base = I.posScale.xyz; float2 tc = normalize(u.camPos.xz - base.xz); float3 right = float3(tc.y, 0, -tc.x);
    float s = max(dim.x * 2, dim.y); float3 p = base + (right * c.x * s * 0.5f + float3(0, c.y * s, 0)) * I.posScale.w;
    p += float3(u.wind.x, 0, u.wind.y) * 0.0f;
    float3 lv = qrot(float4(-I.quat.xyz, I.quat.w), float3(tc.x, 0, tc.y)); float a = atan2(lv.z, lv.x) / (2 * PI) * 8; a = a < 0 ? a + 8 : a; float f0 = floor(a); 
    ImpOut o; float2 uv = float2(c.x * 0.5f + 0.5f, 1 - c.y); uv = clamp(uv, 0.004f, 0.996f);
    o.uv0 = float2((fmod(f0, 8.0f) + uv.x) / 8, (dim.z + uv.y) / rows); o.uv1 = float2((fmod(f0 + 1, 8.0f) + uv.x) / 8, (dim.z + uv.y) / rows); o.blend = smoothstep(0.3f, 0.7f, a - f0);
    o.wp = p; o.q = I.quat; o.tint = I.tint.rgb; o.fade = I.tint.w; o.tr = dim.w == 2 ? 0.14f : 0.42f;
    o.pos = u.viewProj * float4(p, 1); o.cur = u.viewProjNJ * float4(p, 1); o.prev = u.prevViewProjNJ * float4(p, 1); return o;
}
fragment GBuf imp_fs(ImpOut in [[stage_in]], constant Frame& u [[buffer(0)]], texture2d<float> A [[texture(0)]], texture2d<float> B [[texture(1)]], texture2d<float> noise [[texture(2)]]) {
    lodFade(in.fade, in.pos.xy, u); float d = ign(in.pos.xy + 17, u.params.x); float2 uv = d < in.blend ? in.uv1 : in.uv0;
    gradient2d gr(dfdx(in.uv0), dfdy(in.uv0));       // the per-pixel view switch breaks implicit derivatives
    float4 a = A.sample(sLin, uv, gr), n = B.sample(sLin, uv, gr); if (a.a < 0.36f) discard_fragment(); a.rgb /= a.a; n /= a.a;
    float3 alb = sq(a.rgb) * mix(float3(1), in.tint, saturate(n.w)) * mix(0.35f, 1.0f, n.z); float3 N = qrot(in.q, octDec(n.xy * 2 - 1));
    float rough = .7f, tr = in.tr * saturate(n.w); weatherSurface(alb, rough, N, tr, in.wp, N, 0.45f, 0.72f, u, noise);
    GBuf o; o.albedo = float4(sqrt(saturate(alb)), n.z); o.normal = octEnc(N); o.mat = float4(rough, tr, 0, 0.2f); o.motion = motionVec(in.cur, in.prev); return o;
}

// ================================================================ drifting leaves (pure function of time, no simulation state)
struct PartOut { float4 pos [[position]]; float2 uv; float3 n; float3 col; float4 cur, prev; float lay [[flat]]; };
inline float3 leafPos(float4 h, float4 h2, float t, constant Frame& u, thread float& spin) {
    float3 box = float3(52, 15, 52); float k = 1.6f + 1.8f * h.w; float3 p = h.xyz * box + float3(u.leafOff.x * k, (-0.42f - 0.35f * h2.x) * t, u.leafOff.y * k); p += float3(sin(t * (1 + h2.y) + h.x * 40), 0.4f * sin(t * 1.9f + h.y * 30), cos(t * (0.8f + h2.z) + h.z * 50)) * 0.75f;
    float3 c = u.camPos.xyz + u.camFwd.xyz * 18 * float3(1, 0, 1); c.y = u.camPos.y + 2.5f; p = c + (fract((p - c) / box + 0.5f) - 0.5f) * box; spin = t * (1.5f + 3 * h2.w) + h.x * 20; return p;
}
vertex PartOut leaf_part_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant Frame& u [[buffer(0)]], texture2d<float> H [[texture(0)]]) {
    float4 h = hashCell(int2(iid, 3), 5), h2 = hashCell(int2(iid, 9), 6); float sp, sp1; float3 c0 = leafPos(h, h2, u.camPos.w, u, sp); leafPos(h, h2, u.prevCamPos.w, u, sp1);
    float2 dl = (u.leafOff.xy - u.leafOff.zw) * (1.6f + 1.8f * h.w); float3 c1 = c0 - float3(dl.x, -0.42f * (u.camPos.w - u.prevCamPos.w), dl.y);
    const float2 q6[6] = { float2(-1, -1), float2(1, -1), float2(1, 1), float2(-1, -1), float2(1, 1), float2(-1, 1) }; float2 q = q6[vid];
    float3 ax = normalize(h2.xyz * 2 - 1 + 1e-3f); float4 qt = float4(ax * sin(sp * .5f), cos(sp * .5f)); float s = 0.034f + 0.022f * h2.w; if (c0.y < heightBilinear(H, c0.xz) + 0.02f) s = 0;
    float3 o3 = qrot(qt, float3(q.x, 0.18f * q.x * q.x, q.y)) * s; PartOut o; o.n = qrot(qt, float3(0, 1, 0)); o.uv = q; o.lay = 0; o.col = mix(float3(.58f, .05f, .015f), float3(.74f, .40f, .045f), step(.55f, h.w)) * (.7f + .5f * h2.x);
    o.pos = u.viewProj * float4(c0 + o3, 1); o.cur = u.viewProjNJ * float4(c0 + o3, 1); o.prev = u.prevViewProjNJ * float4(c1 + o3, 1); return o;
}
fragment GBuf leaf_part_fs(PartOut in [[stage_in]]) {
    float v; if (leafShape(0, in.uv * float2(.75f, .62f) + float2(0, .5f), 1, v) <= 0) discard_fragment();
    GBuf o; o.albedo = float4(sqrt(in.col), 1); o.normal = octEnc(normalize(in.n)); o.mat = float4(.55f, .9f, 0, .3f); o.motion = motionVec(in.cur, in.prev); return o;
}

// ================================================================ shadow casters
struct ShOut { float4 pos [[position]]; float2 uv; uint mat [[flat]]; };
vertex ShOut sh_mesh_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant float4x4& vp [[buffer(0)]], device const MeshVertex* v [[buffer(1)]], device const Instance* inst [[buffer(2)]]) {
    device const MeshVertex& a = v[vid]; Instance I = inst[iid]; ShOut o; o.pos = vp * float4(qrot(I.quat, float3(a.px, a.py, a.pz) * I.posScale.w) + I.posScale.xyz, 1); o.uv = float2(a.u, a.v); o.mat = a.mat; return o; }
vertex ShOut sh_tree_vs(uint vid [[vertex_id]], uint iid [[instance_id]], constant float4x4& vp [[buffer(0)]], device const MeshVertex* v [[buffer(1)]], device const Instance* inst [[buffer(2)]], constant Frame& u [[buffer(3)]], texture2d<float> noise [[texture(2)]]) {
    device const MeshVertex& a = v[vid]; Instance I = inst[iid]; ShOut o; float3 lp = float3(a.px, a.py, a.pz) * I.posScale.w, p = qrot(I.quat, lp) + I.posScale.xyz; p += treeSway(p, I.posScale.xyz, lp.y, (a.mat & 0x10000) ? 1 : 0, u.camPos.w, u, noise); o.pos = vp * float4(p, 1); o.uv = float2(a.u, a.v); o.mat = a.mat; return o; }
vertex ShOut sh_skin_vs(uint vid [[vertex_id]], constant float4x4& vp [[buffer(0)]], device const SkinVertex* v [[buffer(1)]], constant Skin& sk [[buffer(2)]]) {
    device const SkinVertex& a = v[vid]; float4 w = unpack_unorm4x8_to_float(a.weights); w /= max(w.x + w.y + w.z + w.w, 1e-4f); uint4 b = (uint4(a.bones) >> uint4(0, 8, 16, 24)) & 255; float4x4 m = sk.bones[b.x] * w.x + sk.bones[b.y] * w.y + sk.bones[b.z] * w.z + sk.bones[b.w] * w.w;
    ShOut o; o.pos = vp * (m * float4(a.px, a.py, a.pz, 1)); o.uv = 0; o.mat = 0; return o; }
vertex ShOut sh_cape_vs(uint vid [[vertex_id]], constant float4x4& vp [[buffer(0)]], device const MeshVertex* v [[buffer(1)]]) { ShOut o; o.pos = vp * float4(v[vid].px, v[vid].py, v[vid].pz, 1); o.uv = 0; o.mat = 0; return o; }
fragment void sh_leaf_fs(ShOut in [[stage_in]], texture2d_array<float> F0 [[texture(5)]]) { if (F0.sample(sLinRep, in.uv, in.mat & 0xff).a < 0.4f) discard_fragment(); }
kernel void grass_reset(device uint* a [[buffer(4)]], constant uint* verts [[buffer(5)]], uint id [[thread_position_in_grid]]) { a[id * 5] = verts[id]; a[id * 5 + 1] = 0; a[id * 5 + 2] = 0; a[id * 5 + 3] = 0; a[id * 5 + 4] = 0; }
