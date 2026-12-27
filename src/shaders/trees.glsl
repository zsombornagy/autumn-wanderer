// ================================================================ trees
vec3 treeSway(vec3 wp, vec3 base, float lh, float leaf, float t, sampler2D noise) {
    vec2 w = windField(base.xz, t, noise); float ph = hash12(base.xz) * 6.28;
    float k = sq(lh / 12.0) * 0.30; vec3 o = vec3(w.x, 0, w.y) * k * (1.0 + 0.35 * sin(t * 1.3 + ph));
    if (leaf > 0.0) { vec3 q = wp * 1.7; vec2 w2 = windField(wp.xz, t, noise); float s = length(w2);
        o += vec3(sin(t * 2.6 + q.x + q.z), sin(t * 3.3 + q.y * 1.3 + q.x) * 0.8, cos(t * 2.9 + q.z)) * 0.055 * s * leaf + vec3(w2.x, -0.15 * s, w2.y) * 0.10 * leaf; }
    return o;
}
// No two trees alike, though there are only a few shapes: each is stretched taller and slimmer or squatter and wider, and its leaves have not
// all turned at once. Keyed off where it stands, the same for its mesh, its shadow and its impostor
vec2 treeShape(vec3 base) {
    vec2 h = hash22(base.xz * 0.37 + 11.3); float k = mix(0.84, 1.22, h.x);
    return vec2(k, mix(0.88, 1.12, h.y) * mix(1.06, 0.95, (k - 0.84) / 0.38));
}
// The foot of a tree follows the ground, so that on a slope no root hangs in the air: how much higher it lies here than at the trunk
float treeFoot(sampler2D H, vec2 xz, vec3 base, float lh) { float k = 1.0 - smoothstep(.25, 1.6, lh); return k > 0.0 ? k * clamp(heightAt(H, xz) - heightAt(H, base.xz), -1.2, 1.2) : 0.0; }
// how far a tree has turned: some still half green, most turned through
float treeTurned(vec3 base) { return mix(0.55, 1.3, hash12(base.xz * 0.53 + 3.7)); }
const vec3 TREE_GREEN = vec3(0.30, 0.36, 0.07);
// Maples and ginkgos turn bough by bough, the top and the outside first: olive where they have not begun, then yellow or orange, then the tree's own
// colour, and at last dark and dry. So one crown shows them all, some trees early and some late
vec3 turning(vec3 tint, vec3 base, vec3 op) {
    vec3 q = op + base.zxy * 0.7;
    float bough = gnoise(q.xz * .27 + q.y * .19, vec2(1e4), 41.0), clump = gnoise(q.zy * .75 + q.x * .5, vec2(1e4), 42.0), fine = gnoise(q.xy * 2.3 + q.z, vec2(1e4), 43.0);
    float a = mix(.26, .74, hash12(base.xz * 0.53 + 3.7)) + bough * 1.9 + clump * .75 + fine * .25 + (op.y / 10.0 - .6) * .45, y = smoothstep(.38, .60, tint.g / tint.r);
    vec3 first = mix(vec3(.95, .50, .055), vec3(.70, .66, .08), y), old = mix(vec3(.46, .035, .03), vec3(.78, .40, .06), y);
    vec3 c = mix(mix(vec3(.27, .33, .06), first, smoothstep(.04, .22, a)), tint * 1.08, smoothstep(.34, .52, a)); c = mix(c, old, .85 * smoothstep(.90, 1.2, a));
    return c * (.84 + .32 * saturate(fine + .5));
}
// how bare a bough is, 0..1: a few trees have lost much of their leaves already, at the top first, most only a little here and there
float bareness(vec3 tint, vec3 base, vec3 op) {
    if (tint.r <= tint.g * 1.12) return 0.0;
    float h = hash12(base.xz * .71 + 9.1), much = h > .76 ? .85 : .42 * h; vec3 q = op + base.yzx * .9;
    return smoothstep(.0, .3, gnoise(q.xy * .33 + q.z * .24, vec2(1e4), 44.0) * 1.9 + (op.y / 10.0 - .6) * .8 - .62 + much);
}
// a leaf's colour: the tree's own, but greener in patches and low down where it is turning late, warmer (red towards orange, gold towards
// lemon) in others, and each cluster a little lighter or darker
vec3 leafTint(vec3 tint, vec3 base, vec3 op) {
    if (tint.r > tint.g * 1.12) return turning(tint, base, op);
    vec3 q = op * 0.24 + base.zxy * 0.1;
    float n1 = gnoise(q.xz + q.y * 0.6, vec2(1e4), 41.0), n2 = gnoise(q.zy * 1.7 + q.x, vec2(1e4), 42.0), n3 = gnoise(q.xy * 2.3, vec2(1e4), 43.0);
    float t = treeTurned(base) + n1 * 0.9 + (op.y / 10.0 - 0.6) * 0.4;
    vec3 c = mix(TREE_GREEN, tint, smoothstep(0.3, 0.75, t));
    c *= mix(vec3(1), vec3(0.96, 1.35, 1.0), saturate(n2 * 1.6 + 0.2) * 0.8);
    return c * (0.86 + 0.28 * saturate(n3 + 0.5));
}
// the impostor's single colour: about the average of its leaves'
vec3 leafTintMean(vec3 tint, vec3 base) { return mix(TREE_GREEN, tint, smoothstep(0.2, 0.75, treeTurned(base))) * vec3(1.0, 1.07, 1.0); }
// Trees never block the camera, nor the view of the wanderer: leaves and wood near the lens, and inside a tube from the camera to the
// wanderer (at the focus distance, u.post.x, along the view), dither away. Gliding low over a forest, the crowns open around the wanderer
void seeThrough(vec3 wp, vec4 pos) {
    vec3 d = wp - u.camPos.xyz; float t = dot(d, u.camFwd.xyz), f = u.post.x, tube = smoothstep(0.9, 1.6, length(d - u.camFwd.xyz * t)) + step(t, 0.0) + smoothstep(f - 1.4, f - 0.4, t);
    if (min(smoothstep(0.9, 3.2, 1.0 / pos.w), tube) < ign(pos.xy + 5.0, u.params.x)) discard;
}
#pragma vertex tree_vs
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_H;  // sLin
MeshOut tree_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    MeshVertex a = meshVertex(); Instance I = instance(); MeshOut o; float leaf = float(((a.mat & 0x10000u) != 0u) ? 1 : 0);
    vec2 sh = treeShape(I.posScale.xyz); o.op = a.p * I.posScale.w * vec3(sh.y, sh.x, sh.y); o.on = normalize(a.n / vec3(sh.y, sh.x, sh.y)); vec3 p = qrot(I.quat, o.op) + I.posScale.xyz; if (leaf == 0.0) p.y += treeFoot(U_H, p.xz, I.posScale.xyz, o.op.y);
    o.wp = p + treeSway(p, I.posScale.xyz, o.op.y, leaf, u.camPos.w, U_noise); vec3 pp = p + treeSway(p, I.posScale.xyz, o.op.y, leaf, u.prevCamPos.w, U_noise);
    o.n = qrot(I.quat, o.on); o.uv = a.uv; o.col = unpack4x8(a.color); if (leaf > 0.0) o.col.rgb *= leafTint(I.tint.rgb, I.posScale.xyz, o.op); o.mat = a.mat; o.fade = I.tint.w; o.q = leaf > 0.0 ? vec4(bareness(I.tint.rgb, I.posScale.xyz, o.op), 0, 0, 1) : I.quat;
    o.pos = u.viewProj * vec4(o.wp, 1); o.cur = u.viewProjNJ * vec4(o.wp, 1); o.prev = u.prevViewProjNJ * vec4(pp, 1); return o;
}
void main() { sendMeshOut(tree_vs()); }
#pragma end
#pragma fragment wood_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_H;  // sLin
GBuf wood_fs(MeshOut in_) { seeThrough(in_.wp, in_.pos); lodFade(in_.fade, in_.pos.xy); GBuf o = shadeMesh(in_, U_C, U_Nn, U_noise); settle(o, in_, 1.0, U_C, U_noise, U_H); return o; }
void main() { writeGBuf(wood_fs(receiveMeshOut())); }
#pragma end
#pragma fragment leaf_fs
uniform sampler2D U_noise;  // sLinRep
uniform sampler2DArray U_F0;  // sLinRep
uniform sampler2DArray U_F1;  // sLinRep
GBuf leaf_fs(MeshOut in_) {
    uint l = in_.mat & 0xffu; seeThrough(in_.wp, in_.pos);
    lodFade(in_.fade, in_.pos.xy); vec4 c = texture(U_F0, vec3(in_.uv, float(l))); if (c.a < mix(0.42, 1.02, in_.q.x)) discard; vec4 n = texture(U_F1, vec3(in_.uv, float(l)));
    vec3 N = normalize(in_.n); vec3 nts = vec3(n.xy * 2.0 - 1.0, 1); N = normalize(N + (perturb(N, in_.wp, in_.uv, normalize(nts)) - N) * 0.6);
    vec3 alb = sq(c.rgb * 1.2) * in_.col.rgb; float rough = 0.55, tr = n.z * (l == 2u ? 0.45 : 0.95); weatherSurface(alb, rough, in_.wp, normalize(in_.n), 0.45);
    GBuf o; o.albedo = vec4(sqrt(saturate(alb)), n.w * in_.col.a); o.normal = octEnc(N); o.mat = vec4(rough, tr, 0, 0.35); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(leaf_fs(receiveMeshOut())); }
#pragma end

// impostors -------------------------------------------------------
struct BakeOut { vec4 a; vec4 n; };
#pragma vertex bake_vs
uniform mat4 U_vp;
MeshOut bake_vs() {
    uint vid = uint(gl_VertexID);
    MeshVertex a = meshVertex(); MeshOut o; o.op = a.p; o.on = a.n; o.wp = o.op; o.n = o.on; o.uv = a.uv; o.col = unpack4x8(a.color); o.mat = a.mat; o.fade = 0.0; o.q = vec4(0, 0, 0, 1); o.pos = U_vp * vec4(o.op, 1); o.cur = o.prev = o.pos; return o;
}
void main() { sendMeshOut(bake_vs()); }
#pragma end
// BakeOut: the render targets
#ifdef FRAGMENT_SHADER
layout(location = 0) out vec4 BakeOut_a;
layout(location = 1) out vec4 BakeOut_n;
void writeBakeOut(BakeOut o) { BakeOut_a = o.a; BakeOut_n = o.n; }
#endif
#pragma fragment bake_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_F0;  // sLinRep
uniform sampler2DArray U_F1;  // sLinRep
BakeOut bake_fs(MeshOut in_) {
    uint l = in_.mat & 0xffu; vec3 alb; float ao = in_.col.a, leaf = 0.0;
    if ((in_.mat & 0x10000u) != 0u) { vec4 c = texture(U_F0, vec3(in_.uv, float(l))); if (c.a < 0.4) discard; alb = sq(c.rgb * 1.2) * in_.col.rgb; ao *= texture(U_F1, vec3(in_.uv, float(l))).w; leaf = 1.0; } else alb = sq(texture(U_C, vec3(in_.uv, float(l))).rgb) * in_.col.rgb;
    BakeOut o; o.a = vec4(sqrt(saturate(alb)), 1); o.n = vec4(octEnc(normalize(in_.n)) * 0.5 + 0.5, ao, leaf); return o;
}
void main() { writeBakeOut(bake_fs(receiveMeshOut())); }
#pragma end
struct ImpOut { vec4 pos; vec3 wp; vec2 uv0, uv1; vec4 cur, prev; vec4 q; vec3 tint; float blend; float fade; float tr; vec3 base; };
// dims[variant]: x radius, y height, z atlas row, w leaf kind
// ImpOut: from the vertex to the fragment shader
VARYING vec3 ImpOut_wp;
VARYING vec2 ImpOut_uv0;
VARYING vec2 ImpOut_uv1;
VARYING vec4 ImpOut_cur;
VARYING vec4 ImpOut_prev;
flat VARYING vec4 ImpOut_q;
flat VARYING vec3 ImpOut_tint;
flat VARYING vec3 ImpOut_base;
flat VARYING float ImpOut_blend;
flat VARYING float ImpOut_fade;
flat VARYING float ImpOut_tr;
#ifdef VERTEX_SHADER
void sendImpOut(ImpOut o) { place(o.pos); ImpOut_wp = o.wp; ImpOut_uv0 = o.uv0; ImpOut_uv1 = o.uv1; ImpOut_cur = o.cur; ImpOut_prev = o.prev; ImpOut_q = o.q; ImpOut_tint = o.tint; ImpOut_base = o.base; ImpOut_blend = o.blend; ImpOut_fade = o.fade; ImpOut_tr = o.tr; }
#else
ImpOut receiveImpOut() { ImpOut o; o.pos = gl_FragCoord; o.wp = ImpOut_wp; o.uv0 = ImpOut_uv0; o.uv1 = ImpOut_uv1; o.cur = ImpOut_cur; o.prev = ImpOut_prev; o.q = ImpOut_q; o.tint = ImpOut_tint; o.base = ImpOut_base; o.blend = ImpOut_blend; o.fade = ImpOut_fade; o.tr = ImpOut_tr; return o; }
#endif
#pragma vertex imp_vs
layout(location = 0) in vec4 a0;
layout(location = 1) in vec4 a1;
layout(location = 2) in vec4 a2;
uniform vec4 U_dim;
uniform float U_rows;
uniform sampler2D U_noise;
ImpOut imp_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    Instance I = Instance(a0, a1, a2); vec2 c = vec2((vid == 1u || vid == 2u || vid == 4u) ? 1 : -1, (vid == 2u || vid == 4u || vid == 5u) ? 1 : 0); if (vid == 3u) c = vec2(-1, 0); 
    const vec2 q6[6] = vec2[6]( vec2(-1, 0), vec2(1, 0), vec2(1, 1), vec2(-1, 0), vec2(1, 1), vec2(-1, 1) ); c = q6[vid];
    vec3 base = I.posScale.xyz; vec2 tc = normalize(u.camPos.xz - base.xz); vec3 right = vec3(tc.y, 0, -tc.x); vec2 sh = treeShape(base);
    float s = max(U_dim.x * 2.0, U_dim.y); vec3 p = base + (right * c.x * s * 0.5 * sh.y + vec3(0, c.y * s * sh.x, 0)) * I.posScale.w;
    p += vec3(u.wind.x, 0, u.wind.y) * 0.0;
    vec3 lv = qrot(vec4(-I.quat.xyz, I.quat.w), vec3(tc.x, 0, tc.y)); float a = atan(lv.z, lv.x) / (2.0 * PI) * 8.0; a = a < 0.0 ? a + 8.0 : a; float f0 = floor(a); 
    ImpOut o; vec2 uv = vec2(c.x * 0.5 + 0.5, 1.0 - c.y); uv = clamp(uv, 0.004, 0.996);
    o.uv0 = vec2((fmod(f0, 8.0) + uv.x) / 8.0, (U_dim.z + uv.y) / U_rows); o.uv1 = vec2((fmod(f0 + 1.0, 8.0) + uv.x) / 8.0, (U_dim.z + uv.y) / U_rows); o.blend = smoothstep(0.3, 0.7, a - f0);
    o.wp = p; o.q = I.quat; o.base = base; o.tint = I.tint.r > I.tint.g * 1.12 ? I.tint.rgb : leafTintMean(I.tint.rgb, base); o.fade = I.tint.w; o.tr = U_dim.w == 2.0 ? 0.14 : 0.42;
    o.pos = u.viewProj * vec4(p, 1); o.cur = u.viewProjNJ * vec4(p, 1); o.prev = u.prevViewProjNJ * vec4(p, 1); return o;
}
void main() { sendImpOut(imp_vs()); }
#pragma end
#pragma fragment imp_fs
uniform sampler2D U_A;  // sLin
uniform sampler2D U_B;  // sLin
uniform sampler2D U_noise;  // sLinRep
GBuf imp_fs(ImpOut in_) {
    lodFade(in_.fade, in_.pos.xy); float d = ign(in_.pos.xy + 17.0, u.params.x); vec2 uv = d < in_.blend ? in_.uv1 : in_.uv0;
    vec2 gx = dFdx(in_.uv0), gy = dFdy(in_.uv0);       // the per-pixel view switch breaks implicit derivatives
    vec4 a = textureGrad(U_A, uv, gx, gy), n = textureGrad(U_B, uv, gx, gy); if (a.a < 0.36) discard; a.rgb /= a.a; n /= a.a;
    vec3 tint = in_.tint.r > in_.tint.g * 1.12 ? turning(in_.tint, in_.base, in_.wp - in_.base) : in_.tint;
    vec3 alb = sq(a.rgb) * mix(vec3(1), tint, saturate(n.w)) * mix(0.35, 1.0, n.z); vec3 N = qrot(in_.q, octDec(n.xy * 2.0 - 1.0));
    float rough = .7, tr = in_.tr * saturate(n.w); weatherSurface(alb, rough, in_.wp, N, 0.45);
    GBuf o; o.albedo = vec4(sqrt(saturate(alb)), n.z); o.normal = octEnc(N); o.mat = vec4(rough, tr, 0, 0.2); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(imp_fs(receiveImpOut())); }
#pragma end

// ================================================================ drifting leaves (pure function of time, no simulation state)
struct PartOut { vec4 pos; vec2 uv; vec3 n; vec3 col; vec4 cur, prev; float lay; };
vec3 leafPos(vec4 h, vec4 h2, float t, inout float spin) {
    vec3 box = vec3(34, 12, 34); float k = 1.6 + 1.8 * h.w; vec3 p = h.xyz * box + vec3(u.leafOff.x * k, (-0.42 - 0.35 * h2.x) * t, u.leafOff.y * k); p += vec3(sin(t * (1.0 + h2.y) + h.x * 40.0), 0.4 * sin(t * 1.9 + h.y * 30.0), cos(t * (0.8 + h2.z) + h.z * 50.0)) * 0.75;
    vec3 c = u.camPos.xyz + u.camFwd.xyz * 11.0 * vec3(1, 0, 1); c.y = u.camPos.y + 2.0; p = c + (fract((p - c) / box + 0.5) - 0.5) * box; spin = t * (1.5 + 3.0 * h2.w) + h.x * 20.0; return p;
}
// PartOut: from the vertex to the fragment shader
VARYING vec2 PartOut_uv;
VARYING vec3 PartOut_n;
VARYING vec3 PartOut_col;
VARYING vec4 PartOut_cur;
VARYING vec4 PartOut_prev;
flat VARYING float PartOut_lay;
#ifdef VERTEX_SHADER
void sendPartOut(PartOut o) { place(o.pos); PartOut_uv = o.uv; PartOut_n = o.n; PartOut_col = o.col; PartOut_cur = o.cur; PartOut_prev = o.prev; PartOut_lay = o.lay; }
#else
PartOut receivePartOut() { PartOut o; o.pos = gl_FragCoord; o.uv = PartOut_uv; o.n = PartOut_n; o.col = PartOut_col; o.cur = PartOut_cur; o.prev = PartOut_prev; o.lay = PartOut_lay; return o; }
#endif
#pragma vertex leaf_part_vs
uniform sampler2D U_H;  // sLin
PartOut leaf_part_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    vec4 h = hashCell(ivec2(iid, 3), 5u), h2 = hashCell(ivec2(iid, 9), 6u); float sp, sp1; vec3 c0 = leafPos(h, h2, u.camPos.w, sp); leafPos(h, h2, u.prevCamPos.w, sp1);
    vec2 dl = (u.leafOff.xy - u.leafOff.zw) * (1.6 + 1.8 * h.w); vec3 c1 = c0 - vec3(dl.x, -0.42 * (u.camPos.w - u.prevCamPos.w), dl.y);
    const vec2 q6[6] = vec2[6]( vec2(0, -1), vec2(1, -1), vec2(1, 1), vec2(0, -1), vec2(1, 1), vec2(0, 1) ); vec2 q = q6[vid % 6u]; if (vid >= 6u) q.x = -q.x; // two halves, folded along the midrib
    vec3 ax = normalize(h2.xyz * 2.0 - 1.0 + 1e-3); vec4 qt = vec4(ax * sin(sp * .5), cos(sp * .5)); float s = (0.042 + 0.026 * h2.w) * smoothstep(20.0, 11.0, distance(c0, u.camPos.xyz)); if (c0.y < heightBilinear(U_H, c0.xz) + 0.02 || (u.counts.w > 0u && shelter(c0).x > 0.0)) s = 0.0; // none underground, none indoors  // far leaves would be single pixels hanging in the air: they shrink away
    vec3 o3 = qrot(qt, vec3(q.x, (.25 + .5 * h.x) * abs(q.x) - .2 * q.y * q.y, q.y)) * s; PartOut o; o.n = qrot(qt, normalize(vec3(-(.25 + .5 * h.x) * q.x, 1, 0))); o.uv = q; o.lay = floor(h2.z * 15.99);
    float k = fract(h.w * 7.7); o.col = (k < .4 ? mix(vec3(.36, .045, .02), vec3(.48, .11, .03), k / .4) : (k < .75 ? mix(vec3(.50, .19, .04), vec3(.56, .33, .07), (k - .4) / .35) : vec3(.24, .135, .06))) * (.7 + .6 * h2.x);
    o.pos = u.viewProj * vec4(c0 + o3, 1); o.cur = u.viewProjNJ * vec4(c0 + o3, 1); o.prev = u.prevViewProjNJ * vec4(c1 + o3, 1); return o;
}
void main() { sendPartOut(leaf_part_vs()); }
#pragma end
#pragma fragment leaf_part_fs
GBuf leaf_part_fs(PartOut in_) {
    float v; if (leafShape(0u, in_.uv * vec2(.75, .62) + vec2(0, .5), 1.0, v) <= 0.0) discard;
    GBuf o; o.albedo = vec4(sqrt(in_.col), 1); o.normal = octEnc(normalize(in_.n)); o.mat = vec4(.55, .9, 0, .3); o.motion = motionVec(in_.cur, in_.prev); return o;
}
void main() { writeGBuf(leaf_part_fs(receivePartOut())); }
#pragma end

// ================================================================ shadow casters
struct ShOut { vec4 pos; vec2 uv; uint mat; };
// ShOut: from the vertex to the fragment shader. Casters behind the light still cast: WebGL has no depth clamp
VARYING vec2 ShOut_uv;
flat VARYING uint ShOut_mat;
#ifdef VERTEX_SHADER
void sendShOut(ShOut o) { o.pos.z = clamp(o.pos.z, 0.0, 1.0); place(o.pos); ShOut_uv = o.uv; ShOut_mat = o.mat; }
#else
ShOut receiveShOut() { ShOut o; o.pos = gl_FragCoord; o.uv = ShOut_uv; o.mat = ShOut_mat; return o; }
#endif
#pragma vertex sh_mesh_vs
uniform mat4 U_vp;
ShOut sh_mesh_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    MeshVertex a = meshVertex(); Instance I = instance(); ShOut o; vec3 wp = qrot(I.quat, a.p * I.posScale.w) + I.posScale.xyz;
    if ((a.mat & 0x4000u) != 0u) wp += flutter(wp, a.uv.y * I.posScale.w, u.camPos.w, u.player.xyz);   // as in mesh_vs: cloth that waves out of its own shadow flashes
    o.pos = U_vp * vec4(wp, 1); o.uv = a.uv; o.mat = a.mat; return o; }
void main() { sendShOut(sh_mesh_vs()); }
#pragma end
#pragma vertex sh_tree_vs
uniform mat4 U_vp;
uniform sampler2D U_noise;  // sLinRep
uniform sampler2D U_H;  // sLin
ShOut sh_tree_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    MeshVertex a = meshVertex(); Instance I = instance(); ShOut o; vec2 sh = treeShape(I.posScale.xyz); vec3 lp = a.p * I.posScale.w * vec3(sh.y, sh.x, sh.y), p = qrot(I.quat, lp) + I.posScale.xyz; if ((a.mat & 0x10000u) == 0u) p.y += treeFoot(U_H, p.xz, I.posScale.xyz, lp.y); p += treeSway(p, I.posScale.xyz, lp.y, float(((a.mat & 0x10000u) != 0u) ? 1 : 0), u.camPos.w, U_noise); o.pos = U_vp * vec4(p, 1); o.uv = a.uv; o.mat = a.mat; return o; }
void main() { sendShOut(sh_tree_vs()); }
#pragma end
#pragma vertex sh_skin_vs
uniform mat4 U_vp;
uniform vec4 U_hair;  // w: hair style (a shaved head loses its topknot)
ShOut sh_skin_vs() {
    uint vid = uint(gl_VertexID);
    MeshVertex a = meshVertex(); vec4 w = unpack4x8(skinWeights); w /= max(w.x + w.y + w.z + w.w, 1e-4); uvec4 b = (uvec4(skinBones) >> uvec4(0, 8, 16, 24)) & 255u; mat4 m = sk.bones[b.x] * w.x + sk.bones[b.y] * w.y + sk.bones[b.z] * w.z + sk.bones[b.w] * w.w;
    vec3 n = a.n, p = (a.mat >> 16) == 7u ? shaveKnot(a.p, U_hair.w, n) : a.p; ShOut o; o.pos = U_vp * (m * vec4(p, 1)); o.uv = vec2(0); o.mat = 0u; return o; }
void main() { sendShOut(sh_skin_vs()); }
#pragma end
#pragma vertex sh_cape_vs
uniform mat4 U_vp;
ShOut sh_cape_vs() {
    uint vid = uint(gl_VertexID); ShOut o; o.pos = U_vp * vec4(meshVertex().p, 1); o.uv = vec2(0); o.mat = 0u; return o; }
void main() { sendShOut(sh_cape_vs()); }
#pragma end
#pragma fragment sh_leaf_fs
uniform sampler2DArray U_F0;  // sLinRep
void sh_leaf_fs(ShOut in_) { if (texture(U_F0, vec3(in_.uv, float(in_.mat & 0xffu))).a < 0.4) discard; }
void main() { sh_leaf_fs(receiveShOut()); }
#pragma end
