// ================================================================ GPU-driven grass
// Places the plants of one tile of ground, once: one vertex per cell, written out by transform feedback (src/render/grass.ts keeps those with height).
// grid: xy first cell, z spacing, w kind (0 grass, 1 pampas, 2 spider lily, 3 fern, 4 broad-leaved weeds; 5, the leaves of a pampas tussock, comes with 1). 
// cover that buries it in the fraction of its kind
#pragma vertex grass_place
// Plants of several stems: a block of n x n cells shares one root, each cell a stem of it. Returns the root; id: the plant's own random numbers
vec2 plantRoot(ivec2 cell, int n, float s, uint salt, out vec4 id, out int stem) {
    ivec2 b = ivec2(floor((vec2(cell) + .5) / float(n))), k = cell - b * n; stem = k.y * n + k.x; id = hashCell(b, salt);
    return (vec2(b) + .1 + .8 * hashCell(b, salt + 5u).xy) * float(n) * s;
}
uniform vec4 U_grid;
uniform int U_cells;
uniform uint U_ring;
uniform sampler2D U_H;  // sLin
uniform sampler2D U_Nt;  // sLin
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_ctrlT;  // sLin
uniform sampler2D U_treeT;  // sLin
out vec4 tfA;      // root, facing
out vec4 tfB;      // height, width, shade, kind
void main() {
    gl_Position = vec4(0); tfA = vec4(0); tfB = vec4(0);
    ivec2 cell = ivec2(U_grid.xy) + ivec2(gl_VertexID % U_cells, gl_VertexID / U_cells); vec4 h = hashCell(cell, U_ring + 11u);
    vec2 xz = (vec2(cell) + h.xy) * U_grid.z; int type = int(U_grid.w), stem = 0; vec4 id = vec4(0);
    if (type == 1) xz = plantRoot(cell, 4, U_grid.z, 71u, id, stem); else if (type > 2 && type < 6) xz = plantRoot(cell, 3, U_grid.z, 73u + uint(type) * 8u, id, stem);
    // grass stands in tufts, its blades leaning outwards; a tuft has a height of its own
    vec4 tuft = vec4(.5); vec2 out_ = vec2(0);
    if (type == 0) { const float T = .27; ivec2 tc = ivec2(floor(xz / T)); tuft = hashCell(tc, 97u); vec2 mid = (vec2(tc) + .25 + .5 * tuft.xy) * T; out_ = xz - mid; xz -= out_ * (.12 + .30 * tuft.w); }
    float y = heightAt(U_H, xz); vec3 p = vec3(xz.x, y, xz.y);
    vec3 n = normalAt(U_Nt, xz); vec4 c = textureLod(U_ctrlT, worldToUV(xz), 0.0); vec4 tr = textureLod(U_treeT, worldToUV(xz), 0.0);
    c.x = frayed(c.x, xz, U_noise);
    float m = grassMask(xz, y, n, c, tr, U_noise); if (type == 1 || type == 2) m *= 1.0 - c.w; vec4 h2 = hashCell(cell, U_ring + 37u);
    GrassLook gl = grassLook(xz, U_noise); vec4 b; float face = h.z * 6.2831853;
    if (type == 0) {
        if (h2.x > m) return;
        float hh = gl.height * (0.30 + 0.95 * pow(h2.y, 1.4)) * (.72 + .56 * tuft.z) * (0.45 + 0.55 * m) * (1.0 - 0.35 * tr.x);
        face = mod(atan(out_.y, out_.x) + (h.z - .5) * 3.4, 6.2831853);
        hh *= 1.0 - 0.55 * smoothstep(0.15, 0.75, c.y) * (c.y > 0.0 ? 1.0 : 0.0);                                       // shorter towards the path
        // lain flat: all more or less one way, turning slowly over the patch. How flat goes into the facing as whole turns, 0 to 7
        float lain = meadowPatches(xz, U_noise).x * (1.0 - .8 * c.x);
        if (lain > .05) { face = mix(face, textureLod(U_noise, xz / 19.0, 0.0).x * 14.0 + (h.z - .5) * 1.6, step(h2.w, lain * 1.3)); face = mod(face, 6.2831853) + 6.2831853 * floor(lain * 7.0 * (.55 + .45 * h2.y) + .5); hh *= 1.0 - .15 * lain; }
        b = vec4(hh, (0.0008 + 0.045 * U_grid.z) * (0.6 + 0.8 * h2.z) * mix(.22, 1.0, smoothstep(.04, .42, hh)),     // short blades are fine ones, not cut-off long ones
             h2.w, 0.499 * min(1.0, h2.x / max(m, 1e-4)));
    } else if (type == 1) {                                     // pampas grass
        float pn = textureLod(U_noise, xz / 61.0 + .71, 0.0).x; float pm = smoothstep(0.485, 0.60, pn + 0.05 * smoothstep(4.0, 1.0, y)) * m * (1.0 - smoothstep(.45, .8, c.y));
        if (id.x > pm * 0.9) return;                            // a tussock: arching leaves all round, some stems with heads out of the middle
        int heads = 2 + int(id.y * 5.0); float a = float(stem) * 2.399 + id.z * 6.28, rr = sqrt((float(stem) + .5) / 16.0) * mix(.10, .24, id.w); face = a + (h.z - .5) * .9;
        xz += vec2(cos(a), sin(a)) * rr * (stem < heads ? .5 : 1.0); p = vec3(xz.x, heightAt(U_H, xz), xz.y);
        float big = .75 + .45 * id.w;
        if (stem < heads) b = vec4((1.15 + .75 * h2.y) * big, .075 * (.75 + .5 * h2.z), h2.w, 1.0 + .98 * id.z);
        else b = vec4((.75 + .55 * h2.y) * big, .0085 * (.8 + .5 * h2.z), h2.w, 5.0 + .98 * id.z);
    } else if (type == 6) {                                     // fallen leaves on top of the carpet that terrain_fs paints, thinning out around it
        float thick = tr.z + (textureLod(U_noise, xz / 7.3, 0.0).w - .5) * .45 + (textureLod(U_noise, xz / 37.0, 0.0).x - .5) * .3;
        if (h2.x > (.10 * smoothstep(.02, .15, tr.z) + .85 * smoothstep(.15, .65, thick)) * (1.0 - .72 * c.x) * (1.0 - .8 * c.w * (1.0 - smoothstep(.55, .9, tr.w))) || y < .3) return;
        p.y += .008 + .028 * h2.w * h2.w + .05 * m * h2.y;
        b = vec4(.030 + .020 * h2.y, 1.0, h2.w, 6.0 + .98 * saturate(tr.y));
    } else if (type == 3) {                                     // ferns: rosettes in the shade of the trees, in colonies
        float pn = textureLod(U_noise, xz / 17.0 + .41, 0.0).x, pm = smoothstep(.08, .35, tr.x) * smoothstep(.38, .52, pn) * (1.0 - c.w) * (1.0 - smoothstep(.25, .6, c.x)) * smoothstep(.72, .85, n.y) * smoothstep(1.4, 2.2, y);
        if (id.x > pm * .75 || float(stem) > 5.0 + id.y * 4.0) return;
        face = float(stem) * 2.399 + id.z * 6.28 + (h.z - .5) * .5;
        b = vec4((.6 + .4 * id.w) * (.75 + .4 * h2.y), .13 * (.7 + .6 * id.w), h2.w, 3.0 + .98 * id.z);
    } else if (type == 4) {                                     // broad-leaved weeds: along the path, and first to come back on worn ground
        float pn = textureLod(U_noise, xz / 7.0 + .83, 0.0).w, edge = smoothstep(.72, .86, c.y) * (1.0 - smoothstep(.12, .45, c.x)), bare = meadowPatches(xz, U_noise).z;
        float pm = saturate(edge * smoothstep(.34, .52, pn) + bare * .7 + .05 * gl.lush) * (1.0 - smoothstep(.12, .4, c.x)) * (1.0 - c.w) * smoothstep(.72, .85, n.y) * smoothstep(1.4, 2.2, y);
        if (id.x > pm * .8 || float(stem) > 4.0 + id.y * 5.0) return;
        face = float(stem) * 2.399 + id.z * 6.28 + (h.z - .5) * .6;
        b = vec4((.13 + .17 * id.w) * (.7 + .5 * h2.y), .030 * (.8 + .9 * id.w), h2.w, 4.0 + .98 * id.z);
    } else {                                                    // red spider lilies line the path and the groves
        // in clumps a couple of metres across, the band along the path wider here and narrower there, and a few strays between
        float pn = textureLod(U_noise, xz / 23.0 + .23, 0.0).w, cl = textureLod(U_noise, xz / 2.9 + .61, 0.0).y, nb = textureLod(U_noise, xz / 9.0 + .37, 0.0).x;
        float band = smoothstep(.22 + .3 * (nb - .5), .62 + .3 * (nb - .5), c.y), clump = smoothstep(0.42, 0.64, cl);
        float pm = smoothstep(0.5, 0.62, pn) * saturate(band + tr.x * .7) * m * mix(0.08, 1.0, clump);
        if (h2.x > pm * 0.8 && h2.x > 0.012 * band * m) return;
        b = vec4((0.30 + 0.36 * h2.y) * (0.8 + 0.3 * clump), 0.115 * (0.8 + .4 * h2.z), h2.w, 2);
    }
    if (b.x < 0.02) return;
    tfA = vec4(p, face); tfB = b;
}
#pragma end

struct GrassOut { vec4 pos; vec3 n; vec3 col; vec2 uv; vec4 cur, prev; float ao, transl; float kind; float hash; };
vec3 bladePoint(vec3 root, float h, vec2 lean, float t) {
    vec3 tip = normalize(vec3(lean.x, 1.0, lean.y)) * h; vec3 mid = vec3(lean.x * 0.16 * h, h * 0.58, lean.y * 0.16 * h);
    return root + 2.0 * t * (1.0 - t) * mid + t * t * tip;
}
/** A point on a plant at t along it: a blade, but for the head of pampas, which nods over to one side by nod */
vec3 plantPoint(int kind, vec3 root, float h, vec2 lean, float t, vec2 nod, vec4 broken) {
    vec3 p = bladePoint(root, h, lean, min(t, broken.w));                       // broken: which way the end hangs, and from where along the blade
    if (t > broken.w) p += broken.xyz * (t - broken.w) * h;
    if (kind == 1) { float k = max(t - .5, 0.0) / .5; p += vec3(nod.x, -.55 * length(nod), nod.y) * k * k * h; }
    return p;
}
// GrassOut: from the vertex to the fragment shader
VARYING vec3 GrassOut_n;
VARYING vec3 GrassOut_col;
VARYING vec2 GrassOut_uv;
VARYING vec4 GrassOut_cur;
VARYING vec4 GrassOut_prev;
VARYING float GrassOut_ao;
VARYING float GrassOut_transl;
flat VARYING float GrassOut_kind;
flat VARYING float GrassOut_hash;
#ifdef VERTEX_SHADER
void sendGrassOut(GrassOut o) { place(o.pos); GrassOut_n = o.n; GrassOut_col = o.col; GrassOut_uv = o.uv; GrassOut_cur = o.cur; GrassOut_prev = o.prev; GrassOut_ao = o.ao; GrassOut_transl = o.transl; GrassOut_kind = o.kind; GrassOut_hash = o.hash; }
#else
GrassOut receiveGrassOut() { GrassOut o; o.pos = gl_FragCoord; o.n = GrassOut_n; o.col = GrassOut_col; o.uv = GrassOut_uv; o.cur = GrassOut_cur; o.prev = GrassOut_prev; o.ao = GrassOut_ao; o.transl = GrassOut_transl; o.kind = GrassOut_kind; o.hash = GrassOut_hash; return o; }
#endif
#pragma vertex grass_vs
layout(location = 0) in vec4 a0;      // root, facing
layout(location = 1) in vec4 a1;      // height, width, shade, kind (see grass_place)
uniform uvec4 U_seg;                  // x: segments
uniform vec4 U_range;                 // the ring: inner and outer radius, fade widths
uniform vec2 U_thin;                  // by the outer end of the ring: the share of its plants still drawn, and how much wider they are
uniform float U_solid;                // nearer than this, plant by plant, solid_vs draws the heads
uniform float U_wide;                 // blades get wider where fewer are drawn
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_Nt;  // sLin
GrassOut grass_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    // No circle around the camera may show where one ring hands over to the next. So plants do not shrink all together: each has a distance of
    // its own at which it goes (all stems of a plant the same). The ring thins out all the way to its outer end, what is left getting wider,
    // until it is as sparse as the next one; there the two are exchanged, plant by plant
    vec4 bb = a1; int kind = int(floor(bb.w)); float dc = distance(a0.xz, u.camPos.xz), own = fract((kind == 0 || kind == 2 ? bb.z : fract(bb.w)) * 57.31);
    float far_ = U_range.y - U_range.w, thin = saturate((dc - U_range.x - U_range.z) / max(far_ - U_range.x - U_range.z, 1.0));
    float share = pow(U_thin.x, thin) * saturate((U_range.y - dc) / U_range.w); if (U_range.x > 0.0) share *= saturate((dc - U_range.x) / U_range.z);
    float fd = smoothstep(0.0, .12, share * 1.12 - own); bb.y *= mix(1.0, U_thin.y, thin);
    if (kind == 0 && bb.w / 0.499 > 1.0) fd = 0.0;
    bool solid = kind == 1 && dc < U_solid * (.8 + .4 * own);
    bb.x *= fd; bb.y *= U_wide; GrassOut o;
    if (bb.x < 0.02) { o.pos = vec4(0, 0, -2, 1); return o; }
    float h = bb.x; vec3 root = a0.xyz;
    uint n = U_seg.x; float t = float(vid / 2u) / float(n); if (solid) t *= .72; float s = float(((vid & 1u) != 0u) ? 1 : -1);
    if (kind == 0 && vid == n * 2u) { t = 1.0; s = 0.0; }
    vec2 f = vec2(cos(a0.w), sin(a0.w)); float h1 = fract(bb.z * 7.3), lain = floor(a0.w / 6.2831853) / 7.0; // whole turns: how flat the blade lies
    float flex = kind == 0 ? 1.35 * (1.0 - .7 * lain) : (kind == 1 ? 0.36 : (kind == 5 ? .8 : (kind == 4 ? .12 : 0.35)));
    float bend = kind == 0 ? 0.12 + 1.15 * h1 * h1 + 3.2 * lain : (kind == 1 ? .10 + .22 * h1 : (kind == 2 ? .16 : (kind == 5 ? .55 + .8 * h1 : (kind == 3 ? .7 + .8 * h1 : 1.1 + 1.6 * h1))));
    float ph = bb.z * 6.28;
    vec2 w0 = windField(root.xz, u.camPos.w, U_noise), w1 = windField(root.xz, u.prevCamPos.w, U_noise);
    w0 += f.yx * 0.085 * sin(u.camPos.w * 5.2 + ph + root.x) * length(w0); w1 += f.yx * 0.085 * sin(u.prevCamPos.w * 5.2 + ph + root.x) * length(w1);
    vec2 l0 = f * bend + w0 * flex, l1 = f * bend + w1 * flex;
    vec2 dp = root.xz - u.player.xz; float pd = length(dp); float push = smoothstep(0.75, 0.15, pd) * step(abs(root.y - u.player.y), 1.5);
    l0 += dp / max(pd, .05) * push * 2.6;
    vec2 dq = root.xz - u.prevPlayer.xz; float qd = length(dq); l1 += dq / max(qd, .05) * smoothstep(0.75, 0.15, qd) * step(abs(root.y - u.prevPlayer.y), 1.5) * 2.6;
    // one blade in six is broken over, the dead ones more often
    float hb = fract(bb.z * 91.7), dry = kind == 0 ? step(.80, fract(bb.z * 13.7)) : 0.0; vec4 br = vec4(0, 0, 0, 2);
    if (kind == 0 && hb < .13 + .25 * dry) { float ab = a0.w + (h1 - .5) * 2.4; br = vec4(cos(ab) * .85, -.25 - .5 * h1, sin(ab) * .85, .38 + .4 * fract(bb.z * 57.1)); }
    float droop = .05 + .17 * fract(bb.z * 31.7); vec2 n0 = (normalize(l0 + 1e-4) + w0 * .45) * droop, n1 = (normalize(l1 + 1e-4) + w1 * .45) * droop;
    vec3 p0 = plantPoint(kind, root, h, l0, t, n0, br), p1 = plantPoint(kind, root, h, l1, t, n1, br);
    vec3 tan_ = normalize(plantPoint(kind, root, h, l0, t + 0.06, n0, br) - plantPoint(kind, root, h, l0, t - 0.06, n0, br));
    float dist = distance(root, u.camPos.xyz); vec3 V = normalize(u.camPos.xyz - p0);
    vec3 side = vec3(-f.y, 0, f.x);
    vec3 camSide = normalize(cross(tan_, V));
    side = normalize(mix(side, camSide * sign(dot(camSide, side) + 1e-4), kind == 0 ? 0.45 : (kind == 3 || kind == 4 ? .12 : 0.95)));
    float minW = dist * length(u.camRight.xyz) * u.renderSize.z * (kind == 0 ? 0.95 : 0.0);
    float w = bb.y;
    if (kind == 0) w = max(w * (1.0 - t * t * 0.9), minW * (1.0 - t * 0.6)); 
    if (kind == 5) w *= 1.0 - .85 * t * t;
    if (kind != 0) w = max(w, dist * length(u.camRight.xyz) * u.renderSize.z * 0.6);
    p0 += side * s * w; p1 += side * s * w;
    vec3 nb = normalize(cross(side, tan_)); if (dot(nb, V) < 0.0) nb = -nb;
    nb = normalize(nb + side * s * 0.55);
    vec3 tn = normalAt(U_Nt, root.xz);
    float short_ = kind == 0 ? smoothstep(.34, .10, a1.x) : 0.0; o.n = normalize(mix(nb, tn, max(0.55 + 0.35 * saturate(dist / 60.0), .92 * short_)));      // a meadow is lit as a whole: single blades turned from the sun would show as dark ticks
    GrassLook gl = grassLook(root.xz, U_noise);
    // blade by blade: greener or yellower than the meadow around it, some dead and grey-brown; the ends dry first
    float v = 0.68 + 0.6 * bb.z, hue = fract(bb.z * 29.3); vec3 tip = gl.tip * v * mix(vec3(.80, 1.02, .75), vec3(1.16, .97, .95), hue), root_ = gl.root;
    tip = mix(tip, vec3(.36, .285, .175) * (.65 + .6 * hue), dry * .85); root_ = mix(root_, vec3(.105, .08, .048), dry * .7);
    o.col = mix(root_, tip, pow(t, 0.85)); if (kind == 0) o.col = mix(o.col, vec3(.33, .235, .125) * v, smoothstep(.55 + .5 * h1, 1.05 + .3 * h1, t) * .8);
    o.col *= 1.0 - 0.28 * u.weather.w;
    o.ao = mix(0.30, 1.0, smoothstep(0.0, 0.7, t)); o.ao = mix(o.ao, 0.45 + .55 * t, saturate(dist / 120.0)); o.transl = 0.75 * t + .1;
    if (kind == 0) { float low = smoothstep(.32, .08, a1.x); o.ao = mix(o.ao, 1.0, .8 * low); o.col = mix(o.col, mix(root_, tip, .75), low * (1.0 - t)); }   // short grass stands in the light down to its foot
    o.uv = vec2(s, t); o.kind = bb.w; o.hash = bb.z;
    o.pos = u.viewProj * vec4(p0, 1); o.cur = u.viewProjNJ * vec4(p0, 1); o.prev = u.prevViewProjNJ * vec4(p1, 1); return o;
}
void main() { sendGrassOut(grass_vs()); }
#pragma end
#pragma fragment grass_fs
GBuf grass_fs(GrassOut in_) {
    // close to: folded along the middle, with fine veins and brown specks
    float x = in_.uv.x, near = 1.0 - smoothstep(.12, .45, fwidth(x)), t = in_.uv.y;
    if (near > 0.0) { float speck = smoothstep(.30, .42, gnoise(vec2(x * 1.4 + in_.hash * 91.0, t * 34.0), vec2(4096), 3.0));
        in_.col *= 1.0 + near * (.10 * sin(x * 13.0) + (x > 0.0 ? .13 : -.13) - .30 * (1.0 - smoothstep(.0, .13, abs(x)))); in_.col = mix(in_.col, vec3(.15, .088, .042), near * speck * .55 * step(.35, in_.hash)); }
    GBuf o; o.albedo = vec4(sqrt(saturate(in_.col * (0.9 + 0.2 * smoothstep(0.0, 0.4, abs(in_.uv.x))))), in_.ao); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(mix(0.52, 0.28, u.weather.w * (1.0 - u.weather.z)), in_.transl * (1.0 - 0.6 * u.weather.z), 0, 0.35); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(grass_fs(receiveGrassOut())); }
#pragma end
#pragma fragment plume_fs
GBuf plume_fs(GrassOut in_) {
    if (in_.pos.z > 0.0 && smoothstep(0.5, 1.8, 1.0 / in_.pos.w) < ign(in_.pos.xy, u.params.x)) discard;
    float t = in_.uv.y, x = in_.uv.x; vec3 col = in_.col; float tr = in_.transl;
    int kind = int(in_.kind); float id = fract(in_.kind) / .98, aoLow = .35; // id: the same for all stems of a plant
    if (kind == 1) {
        // the head: a loose fan of silky strands from along the top of the stem, longer on the side it nods to. Young ones are narrow and
        // reddish, then they open and go silver, and by the end of autumn some have blown away to a few grey threads
        float age = saturate(id * .75 + in_.hash * .35), open = smoothstep(.05, .45, age), spent = smoothstep(.82, .98, age);
        if (t > 0.56) {
            float k = (t - 0.56) / 0.44, px = fwidth(x), cover = 1.0 - smoothstep(.02, .035 + px, abs(x) - .01) * 1.0; if (k > .55) cover = 0.0;
            float lean = in_.hash > .5 ? 1.0 : -1.0, shade = 0.0, fuzz = gnoise(vec2(x * 9.0 + in_.hash * 31.0, k * 14.0), vec2(4096), 7.0);
            for (int i = 0; i < 16; i++) {
                float a = fract(in_.hash * 17.3 + float(i) * .618), b = fract(in_.hash * 43.1 + float(i) * .381), side = (i & 1) == 0 ? lean : -lean;
                if (b < spent * .6) continue;
                float s0 = float(i) / 16.0 * .55, len = (.36 + .24 * a) * (1.0 - .25 * s0), al = (k - s0) / len; if (al < 0.0 || al > 1.0) continue;
                float reach = mix(.16, .9, open) * (.35 + .65 * b) * (side == lean ? 1.0 : .7), cx = side * reach * pow(al, .75) + .03 * sin(al * 9.0 + a * 6.0);
                float wd = (.022 + .05 * sin(PI * pow(al, .6))) * (1.0 - .4 * spent), d = abs(x - cx);
                float hair = .5 + .5 * sin((k * 95.0 - d * 60.0) + a * 40.0 + 5.0 * fuzz);  // silky hairs standing off the strand, forwards
                float c = (1.0 - smoothstep(wd * .2, wd * (1.0 + .5 * hair) + px, d)) * mix(1.0, .55 + .45 * hair, smoothstep(wd * .25, wd, d)) * (.95 - .35 * al); if (c > cover) { cover = c; shade = .6 * a + .4 * hair; }
            }
            if (cover * 1.15 < ign(in_.pos.xy, u.params.x)) discard;
            vec3 young = vec3(.40, .215, .135), silver = vec3(.56, .47, .345), old = vec3(.40, .355, .29);
            col = mix(mix(young, silver, open), old, spent) * (.55 + .55 * shade + .15 * k); tr = .9;
        } else { if (abs(x) > max(.045, fwidth(x) * .7)) discard; col = mix(vec3(.21, .19, .07), vec3(.36, .26, .11), id); }
    } else if (kind == 3) {                                     // a fern frond: leaflets either side of the stalk, shorter to the tip, toothed
        float ax = abs(x), prof = smoothstep(.10, .30, t) * pow(1.0 - t, .62) * 1.12, v = t * 19.0 - ax * 1.5 + (x > 0.0 ? .5 : 0.0), q = abs(fract(v) - .5), tooth = .05 * abs(fract(ax * 9.0) - .5);
        bool leaflet = ax < prof * (.90 + .16 * fract(floor(v) * .618 + in_.hash)) && q < .40 * (1.0 - .72 * ax / max(prof, .02)) + tooth;
        if (!leaflet && ax > .035) discard;
        float turn = saturate(smoothstep(.45, .95, id) + (in_.hash - .6) * .5 + t * .25 * step(.4, id)); // turning, whole plants at a time
        col = mix(vec3(.055, .115, .022), vec3(.36, .215, .05), turn) * (.75 + .5 * in_.hash) * (.72 + .5 * smoothstep(.0, .35, q)); if (ax < .035) col = vec3(.16, .13, .045); tr = .55; aoLow = .3;
    } else if (kind == 5) {                                     // leaves of the tussock: green to straw, a pale rib
        col = mix(vec3(.13, .15, .035), vec3(.42, .31, .12), saturate(id * .7 + t * .5 + (in_.hash - .5) * .5)) * (.8 + .4 * in_.hash) * (1.0 + .5 * (1.0 - smoothstep(.0, .22, abs(x)))); tr = .5; aoLow = .15;
    } else if (kind == 4) {                                     // a broad leaf: stalk, blade with ribs, browned and bitten here and there
        float ax = abs(x), k = (t - .16) / .84, prof = k > 0.0 ? sin(PI * pow(k, .62)) * .96 : 0.0, bite = gnoise(vec2(x * 3.0 + in_.hash * 37.0, t * 7.0), vec2(4096), 9.0);
        if (ax > max(prof - max(bite - .15, 0.0) * .5, .07 * step(t, .93)) || bite > .52) discard;
        float rib = min(abs(fract(t * 6.0 - ax * 1.3) - .5) * 2.0, 1.0), brown = saturate(smoothstep(.55, 1.0, ax / max(prof, .05)) * smoothstep(.3, .8, in_.hash) + smoothstep(.75, .95, id) * .7);
        col = mix(mix(vec3(.075, .135, .030), vec3(.13, .17, .045), in_.hash), vec3(.27, .135, .045), brown) * (.85 + .2 * smoothstep(.0, .3, rib)) * (ax < .05 ? 1.45 : 1.0); tr = .45; aoLow = .4;
    }
    col *= 1.0 - .25 * u.weather.w;
    GBuf o; o.albedo = vec4(sqrt(saturate(col)), mix(aoLow, 1.0, t)); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(kind == 4 ? .5 : 0.75, tr, 0, 0.25); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(plume_fs(receiveGrassOut())); }
#pragma end

// ================================================================ fallen leaves: small curled cards, each lying its own way
#pragma vertex fallen_vs
layout(location = 0) in vec4 a0;      // root, facing
layout(location = 1) in vec4 a1;      // half size, -, chance, 3 + colour
uniform vec4 U_range;
uniform sampler2D U_Nt;  // sLin
GrassOut fallen_vs() {
    GrassOut o; float dc = distance(a0.xz, u.camPos.xz), r = a1.z, own = fract(r * 57.31), size = a1.x * smoothstep(0.0, .12, saturate((U_range.y - dc) / U_range.w) * 1.12 - own) * (1.0 + .5 * smoothstep(8.0, U_range.y, dc));
    if (size < .003) { o.pos = vec4(0, 0, -2, 1); return o; }
    float y = float(gl_VertexID / 2) - 1.0, x = (gl_VertexID & 1) != 0 ? 1.0 : -1.0, r2 = fract(r * 311.7), r3 = fract(r * 719.3);
    // lying on the slope, tipped a little, some more; curled up along the middle and at the tip
    vec3 n = normalAt(U_Nt, a0.xz); float tip = .15 + .75 * r2 * r2 * r2, ta = r3 * 6.2831853; n = normalize(n + vec3(cos(ta), 0, sin(ta)) * tip);
    vec3 f = normalize(cross(n, vec3(sin(a0.w), 0, cos(a0.w)))), s = cross(n, f); float curl = .15 + .5 * fract(r * 97.1);
    vec3 p = a0.xyz + (f * y + s * x) * size + n * size * (curl * (y * y * .7 + (y == 0.0 ? 0.0 : .5)) + tip * .4);
    o.n = normalize(n - (f * y + s * x) * curl * .8); o.uv = vec2(x, y); o.kind = a1.w; o.hash = r; o.ao = .75 + .25 * r2; o.transl = .35;
    o.col = fallenLeaf(fract(a1.w) / .98, r) * (1.0 - .3 * u.weather.w);
    o.pos = u.viewProj * vec4(p, 1); o.cur = u.viewProjNJ * vec4(p, 1); o.prev = u.prevViewProjNJ * vec4(p, 1); return o;
}
void main() { sendGrassOut(fallen_vs()); }
#pragma end
#pragma fragment fallen_fs
GBuf fallen_fs(GrassOut in_) {
    bool fan = fract(in_.kind) > .5; float vein, a = leafShape(fan ? 1u : 0u, vec2(in_.uv.x * .5, in_.uv.y * .5 + .45), 1.0, vein); if (a <= 0.0) discard;
    vec3 col = in_.col * (vein < .02 ? 1.25 : 1.0) * (.72 + .5 * smoothstep(-.9, .6, in_.uv.y)) * (.9 + .2 * gnoise(in_.uv * 3.0 + in_.hash * 71.0, vec2(4096), 5.0));
    GBuf o; o.albedo = vec4(sqrt(saturate(col)), in_.ao); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(mix(.62, .3, u.weather.w * (1.0 - u.weather.z)), in_.transl, 0, .4 - .05); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(fallen_fs(receiveGrassOut())); }
#pragma end

// ================================================================ solid flowers: ribbons bent in the vertex shader, no two alike
// Spider lilies: 5 to 7 florets round the top of a bare stem, each of six narrow wavy petals that curl right back and of long stamens that
// arch out and up. Heads of pampas: a fan of silky strands off the top of the stem.
// U_parts: ribbons of the first sort and their segments, ribbons of the second sort and theirs. Indices join each ribbon's vertices (grass.ts)
#pragma vertex solid_vs
layout(location = 0) in vec4 a0;
layout(location = 1) in vec4 a1;
uniform ivec4 U_parts;
uniform vec4 U_lod;                   // from and to which distance, how much wider the ribbons are, 1: pampas
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_Nt;  // sLin
struct Ribbon { vec3 p, side, n; };
/** An arc of length L that starts th0 off the axis a and ends th1 off it, turning towards r */
Ribbon arc(vec3 base, vec3 a, vec3 r, float th0, float th1, float L, float t) {
    float k = th1 - th0, th = th0 + k * t; if (abs(k) < 1e-3) k = 1e-3;
    Ribbon o; o.p = base + L * (a * (sin(th) - sin(th0)) + r * (cos(th0) - cos(th))) / k; o.n = r * cos(th) - a * sin(th); o.side = cross(a, r); return o;
}
void frame(vec3 a, out vec3 e1, out vec3 e2) { e1 = normalize(cross(a, abs(a.y) < .9 ? vec3(0, 1, 0) : vec3(1, 0, 0))); e2 = cross(a, e1); }
/** A vertex of a lily: ribbon i (first the petals, then the stamens, then the stem), at t along it, s across it (-1, 1) */
vec3 lily(vec3 root, float h, vec2 lean, float seed, float size, int i, float t, float s, out vec3 n, out vec3 col, out float tr) {
    vec3 top = bladePoint(root, h, lean, 1.0), U = normalize(top - bladePoint(root, h, lean, .9));
    float age = fract(seed * 97.1), pale = fract(seed * 13.7), hue = fract(seed * 71.3), px = distance(root, u.camPos.xyz) * length(u.camRight.xyz) * u.renderSize.z;
    float spent = smoothstep(.80, .95, age), young = smoothstep(.14, .02, age); tr = .38;
    int petals = U_parts.x, stamens = U_parts.z, perFloret = petals / 7, stPerFloret = max(stamens / 7, 1);
    if (i >= petals + stamens) {
        vec3 p = bladePoint(root, h, lean, t), V = normalize(u.camPos.xyz - p), side = normalize(cross(U, V)); n = normalize(V + side * s * .9);
        col = mix(vec3(.055, .085, .022), vec3(.13, .15, .045), t) * mix(1.0, .75, spent); tr = .2; return p + side * s * max(.0034 * size, px * .5);
    }
    bool petal = i < petals; int k = petal ? i : i - petals, f = petal ? k / perFloret : k / stPerFloret, j = petal ? k % perFloret : k % stPerFloret;
    vec4 hf = hashCell(ivec2(int(seed * 65535.0), f), 31u), hj = hashCell(ivec2(int(seed * 65535.0), k), petal ? 41u : 43u);
    int florets = 5 + int(fract(seed * 5.1) * 2.99); if (f >= florets) { n = U; col = vec3(0); return top; }
    vec3 e1, e2; frame(U, e1, e2); float az = (float(f) + .5 * hf.x) * 6.2831853 / float(florets) + seed * 40.0, el = mix(.05, .75, hf.y) - .5 * spent;
    vec3 a = normalize((e1 * cos(az) + e2 * sin(az)) * cos(el) + U * sin(el)), b1, b2; frame(a, b1, b2);
    vec3 base = top + a * .014 * size; float open = (1.0 - young * .85) * (.78 + .3 * hf.z);
    vec3 crimson = mix(vec3(.30, .012, .012), vec3(.44, .045, .018), hue); crimson = mix(crimson, vec3(.42, .11, .085), smoothstep(.85, 1.0, pale) * .7);
    if (petal) {
        float ph = (float(j) + .5 + .35 * (hj.x - .5)) * 6.2831853 / float(perFloret), L = (.047 + .012 * hj.y) * size * (1.0 - .3 * spent);
        Ribbon q = arc(base, a, b1 * cos(ph) + b2 * sin(ph), .16, mix(.3, 3.0 + .7 * hj.z + .6 * spent, open), L, t);
        float w = .0033 * size * U_lod.z * (.85 + .3 * hj.w) * pow(sin(3.14159 * pow(t * .95 + .03, .72)), .8) * (1.0 - .45 * spent);
        // the edges ripple; dry petals twist
        vec3 p = q.p + q.side * s * w + q.n * s * w * .85 * sin(t * 19.0 + hj.x * 20.0) * smoothstep(.1, .4, t) + q.side * .004 * spent * sin(t * 9.0 + hj.y * 9.0);
        n = q.n; col = mix(crimson * vec3(.55, .5, .6), crimson * 1.18, smoothstep(.0, .75, t)) * (.82 + .36 * hj.w);
        col = mix(col, vec3(.23, .085, .055) * (.7 + .6 * hj.x), spent * .85); col = mix(col, vec3(.20, .22, .09), young * .35 * (1.0 - t)); return p;
    }
    float ph = (float(j) + hj.x * .6) * 6.2831853 / float(stPerFloret), L = (.088 + .026 * hj.y) * size * mix(.45, 1.0, open) * (1.0 - .25 * spent);
    vec3 d = normalize(a + (b1 * cos(ph) + b2 * sin(ph)) * (.20 + .16 * hj.z)), p = base + L * (d * t + (U * .34 + (hj.w - .5) * .1 * b1) * t * t), V = normalize(u.camPos.xyz - p), side = normalize(cross(d + U * .6 * t, V));
    bool anther = t > .95; n = normalize(V + side * s * .8); col = anther ? mix(vec3(.30, .19, .07), vec3(.12, .05, .03), hj.z) : crimson * mix(1.0, 1.35, t) + vec3(.02, .008, .006);
    col = mix(col, vec3(.20, .09, .06), spent * .7); return p + side * s * max((anther ? .0016 : .00055) * size, px * .42);
}
/** A vertex of a head of pampas: strand i of U_parts.x, off the upper part of the stem */
vec3 plume(vec3 root, float h, vec2 lean, vec2 nod, float seed, float id, int i, float t, float s, out vec3 n, out vec3 col, out float tr) {
    float age = saturate(id * .75 + seed * .35), open = smoothstep(.05, .45, age), spent = smoothstep(.82, .98, age); vec4 hj = hashCell(ivec2(int(seed * 65535.0), i), 47u);
    float big = h / 1.5, at = .60 + .13 * (float(i) + hj.x) / float(U_parts.x); vec4 none = vec4(0, 0, 0, 2);
    vec3 o = plantPoint(1, root, h, lean, at, nod, none), T = normalize(plantPoint(1, root, h, lean, at + .04, nod, none) - o), e1, e2; frame(T, e1, e2);
    float az = hj.y * 6.2831853, L = (.20 + .15 * hj.z) * big * (1.25 - 1.6 * (at - .60)) * step(spent * .5, hj.w);
    vec3 out_ = e1 * cos(az) + e2 * sin(az), over = normalize(vec3(nod.x, 0, nod.y) + 1e-4); float spread = mix(.05, .42, open) * (.5 + .8 * hj.w);
    vec3 d = normalize(T + out_ * spread + over * .22), bow = over * (.30 + .25 * open) + vec3(0, -.30 - .25 * open, 0) + out_ * .10; float wob = .02 * sin(t * 11.0 + hj.x * 30.0) * t;
    vec3 p = o + L * (d * t + bow * t * t * .8 + out_ * wob), dir = normalize(d + bow * 1.6 * t), V = normalize(u.camPos.xyz - p), side = normalize(cross(dir, V));
    float w = big * mix(.0055, .0085, open) * U_lod.z * (1.0 - .35 * spent) * pow(sin(3.14159 * pow(t * .97 + .02, .55)), .7);
    vec3 young = vec3(.36, .20, .135), silver = vec3(.50, .425, .325), old = vec3(.38, .335, .27);
    n = normalize(V * .6 + side * s * .7 + vec3(0, .5, 0)); col = mix(mix(young, silver, open), old, spent) * (.66 + .5 * hj.z) * (.62 + .5 * t); tr = .9; return p + side * s * w;
}
GrassOut solid_vs() {
    GrassOut o; o.pos = vec4(0, 0, -2, 1); int kind = int(floor(a1.w)); float dc = distance(a0.xz, u.camPos.xz), own = fract((kind == 2 ? a1.z : fract(a1.w)) * 57.31), d = dc / (.8 + .4 * own);
    if (kind != (U_lod.w > .5 ? 1 : 2) || d < U_lod.x || d >= U_lod.y) return o;
    // vertex, then ribbon and place in it
    int v = gl_VertexID, a = U_parts.x * (U_parts.y + 1) * 2, b = U_parts.z * (U_parts.w + 1) * 2, i, seg;
    if (v < a) { seg = U_parts.y; i = v / ((seg + 1) * 2); v -= i * (seg + 1) * 2; } else if (v < a + b) { seg = U_parts.w; v -= a; i = v / ((seg + 1) * 2); v -= i * (seg + 1) * 2; i += U_parts.x; } else { seg = U_parts.y; v -= a + b; i = U_parts.x + U_parts.z; }
    float t = float(v / 2) / float(seg), s = (v & 1) == 1 ? 1.0 : -1.0, h = a1.x, h1 = fract(a1.z * 7.3); vec3 root = a0.xyz;
    if (kind == 2) h *= saturate((55.0 - dc) / 6.0 + own);
    vec2 f = vec2(cos(a0.w), sin(a0.w)), w0 = windField(root.xz, u.camPos.w, U_noise), w1 = windField(root.xz, u.prevCamPos.w, U_noise); float flex = kind == 1 ? .36 : .35, bend = kind == 1 ? .10 + .22 * h1 : .08 + .22 * h1, ph = a1.z * 6.28;
    w0 += f.yx * 0.085 * sin(u.camPos.w * 5.2 + ph + root.x) * length(w0); w1 += f.yx * 0.085 * sin(u.prevCamPos.w * 5.2 + ph + root.x) * length(w1);
    vec2 l0 = f * bend + w0 * flex, l1 = f * bend + w1 * flex, dp = root.xz - u.player.xz, dq = root.xz - u.prevPlayer.xz; float pd = length(dp), qd = length(dq);
    l0 += dp / max(pd, .05) * smoothstep(0.75, 0.15, pd) * step(abs(root.y - u.player.y), 1.5) * 2.6; l1 += dq / max(qd, .05) * smoothstep(0.75, 0.15, qd) * step(abs(root.y - u.prevPlayer.y), 1.5) * 2.6;
    float droop = .05 + .17 * fract(a1.z * 31.7); vec2 n0 = (normalize(l0 + 1e-4) + w0 * .45) * droop, n1 = (normalize(l1 + 1e-4) + w1 * .45) * droop;
    vec3 p0, p1, n, n_, col, c_; float tr, t_, size = a1.y / .115;
    if (kind == 2) { p0 = lily(root, h, l0, a1.z, size, i, t, s, n, col, tr); p1 = lily(root, h, l1, a1.z, size, i, t, s, n_, c_, t_); }
    else { p0 = plume(root, h, l0, n0, a1.z, fract(a1.w) / .98, i, t, s, n, col, tr); p1 = plume(root, h, l1, n1, a1.z, fract(a1.w) / .98, i, t, s, n_, c_, t_); }
    vec3 V = normalize(u.camPos.xyz - p0); if (dot(n, V) < 0.0) n = -n;
    o.n = normalize(n + vec3(0, .25, 0)); o.col = col; o.uv = vec2(s, t); o.kind = kind == 1 ? 1.0 : (i < U_parts.x ? 2.0 : 6.0); o.hash = fract(a1.z + float(i) * .618);
    float high = saturate((p0.y - root.y) / max(h, .05)); o.ao = mix(.3, 1.0, high) * (kind == 2 && i < U_parts.x ? mix(.55, 1.0, smoothstep(.0, .5, t)) : 1.0); o.transl = tr;
    o.pos = u.viewProj * vec4(p0, 1); o.cur = u.viewProjNJ * vec4(p0, 1); o.prev = u.prevViewProjNJ * vec4(p1, 1); return o;
}
void main() { sendGrassOut(solid_vs()); }
#pragma end
#pragma fragment solid_fs
GBuf solid_fs(GrassOut in_) {
    if (in_.pos.z > 0.0 && smoothstep(0.5, 1.8, 1.0 / in_.pos.w) < ign(in_.pos.xy, u.params.x)) discard;
    float x = in_.uv.x, t = in_.uv.y, ax = abs(x), near = 1.0 - smoothstep(.15, .5, fwidth(x)); vec3 col = in_.col; int kind = int(in_.kind + .5);
    if (kind == 1) {                                            // silk: hairs that leave the strand forwards, thinning outwards
        float g = gnoise(vec2(t * 46.0 - ax * 7.0 + in_.hash * 77.0, x * 2.2), vec2(4096), 7.0), fine = gnoise(vec2(t * 130.0 - ax * 16.0, x * 5.0 + in_.hash * 31.0), vec2(4096), 9.0);
        float c = (1.0 - smoothstep(.10, 1.0, ax)) * 1.15 + (.55 * g + .35 * fine) * near; c = mix(c, .62, .5 * (1.0 - near)); if (c < .15 + .75 * ign(in_.pos.xy, u.params.x)) discard;
        col *= 1.0 + near * (.35 * g + .2 * fine) - .28 * (1.0 - smoothstep(.0, .2, ax)) * near;
    } else if (kind == 2) col *= 1.0 + near * (.24 * (1.0 - smoothstep(.0, .22, ax)) + .07 * sin(x * 16.0) - .12 * smoothstep(.75, 1.0, ax));  // a paler rib, fine veins
    col *= 1.0 - .25 * u.weather.w;
    GBuf o; o.albedo = vec4(sqrt(saturate(col)), in_.ao); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(kind == 1 ? .8 : .48, in_.transl, 0, 0.25); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(solid_fs(receiveGrassOut())); }
#pragma end
