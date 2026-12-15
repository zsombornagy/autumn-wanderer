// ================================================================ GPU-driven grass
// Places the plants of one tile of ground, once: one vertex per cell, written out by transform feedback (src/render/grass.ts keeps those with height).
// grid: xy first cell, z spacing, w kind (0 grass, 1 pampas, 2 spider lily). 
// cover that buries it in the fraction of its kind
#pragma vertex grass_place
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
    vec2 xz = (vec2(cell) + h.xy) * U_grid.z;
    float y = heightAt(U_H, xz); vec3 p = vec3(xz.x, y, xz.y);
    vec3 n = normalAt(U_Nt, xz); vec4 c = textureLod(U_ctrlT, worldToUV(xz), 0.0); vec2 tr = textureLod(U_treeT, worldToUV(xz), 0.0).xy;
    float m = grassMask(xz, y, n, c, tr, U_noise); vec4 h2 = hashCell(cell, U_ring + 37u);
    GrassLook gl = grassLook(xz, U_noise); vec4 b; int type = int(U_grid.w);
    if (type == 0) {
        if (h2.x > m) return;
        float hh = gl.height * (0.55 + 0.75 * h2.y) * (0.45 + 0.55 * m) * (1.0 - 0.35 * tr.x);
        hh *= 1.0 - 0.55 * smoothstep(0.0, 0.55, c.y) * (c.y > 0.0 ? 1.0 : 0.0);                                       // shorter towards the path
        b = vec4(hh, 0.0085 * (0.75 + 0.5 * h2.z) * (U_grid.z / 0.105) * 0.62 + 0.0035, h2.w, 0.499 * min(1.0, h2.x / max(m, 1e-4)));
    } else if (type == 1) {                                     // pampas grass
        float pn = textureLod(U_noise, xz / 61.0 + .71, 0.0).x; float pm = smoothstep(0.53, 0.63, pn + 0.05 * smoothstep(4.0, 1.0, y)) * m * (1.0 - smoothstep(.45, .8, c.y));
        if (h2.x > pm * 0.85) return;
        b = vec4(0.95 + 0.75 * h2.y, 0.050 * (0.8 + .5 * h2.z), h2.w, 1);
    } else {                                                    // red spider lilies line the path and the groves
        // in clumps a couple of metres across, the band along the path wider here and narrower there, and a few strays between
        float pn = textureLod(U_noise, xz / 23.0 + .23, 0.0).w, cl = textureLod(U_noise, xz / 2.9 + .61, 0.0).y, nb = textureLod(U_noise, xz / 9.0 + .37, 0.0).x;
        float band = smoothstep(.22 + .3 * (nb - .5), .62 + .3 * (nb - .5), c.y), clump = smoothstep(0.42, 0.64, cl);
        float pm = smoothstep(0.5, 0.62, pn) * saturate(band + tr.x * .7) * m * mix(0.08, 1.0, clump);
        if (h2.x > pm * 0.8 && h2.x > 0.012 * band * m) return;
        b = vec4((0.30 + 0.36 * h2.y) * (0.8 + 0.3 * clump), 0.115 * (0.8 + .4 * h2.z), h2.w, 2);
    }
    if (b.x < 0.02) return;
    tfA = vec4(p, h.z * 6.2831853); tfB = b;
}
#pragma end

struct GrassOut { vec4 pos; vec3 n; vec3 col; vec2 uv; vec4 cur, prev; float ao, transl; float kind; float hash; };
vec3 bladePoint(vec3 root, float h, vec2 lean, float t) {
    vec3 tip = normalize(vec3(lean.x, 1.0, lean.y)) * h; vec3 mid = vec3(lean.x * 0.16 * h, h * 0.58, lean.y * 0.16 * h);
    return root + 2.0 * t * (1.0 - t) * mid + t * t * tip;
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
uniform float U_wide;                 // blades get wider where fewer are drawn
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_Nt;  // sLin
GrassOut grass_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    // fades at the ends of the ring
    vec4 bb = a1; float dc = distance(a0.xz, u.camPos.xz), fd = 1.0 - smoothstep(U_range.y - U_range.w, U_range.y, dc);
    if (U_range.x > 0.0) fd *= smoothstep(U_range.x, U_range.x + U_range.z, dc);
    int kind = int(floor(bb.w));
    if (kind == 0 && bb.w / 0.499 > 1.0) fd = 0.0;
    bb.x *= fd; bb.y *= U_wide; GrassOut o;
    if (bb.x < 0.02) { o.pos = vec4(0, 0, -2, 1); return o; }
    float h = bb.x; vec3 root = a0.xyz;
    uint n = U_seg.x; float t = float(vid / 2u) / float(n); float s = float(((vid & 1u) != 0u) ? 1 : -1);
    if (kind == 0 && vid == n * 2u) { t = 1.0; s = 0.0; }
    vec2 f = vec2(cos(a0.w), sin(a0.w));
    float flex = kind == 0 ? 1.35 : (kind == 1 ? 0.62 : 0.35);
    float bend = (kind == 0 ? 0.30 + 0.65 * fract(bb.z * 7.3) : 0.16);
    float ph = bb.z * 6.28;
    vec2 w0 = windField(root.xz, u.camPos.w, U_noise), w1 = windField(root.xz, u.prevCamPos.w, U_noise);
    w0 += f.yx * 0.085 * sin(u.camPos.w * 5.2 + ph + root.x) * length(w0); w1 += f.yx * 0.085 * sin(u.prevCamPos.w * 5.2 + ph + root.x) * length(w1);
    vec2 l0 = f * bend + w0 * flex, l1 = f * bend + w1 * flex;
    vec2 dp = root.xz - u.player.xz; float pd = length(dp); float push = smoothstep(0.75, 0.15, pd) * step(abs(root.y - u.player.y), 1.5);
    l0 += dp / max(pd, .05) * push * 2.6;
    vec2 dq = root.xz - u.prevPlayer.xz; float qd = length(dq); l1 += dq / max(qd, .05) * smoothstep(0.75, 0.15, qd) * step(abs(root.y - u.prevPlayer.y), 1.5) * 2.6;
    vec3 p0 = bladePoint(root, h, l0, t), p1 = bladePoint(root, h, l1, t);
    vec3 tan_ = normalize(bladePoint(root, h, l0, t + 0.06) - bladePoint(root, h, l0, t - 0.06));
    float dist = distance(root, u.camPos.xyz); vec3 V = normalize(u.camPos.xyz - p0);
    vec3 side = vec3(-f.y, 0, f.x);
    vec3 camSide = normalize(cross(tan_, V));
    side = normalize(mix(side, camSide * sign(dot(camSide, side) + 1e-4), kind == 0 ? 0.45 : 0.95));
    float minW = dist * length(u.camRight.xyz) * u.renderSize.z * (kind == 0 ? 0.95 : 0.0);
    float w = bb.y;
    if (kind == 0) w = max(w * (1.0 - t * t * 0.9), minW * (1.0 - t * 0.6)); 
    if (kind != 0) w = max(w, dist * length(u.camRight.xyz) * u.renderSize.z * 0.6);
    p0 += side * s * w; p1 += side * s * w;
    vec3 nb = normalize(cross(side, tan_)); if (dot(nb, V) < 0.0) nb = -nb;
    nb = normalize(nb + side * s * 0.55);
    vec3 tn = normalAt(U_Nt, root.xz);
    o.n = normalize(mix(nb, tn, 0.45 + 0.4 * saturate(dist / 90.0)));
    GrassLook gl = grassLook(root.xz, U_noise);
    float v = 0.72 + 0.56 * bb.z;
    o.col = mix(gl.root, gl.tip * v, pow(t, 0.85)); o.col = mix(o.col, o.col * vec3(1.25, .95, .6), step(0.86, fract(bb.z * 13.7)));
    o.col *= 1.0 - 0.28 * u.weather.w;
    o.ao = mix(0.22, 1.0, smoothstep(0.0, 0.85, t)); o.ao = mix(o.ao, 0.45 + .55 * t, saturate(dist / 120.0)); o.transl = 0.75 * t + .1;
    o.uv = vec2(s, t); o.kind = float(kind); o.hash = bb.z;
    o.pos = u.viewProj * vec4(p0, 1); o.cur = u.viewProjNJ * vec4(p0, 1); o.prev = u.prevViewProjNJ * vec4(p1, 1); return o;
}
void main() { sendGrassOut(grass_vs()); }
#pragma end
#pragma fragment grass_fs
GBuf grass_fs(GrassOut in_) {
    GBuf o; o.albedo = vec4(sqrt(saturate(in_.col * (0.9 + 0.2 * smoothstep(0.0, 0.4, abs(in_.uv.x))))), in_.ao); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(mix(0.52, 0.28, u.weather.w * (1.0 - u.weather.z)), in_.transl * (1.0 - 0.6 * u.weather.z), 0, 0.35); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(grass_fs(receiveGrassOut())); }
#pragma end
#pragma fragment plume_fs
GBuf plume_fs(GrassOut in_) {
    if (in_.pos.z > 0.0 && smoothstep(0.5, 1.8, 1.0 / in_.pos.w) < ign(in_.pos.xy, u.params.x)) discard;
    float t = in_.uv.y, x = in_.uv.x; vec3 col = in_.col; float tr = in_.transl;
    if (in_.kind < 1.5) {
        if (t > 0.6) {
            float k = (t - 0.6) / 0.4; float prof = sin(pow(k, 0.75) * PI) * 0.95 + 0.05;
            float st = gnoise(vec2((abs(x) * 1.1 - k * 5.5) * 7.0, x * 2.5 + in_.hash * 50.0), vec2(4096), 3.0) + 0.6 * gnoise(vec2(x * 9.0 + in_.hash * 31.0, (k * 9.0 - abs(x) * 5.0) * 3.0), vec2(4096), 5.0);
            if (abs(x) > 0.09 && abs(x) > prof * (0.62 + 0.55 * st)) discard;
            col = mix(vec3(.50, .40, .27), vec3(.82, .74, .60), saturate(.5 + st * .6 + k * .3)) * (0.8 + .3 * in_.hash); tr = 1.0;
        } else { if (abs(x) > .085) discard; col = vec3(.32, .25, .10); }
    } else {
        if (t > 0.6) {                                         // curled petals radiating from the stem top
            // no two alike: head size, petal count, a nod to one side, and the colour: crimson to scarlet, some fading, a rare white one
            float h1 = fract(in_.hash * 13.7), h2 = fract(in_.hash * 71.3), h3 = fract(in_.hash * 5.1), h4 = fract(in_.hash * 97.1);
            vec2 q = vec2(x - (h3 - .5) * 0.22, (t - 0.80) / 0.20) / mix(0.74, 1.04, h1); float r = length(q), a = atan(q.y, q.x) + in_.hash * 6.0;
            float pet = abs(fract(a * mix(1.45, 2.05, h2) + 0.35 * r) - 0.5); float fil = abs(fract(a * 3.2 - 0.2 * r) - 0.5);
            bool inside = (pet < 0.21 * (1.15 - r) + 0.03 && r < 0.86) || (fil < 0.05 && r < mix(0.85, 1.05, h3)) || (abs(x) < 0.07 && q.y < 0.0);
            if (!inside) discard;
            vec3 deep = vec3(.34, .008, .012), lit = mix(vec3(.78, .035, .025), vec3(.86, .1, .03), smoothstep(.6, .9, h2));
            if (h1 < 0.12) { deep = vec3(.36, .05, .05); lit = vec3(.62, .17, .14); }      // past their best
            if (h4 < 0.03) { deep = vec3(.62, .58, .5); lit = vec3(.92, .89, .82); }
            col = mix(deep, lit, smoothstep(0.1, .9, r)) * mix(0.82, 1.12, fract(in_.hash * 41.9)); tr = .6;
            if (abs(x) < 0.07 && q.y < -.15) col = vec3(.10, .16, .04);
        } else { if (abs(x) > .05) discard; col = vec3(.085, .14, .035); }
    }
    col *= 1.0 - .25 * u.weather.w;
    GBuf o; o.albedo = vec4(sqrt(saturate(col)), mix(0.35, 1.0, t)); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(0.75, tr, 0, 0.25); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(plume_fs(receiveGrassOut())); }
#pragma end
