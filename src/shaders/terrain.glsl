// ================================================================ terrain
#pragma kernel gen_normals
layout(location = 0) out vec4 o;
uniform ivec3 U_outSize;
uniform sampler2D U_h;  // sLin
void main() {
    uvec2 id = uvec2(gl_FragCoord.xy);
    vec2 p = ((vec2(id) + 0.5) / float(U_outSize.x) - 0.5) * WORLD_SIZE;
    vec3 n = terrainNormal(U_h, p, 1.5);
    o = vec4(n.xz, 0, 0);
}
#pragma end
vec3 normalAt(sampler2D nt, vec2 xz) { vec2 n = textureLod(nt, worldToUV(xz), 0.0).xy; return vec3(n.x, sqrt(saturate(1.0 - dot(n, n))), n.y); }

// Colour of the meadow. Shared by blades and by the terrain far away so both always agree
struct GrassLook { vec3 root, tip; float height; float lush; };
// The meadow is no lawn: x lain flat (deer, wind, rain), y dead and straw-coloured, z worn down to the soil, each in patches of its own
vec3 meadowPatches(vec2 xz, sampler2D noise) {
    vec4 a = textureLod(noise, xz / 33.0 + vec2(.13, .57), 0.0), b = textureLod(noise, xz / 11.0 + vec2(.71, .29), 0.0);
    float flat_ = smoothstep(.60, .68, a.x * .55 + b.w * .45), dead = smoothstep(.57, .70, a.w * .6 + b.x * .4), bare = smoothstep(.62, .70, b.y * .6 + a.y * .4);
    return vec3(flat_, dead, bare);
}
GrassLook grassLook(vec2 xz, sampler2D noise) {
    GrassLook g;
    float a = textureLod(noise, xz / 230.0, 0.0).x, b = textureLod(noise, xz / 47.0 + .3, 0.0).w, c = textureLod(noise, xz / 13.0, 0.0).x;
    float gold = smoothstep(0.36, 0.66, a * 0.55 + b * 0.45 + (c - .5) * 0.22 - .055 * u.look.z);
    g.lush = 1.0 - gold;
    vec3 tipG = vec3(.175, .215, .042), tipA = vec3(.50, .385, .175), tipR = vec3(.44, .27, .125);      // bleached, the colour of straw
    g.tip = mix(tipG, tipA, gold);
    g.tip = mix(g.tip, tipR, smoothstep(.56, .74, b) * 0.55 * gold);
    g.root = mix(vec3(.042, .058, .013), vec3(.10, .078, .026), gold);
    float dead = meadowPatches(xz, noise).y;
    g.tip = mix(g.tip, vec3(.40, .315, .165), dead * .75); g.root = mix(g.root, vec3(.12, .092, .045), dead * .7);
    g.height = 0.38 + 0.50 * smoothstep(.3, .7, b) + 0.34 * (c - .3) + 0.62 * smoothstep(.15, .6, gold) * smoothstep(.40, .54, c * .6 + b * .4);     // where it has turned it has shot up in stands
    return g;
}
/** The colour of a fallen leaf: hue 0 crimson to 1 gold (treeMap.y), r: its own chance, 0..1. Some are old and brown */
vec3 fallenLeaf(float hue, float r) {
    float h = saturate(hue + (fract(r * 17.3) - .5) * .45); vec3 c = h < .5 ? mix(vec3(.40, .026, .016), vec3(.62, .17, .024), h * 2.0) : mix(vec3(.62, .17, .024), vec3(.70, .42, .055), h * 2.0 - 1.0);
    return mix(c, vec3(.20, .098, .042), smoothstep(.62, 1.0, fract(r * 5.7))) * (.62 + .6 * fract(r * 41.9));
}
/** The path's edge as feet and grass have left it: bays and tongues, a hand to a step wide. w: the path's weight as painted (ctrl.x) */
float frayed(float w, vec2 xz, sampler2D noise) {
    float e = (textureLod(noise, xz / 2.6 + .19, 0.0).x - .5) * 1.5 + (textureLod(noise, xz / 1.1 + .43, 0.0).w - .5) * .8; return saturate(w + 4.0 * w * (1.0 - w) * e);
}
float grassMask(vec2 xz, float h, vec3 n, vec4 ctrl, vec4 trees, sampler2D noise) {
    float m = smoothstep(0.70, 0.82, n.y);
    float e = (textureLod(noise, xz / 9.0, 0.0).x - 0.5);
    m *= smoothstep(0.75, 1.35, h + e * 1.1);
    m *= 1.0 - smoothstep(0.08, 0.6, ctrl.x + e * 0.35 * step(0.02, ctrl.x));
    m *= 1.0 - ctrl.w * (1.0 - .5 * smoothstep(.62, .95, trees.w) * smoothstep(.42, .60, textureLod(noise, xz / 4.7 + .37, 0.0).x));   // round the pagoda it creeps back in
    m *= 1.0 - 0.72 * trees.x; m *= 1.0 - .85 * smoothstep(.42, .72, trees.x + (textureLod(noise, xz / 17.0, 0.0).x - .5) * .7);   // under dense crowns only litter, in wide patches
    m *= 1.0 - smoothstep(150.0, 230.0, h + e * 50.0);
    m *= 1.0 - 0.72 * meadowPatches(xz, noise).z;
    m *= 1.0 - 0.88 * smoothstep(.15, .75, trees.z + (textureLod(noise, xz / 5.3, 0.0).w - .5) * .5);   // smothered by fallen leaves
    return m;
}

struct TerrOut { vec4 pos; vec3 wp; vec4 cur, prev; };
// TerrOut: from the vertex to the fragment shader
VARYING vec3 TerrOut_wp;
VARYING vec4 TerrOut_cur;
VARYING vec4 TerrOut_prev;
#ifdef VERTEX_SHADER
void sendTerrOut(TerrOut o) { place(o.pos); TerrOut_wp = o.wp; TerrOut_cur = o.cur; TerrOut_prev = o.prev; }
#else
TerrOut receiveTerrOut() { TerrOut o; o.pos = gl_FragCoord; o.wp = TerrOut_wp; o.cur = TerrOut_cur; o.prev = TerrOut_prev; return o; }
#endif
#pragma vertex terrain_vs
layout(location = 0) in vec4 node;      // xy: corner, z: size, w: range of the level of detail
uniform sampler2D U_H;  // sLin
TerrOut terrain_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    const int G = TERRAIN_GRID; vec4 nd = node;
    vec2 g = vec2(vid % (uint(G + 1)), vid / (uint(G + 1)));
    vec2 xz = nd.xy + g * nd.z / float(G);
    float h0 = heightBilinear(U_H, xz);
    float dist = distance(vec3(xz.x, h0, xz.y), u.camPos.xyz);
    float k = saturate((dist - nd.w * 0.72) / (nd.w * 0.25));
    vec2 fr = fract(g * 0.5) * 2.0; xz -= fr * k * nd.z / float(G);     // CDLOD morph to the parent grid
    vec3 wp = vec3(xz.x, heightAt(U_H, xz), xz.y);
    TerrOut o; o.wp = wp; o.pos = u.viewProj * vec4(wp, 1); o.cur = u.viewProjNJ * vec4(wp, 1); o.prev = u.prevViewProjNJ * vec4(wp, 1); return o;
}
void main() { sendTerrOut(terrain_vs()); }
#pragma end

struct Surf { vec3 alb; vec3 nts; float h, rough, ao; };       // nts: tangent-space normal
Surf sampleMat(sampler2DArray C, sampler2DArray Nn, uint l, vec2 uv) {
    vec4 c = texture(C, vec3(uv, float(l))), n = texture(Nn, vec3(uv, float(l))); Surf s; s.alb = sq(c.rgb); s.h = c.a;
    s.nts.xy = n.xy * 2.0 - 1.0; s.nts.z = sqrt(saturate(1.0 - dot(s.nts.xy, s.nts.xy))); s.rough = n.z; s.ao = n.w; return s;
}
Surf mixS(Surf a, Surf b, float k) { a.alb = mix(a.alb, b.alb, k); a.nts = mix(a.nts, b.nts, k); a.h = mix(a.h, b.h, k); a.rough = mix(a.rough, b.rough, k); a.ao = mix(a.ao, b.ao, k); return a; }
float hblend(float ha, float hb, float w) { float d = 0.18; float a = ha + 1.0 - w, b = hb + w; float m = max(a, b) - d; float x = max(a - m, 0.0), y = max(b - m, 0.0); return (w <= 0.0) ? 0.0 : (w >= 1.0 ? 1.0 : y / (x + y + 1e-5)); }
// two scales blended with noise hide the tiling
Surf detile(sampler2DArray C, sampler2DArray Nn, uint l, vec2 uv, float k) {
    Surf a = sampleMat(C, Nn, l, uv), b = sampleMat(C, Nn, l, vec2(uv.y, -uv.x) * 0.41 + 0.37);
    b.nts.xy = vec2(-b.nts.y, b.nts.x); return mixS(a, b, smoothstep(0.35, 0.65, k + (b.h - a.h) * 0.25));
}

// GBuf: the render targets
#ifdef FRAGMENT_SHADER
layout(location = 0) out vec4 GBuf_albedo;
layout(location = 1) out vec2 GBuf_normal;
layout(location = 2) out vec4 GBuf_mat;
layout(location = 3) out vec2 GBuf_motion;
void writeGBuf(GBuf o) { GBuf_albedo = o.albedo; GBuf_normal = o.normal; GBuf_mat = o.mat; GBuf_motion = o.motion; }
#endif
#pragma fragment terrain_fs
uniform sampler2D U_Nt;  // sLin
uniform sampler2D U_noise;  // sLinRep
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_ctrlT;  // sLin
uniform sampler2D U_treeT;  // sLin
GBuf terrain_fs(TerrOut in_) {
    vec3 p = in_.wp; vec2 xz = p.xz; float dist = distance(p, u.camPos.xyz);
    vec3 N = normalAt(U_Nt, xz); vec4 ctrl = texture(U_ctrlT, worldToUV(xz)); vec4 tr = texture(U_treeT, worldToUV(xz));
    float n1 = texture(U_noise, xz / 37.0).x, n2 = texture(U_noise, xz / 7.3).w, n3 = texture(U_noise, xz / 310.0).x;
    float slope = 1.0 - N.y;
    GrassLook gl = grassLook(xz, U_noise);
    ctrl.x = frayed(ctrl.x, xz, U_noise);
    float gm = grassMask(xz, p.y, N, ctrl, tr, U_noise);

    Surf s = detile(U_C, U_Nn, MAT_SOIL, xz / 2.6, n2);
    Surf moss = detile(U_C, U_Nn, MAT_MOSS, xz / 2.1, n1);
    float mossW = smoothstep(0.46, 0.62, n1 + tr.x * 0.22 - ctrl.x * .4 + tr.w * .13) * (1.0 - .9 * ctrl.w * (1.0 - tr.w)); // none where people tread
    s = mixS(s, moss, hblend(s.h, moss.h, mossW * 0.85));
    // fallen leaves: scattered below the canopies, and round maples and ginkgos a thick carpet in the colour of the tree
    if (max(tr.x, tr.z) > 0.02) {
        float carpet = smoothstep(.12, .62, tr.z + (n1 - .5) * .3 + (n2 - .5) * .45) * (1.0 - .8 * ctrl.w * (1.0 - .8 * tr.w)), many = max(tr.x * (1.0 - .8 * ctrl.w * (1.0 - .8 * tr.w)), carpet);
        vec3 la = fallenLeaf(tr.y, .37) * .8, lc = la * .5; float lv = .9 * carpet;      // between the leaves on top lie older ones, in their shade
        for (int k = 0; k < 3; k++) {                           // three overlapping layers of leaves, one per cell
            float ra = float(k) * 1.1; vec2 q = vec2(xz.x * cos(ra) - xz.y * sin(ra), xz.x * sin(ra) + xz.y * cos(ra)) * (8.0 + float(k)) + float(k) * 37.7; vec2 c = floor(q), f = fract(q) - 0.5; vec4 h = hashCell(ivec2(c), uint(40 + k));
            if (h.x > many * 1.25) continue; f -= (h.yz - .5) * 0.3; float an = h.w * 6.283; f = vec2(f.x * cos(an) - f.y * sin(an), f.x * sin(an) + f.y * cos(an)); float vn; float s = leafShape(uint(tr.y > 0.5 ? 1 : 0), f + vec2(0, 0.32), 0.72, vn);
            if (s > 0.0) { lv = 1.0; lc = fallenLeaf(tr.y, fract(h.x * 917.3)) * (.75 + .25 * float(k)) * (vn < .02 ? 1.25 : 1.0); } }
        float far_ = saturate(dist / 32.0); lc = mix(lc, la, lv > 0.0 ? far_ : 1.0); lv = mix(lv, max(0.5 * tr.x, .92 * carpet), far_);
        s.alb = mix(s.alb, lc, lv * 0.9);
    }
    // round the houses the earth is swept every morning and trodden hard: pale, smooth, with the strokes of the broom in it. It frays out into the grass
    if (ctrl.w * (1.0 - tr.w) > .02) {
        float yard = smoothstep(.30, .75, ctrl.w + (n2 - .5) * .7 + (n1 - .5) * .4) * (1.0 - ctrl.x) * (1.0 - smoothstep(0.0, .4, tr.w)), an = xz.x * .8 + xz.y * .6 + 1.2 * (n1 - .5) * 6.0;
        float broom = .5 + .5 * sin(an * 55.0 + 9.0 * n2), damp = smoothstep(.5, .7, texture(U_noise, xz / 3.1 + .3).x);
        vec3 hard = mix(vec3(.205, .160, .108), vec3(.285, .232, .165), n1) * (.80 + .34 * s.h) * (1.0 + .10 * (broom - .5) * smoothstep(30.0, 8.0, dist)) * mix(1.0, .72, damp);
        s.alb = mix(s.alb, hard, .86 * yard); s.nts.xy *= 1.0 - .55 * yard; s.rough = mix(s.rough, .92, yard);
    }
    // shore
    float shoreW = smoothstep(1.75, 0.75, p.y + (n2 - 0.5) * 1.3);
    if (shoreW > 0.0) { Surf pb = detile(U_C, U_Nn, MAT_PEBBLE, xz / 1.7, n1); s = mixS(s, pb, hblend(s.h, pb.h, shoreW)); gl.tip = mix(gl.tip, pb.alb, shoreW); }
    if (ctrl.x > 0.01) { Surf pa = detile(U_C, U_Nn, MAT_PATH, xz / 2.3, n2); s = mixS(s, pa, hblend(s.h, pa.h, ctrl.x)); }
    // far meadow takes over the average look of the blades
    float farG = smoothstep(60.0, 230.0, dist) * gm;
    vec3 meadow = mix(gl.root, gl.tip, 0.62) * (0.78 + 0.5 * n2);
    float under = gm * (1.0 - farG);
    s.alb = mix(s.alb * (1.0 - 0.45 * under), meadow, max(farG, mix(.12, .35, smoothstep(6.0, 40.0, dist)) * gm)); s.nts = normalize(mix(s.nts, vec3(0, 0, 1), farG * .8)); s.ao = mix(s.ao, 1.0, farG);
    // turf: what the ground between the tufts is covered with, short old blades lying criss-cross, green ones among straw-coloured ones
    float turf = smoothstep(.04, .45, gm + (n2 - .5) * .25) * (1.0 - farG) * (1.0 - .8 * smoothstep(.1, .5, tr.x));
    if (turf > .01) {
        float near = 1.0 - smoothstep(9.0, 30.0, dist), lie = .5, hue = .5;
        if (near > .01) { lie = 0.0; for (int k = 0; k < 4; k++) { float a = float(k) * .83 + .3 + 1.2 * n2; vec2 q = vec2(xz.x * cos(a) - xz.y * sin(a), xz.x * sin(a) + xz.y * cos(a)); q.x += .02 * vn3(vec3(q * 5.0, float(k)));
            float b = smoothstep(.05, .75, vn3(vec3(q.x * 165.0, q.y * 13.0, float(k) * 7.0))) * (.55 + .45 * vn3(vec3(q * 3.0, float(k) + 20.0))); if (b > lie) { lie = b; hue = .5 + .5 * vn3(vec3(q.x * 90.0, q.y * 5.0, float(k) * 3.0)); } } lie = mix(.45, lie, near); hue = mix(.5, hue, near); }
        vec3 tc = mix(gl.root * .8, mix(gl.tip, vec3(.34, .27, .15), .25 + .5 * hue), .22 + .68 * lie) * (.62 + .4 * n2); s.alb = mix(s.alb, tc, turf * .88); s.ao = mix(s.ao, .55 + .45 * lie, turf); s.rough = mix(s.rough, .9, turf); s.nts *= 1.0 - .6 * turf;
    }
    float transl = farG * 0.55;
    // conifer-covered slopes out of instancing range
    float forest = smoothstep(0.42, 0.56, texture(U_noise, xz / 620.0 + .17).x) * smoothstep(330.0, 230.0, p.y + (n1 - .5) * 90.0) * smoothstep(0.55, 0.70, N.y) * smoothstep(900.0, 1250.0, dist);
    s.alb = mix(s.alb, vec3(.034, .046, .02) * (0.6 + 0.9 * n2), forest * 0.9);

    vec3 nrm = normalize(N + vec3(s.nts.x, 0, s.nts.y) * 0.85);

    // rock: triplanar, steep slopes and altitude
    float rk = smoothstep(0.185, 0.30, slope + (n1 - 0.5) * 0.16 + (n2 - .5) * 0.08 + smoothstep(200.0, 420.0, p.y) * 0.1);
    if (rk > 0.002) {
        float sc = dist > 350.0 ? 1.0 / 46.0 : 1.0 / 7.5;
        float bl = smoothstep(250.0, 500.0, dist);
        vec3 w = pow(abs(N), vec3(5)); w /= w.x + w.y + w.z;
        Surf r; vec3 rn = vec3(0); r.alb = vec3(0); r.h = 0.0; r.ao = 0.0; r.rough = 0.0;
        for (int k = 0; k < 3; k++) {
            if (w[k] < 0.03) continue;
            vec2 q = k == 0 ? p.zy : k == 1 ? p.xz : p.xy;
            Surf a = sampleMat(U_C, U_Nn, MAT_ROCK, q / 7.5); Surf b = sampleMat(U_C, U_Nn, MAT_ROCK, q / 46.0);
            Surf e = sampleMat(U_C, U_Nn, MAT_ROCK, q / 210.0 + 0.31); Surf t = mixS(mixS(a, b, 0.35 + 0.45 * bl), e, 0.15 + 0.45 * bl); t.alb *= mix(1.0, 0.55 + 1.1 * e.h * b.h * 1.6, bl);
            r.alb += t.alb * w[k]; r.h += t.h * w[k]; r.ao += t.ao * w[k]; r.rough += t.rough * w[k];
            rn += w[k] * (k == 0 ? vec3(0, t.nts.y, t.nts.x) : k == 1 ? vec3(t.nts.x, 0, t.nts.y) : vec3(t.nts.x, t.nts.y, 0));
        }
        float strata = texture(U_noise, vec2(n3 * 0.4, p.y / 55.0)).x; r.alb *= 0.65 + 0.7 * strata; r.alb *= mix(vec3(1), vec3(1.12, 1.0, .86), n1);
        float k = hblend(s.h, r.h, rk);
        s.alb = mix(s.alb, r.alb, k); s.rough = mix(s.rough, r.rough, k); s.ao = mix(s.ao, r.ao, k); transl *= 1.0 - k;
        nrm = normalize(mix(nrm, normalize(N + rn * (1.1 + 1.3 * bl)), k));
    }
    // snow on the peaks
    N = normalize(N); vec3 Nb = normalize(normalAt(U_Nt, xz + vec2(9, 0)) + normalAt(U_Nt, xz - vec2(9, 0)) + normalAt(U_Nt, xz + vec2(0, 9)) + normalAt(U_Nt, xz - vec2(0, 9)) + N);
    float sn = smoothstep(255.0, 375.0, p.y + (n1 - 0.5) * 110.0 + (n3 - .5) * 120.0) * smoothstep(0.52, 0.70, Nb.y * .75 + N.y * .25 + (n2 - .5) * .14);
    if (sn > 0.002) { s.alb = mix(s.alb, vec3(.78, .82, .88), sn); s.rough = mix(s.rough, 0.6, sn); nrm = normalize(mix(nrm, N, sn * 0.75)); transl *= 1.0 - sn; s.ao = mix(s.ao, 1.0, sn * .7); }
    // wet band at the waterline
    float wet = smoothstep(0.42, 0.02, p.y + (n2 - .5) * .16); s.alb *= mix(1.0, 0.45, wet); s.rough = mix(s.rough, 0.18, wet * 0.9);
    weatherSurface(s.alb, s.rough, p, N, 1.0 - 0.6 * rk);
    // wet turf and grass are dark, not a mirror: the old blades break the film of water up
    float cover = smoothstep(.01, .22, max(turf, gm)); s.rough = mix(s.rough, max(s.rough, .74), cover);
    // puddles collect in the flat, worn parts
    if (u.weather.w > 0.05 && dist < 260.0) { float pn = texture(U_noise, xz / 6.1 + .2).x * .62 + texture(U_noise, xz / 2.2).w * .38 + 0.10 * ctrl.x - 0.35 * gm - s.h * 0.10; float pud = smoothstep(0.66 - 0.11 * u.weather.w, 0.73 - 0.11 * u.weather.w, pn) * smoothstep(0.972, 0.992, N.y) * (1.0 - u.weather.z) * smoothstep(0.1, 0.6, u.weather.w) * (1.0 - .95 * cover);
        if (pud > 0.0) { vec2 rg = rainRipple(xz, u.camPos.w, u.weather.x) * smoothstep(22.0, 6.0, dist) * u.weather.x; s.alb = mix(s.alb, s.alb * .42, pud); s.rough = mix(s.rough, 0.05, pud); nrm = normalize(mix(nrm, normalize(vec3(-rg.x, 1, -rg.y)), pud)); transl *= 1.0 - pud; s.ao = mix(s.ao, 1.0, pud); } }
    GBuf o; o.albedo = vec4(sqrt(saturate(s.alb)), s.ao * (1.0 - 0.35 * under) * (1.0 - 0.35 * tr.x)); o.normal = octEnc(nrm); o.mat = vec4(s.rough, transl, 0, 0.5); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(terrain_fs(receiveTerrOut())); }
#pragma end
