// ================================================================ meshes
struct MeshOut { vec4 pos; vec3 wp, op, n, on; vec2 uv; vec4 col; vec4 cur, prev; uint mat; float fade; vec4 q; };
vec3 nv(vec4 q, float x, float y, float z) { return qrot(q, vec3(x, y, z)); }
// MeshOut: from the vertex to the fragment shader
VARYING vec3 MeshOut_wp;
VARYING vec3 MeshOut_op;
VARYING vec3 MeshOut_n;
VARYING vec3 MeshOut_on;
VARYING vec2 MeshOut_uv;
VARYING vec4 MeshOut_col;
VARYING vec4 MeshOut_cur;
VARYING vec4 MeshOut_prev;
flat VARYING uint MeshOut_mat;
flat VARYING float MeshOut_fade;
flat VARYING vec4 MeshOut_q;
#ifdef VERTEX_SHADER
void sendMeshOut(MeshOut o) { place(o.pos); MeshOut_wp = o.wp; MeshOut_op = o.op; MeshOut_n = o.n; MeshOut_on = o.on; MeshOut_uv = o.uv; MeshOut_col = o.col; MeshOut_cur = o.cur; MeshOut_prev = o.prev; MeshOut_mat = o.mat; MeshOut_fade = o.fade; MeshOut_q = o.q; }
#else
MeshOut receiveMeshOut() { MeshOut o; o.pos = gl_FragCoord; o.wp = MeshOut_wp; o.op = MeshOut_op; o.n = MeshOut_n; o.on = MeshOut_on; o.uv = MeshOut_uv; o.col = MeshOut_col; o.cur = MeshOut_cur; o.prev = MeshOut_prev; o.mat = MeshOut_mat; o.fade = MeshOut_fade; o.q = MeshOut_q; return o; }
#endif
#pragma vertex mesh_vs
// Paper and cloth hung up (FLUTTER): pushed downwind and flapping across it, more the further below its fixing (y, m), a little even in calm air
vec3 flutter(vec3 wp, float y, float t) {
    float w = u.wind.z, ph = dot(wp.xz, vec2(1.7, 2.3)), bend = y * (0.35 + 0.65 * min(y, 1.0));
    vec2 d = u.wind.xy, push = d * w * (0.05 + 0.04 * w) * (0.7 + 0.3 * sin(t * 2.3 + ph)) * (0.8 + 0.2 * sin(t * 5.1 + ph * 1.3)),
        flap = vec2(-d.y, d.x) * sin(t * (5.0 + 2.0 * w) + ph + y * 6.0) * (0.012 + 0.03 * w);
    vec2 h = (push + flap + vec2(sin(t * 1.3 + ph), cos(t * 1.1 + ph)) * 0.008) * bend;
    return vec3(h.x, 0.25 * dot(h, h) / max(y, 0.05), h.y);
}
MeshOut mesh_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    MeshVertex a = meshVertex(); Instance I = instance(); MeshOut o;
    o.op = a.p * I.posScale.w; o.on = a.n; o.wp = qrot(I.quat, o.op) + I.posScale.xyz; o.n = qrot(I.quat, o.on);
    vec3 pw = o.wp;
    if ((a.mat & 0x4000u) != 0u) { float y = a.uv.y * I.posScale.w; pw = o.wp + flutter(o.wp, y, u.prevCamPos.w); o.wp += flutter(o.wp, y, u.camPos.w); }
    o.uv = a.uv; o.col = unpack4x8(a.color) * vec4(I.tint.rgb, 1); o.mat = a.mat; o.fade = I.tint.w; o.q = I.quat;
    o.pos = u.viewProj * vec4(o.wp, 1); o.cur = u.viewProjNJ * vec4(o.wp, 1); o.prev = u.prevViewProjNJ * vec4(pw, 1); return o;
}
void main() { sendMeshOut(mesh_vs()); }
#pragma end
void lodFade(float fade, vec2 px) { if (fade != 0.0) { float d = ign(px, u.params.x); if (fade > 0.0 ? d > fade : d < -fade) discard; } }
vec3 perturb(vec3 N, vec3 p, vec2 uv, vec3 nts) {
    vec3 dp1 = dFdx(p), dp2 = dFdy(p); vec2 d1 = dFdx(uv), d2 = dFdy(uv);
    vec3 a = cross(dp2, N), b = cross(N, dp1); vec3 T = a * d1.x + b * d2.x, B = a * d1.y + b * d2.y;
    float m = max(dot(T, T), dot(B, B)); if (m < 1e-14) return N; float inv = inversesqrt(m); return normalize(T * inv * nts.x + B * inv * nts.y + N * nts.z);
}
GBuf shadeMesh(MeshOut in_, sampler2DArray C, sampler2DArray Nn, sampler2D noise) {
    uint l = in_.mat & 0xffu; vec3 N = normalize(in_.n); Surf s; float metal = 0.0, transl = 0.0;
    if ((in_.mat & MATF_TRIPLANAR) != 0u) {
        vec3 on = normalize(in_.on); vec3 w = pow(abs(on), vec3(6)); w /= w.x + w.y + w.z; float sc = l == MAT_ROCK ? 1.0 / 3.2 : (l == MAT_CLOTH ? 4.0 : 1.0 / 2.0); vec3 rn = vec3(0); s.alb = vec3(0); s.h = 0.0; s.ao = 0.0; s.rough = 0.0;
        for (int k = 0; k < 3; k++) { if (w[k] < 0.02) continue; vec2 q = k == 0 ? in_.op.zy : k == 1 ? in_.op.xz : in_.op.xy; Surf t = sampleMat(C, Nn, l, q * sc);
            s.alb += t.alb * w[k]; s.h += t.h * w[k]; s.ao += t.ao * w[k]; s.rough += t.rough * w[k]; rn += w[k] * (k == 0 ? vec3(0, t.nts.y, t.nts.x) : k == 1 ? vec3(t.nts.x, 0, t.nts.y) : vec3(t.nts.x, t.nts.y, 0)); }
        N = normalize(N + qrot(in_.q, rn) * 0.9);
    } else { s = sampleMat(C, Nn, l, in_.uv); N = perturb(N, in_.wp, in_.uv, s.nts); }
    s.alb *= in_.col.rgb;
    if ((in_.mat & MATF_MOSSY) != 0u) {
        float n = texture(noise, in_.wp.xz / 5.0 + in_.wp.y * .13).x; float up = normalize(in_.n).y * 0.75 + N.y * 0.25;
        float k = smoothstep(0.50, 0.80, up + (n - 0.5) * 1.1 - s.h * .22); Surf m = sampleMat(C, Nn, MAT_MOSS, in_.wp.xz / 1.4);
        s.alb = mix(s.alb, m.alb * 1.1, k); s.rough = mix(s.rough, 0.96, k); N = normalize(mix(N, normalize(in_.n + vec3(m.nts.x, 0, m.nts.y) * .7), k));
        s.alb *= mix(0.5, 1.0, smoothstep(WATER_LEVEL - 0.05, WATER_LEVEL + 0.3, in_.wp.y)); s.rough *= mix(0.35, 1.0, smoothstep(WATER_LEVEL, WATER_LEVEL + 0.35, in_.wp.y));
    }
    if ((in_.mat & MATF_METAL) != 0u) { metal = 0.48; s.rough = 0.34 + 0.2 * s.h; s.alb = in_.col.rgb; }
    if ((in_.mat & MATF_SKIN) != 0u) { s.alb = in_.col.rgb; s.rough = .46; transl = .16; N = normalize(in_.n); s.ao = 1.0; }
    else if (l == MAT_CLOTH) transl = 0.10;
    // window lattice: the real bars dither out once a pixel is wider than half a bar; the glowing panel draws them with filtered coverage,
    // which settles to their average from afar instead of flickering between bar and glow
    if ((in_.mat & MATF_LATTICE) != 0u) {
        if ((in_.mat & MATF_EMISSIVE) == 0u) lodFade(max(1.0 - smoothstep(0.03, 0.06, length(fwidth(in_.wp))), 0.001), in_.pos.xy);
        else { float w = max(fwidth(in_.uv.x), 1e-4), hb = in_.uv.y, d = abs(fract(in_.uv.x + .5) - .5), c = saturate((hb - d) / w + .5); c = mix(c, 2.0 * hb, smoothstep(0.3, 0.9, w)); in_.col.rgb *= 1.0 - 0.95 * c; }
    }
    if ((in_.mat & MATF_EMISSIVE) != 0u) { metal = 1.0; s.alb = in_.col.rgb; } else weatherSurface(s.alb, s.rough, in_.wp, normalize(in_.n), l == MAT_TILE || ((in_.mat & MATF_METAL) != 0u) ? 0.4 : 0.9);
    GBuf o; o.albedo = vec4(sqrt(saturate(s.alb)), s.ao * in_.col.a); o.normal = octEnc(N); o.mat = vec4(saturate(s.rough), transl, metal, (in_.mat & MATF_SKIN) != 0u ? SKIN_SPEC : 0.5); o.motion = motionVec(in_.cur, in_.prev); return o;
}
#pragma fragment mesh_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
GBuf mesh_fs(MeshOut in_) { return shadeMesh(in_, U_C, U_Nn, U_noise); }
void main() { writeGBuf(mesh_fs(receiveMeshOut())); }
#pragma end
#pragma fragment mesh_fade_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
GBuf mesh_fade_fs(MeshOut in_) { lodFade(in_.fade, in_.pos.xy); return shadeMesh(in_, U_C, U_Nn, U_noise); }
void main() { writeGBuf(mesh_fade_fs(receiveMeshOut())); }
#pragma end
float vn3(vec3 p) { vec3 i = floor(p), f = p - i, w = f * f * (3.0 - 2.0 * f); float r = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2), m = mix(1.0 - w, w, o); r += m.x * m.y * m.z * hash33(i + o + 37.0).x; } return r * 2.0 - 1.0; }
float wrinkle(vec3 p, vec3 stretch, float warp) { p += warp * vec3(vn3(p * 6.0), vn3(p * 6.0 + 9.0), vn3(p * 6.0 + 21.0)); float a = 1.0 - abs(vn3(p * stretch)), b = 1.0 - abs(vn3(p * stretch * 2.1 + 5.0)); return a * a * .65 + b * b * .35; }
vec3 bump(vec3 N, vec3 wp, float h) { vec3 dx = dFdx(wp), dy = dFdy(wp), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1); vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); return normalize(abs(det) * N - g + 1e-12); }
// two-sided cloth
#pragma fragment cloth_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
GBuf cloth_fs(MeshOut in_) {
    bool front = gl_FrontFacing;
    vec3 V = u.camPos.xyz - in_.wp; float U = in_.uv.x / 4.2, W = in_.uv.y / 4.0, aa = max(fwidth(in_.uv.y) + fwidth(in_.uv.x), 1e-4);
    // fine folds that the simulation grid cannot hold: they start at the collar and open towards the hem
    float fold = sin(U * 74.0 + 2.2 * vn3(vec3(U * 9.0, W * 1.6, 1))) * .6 + sin(U * 41.0 + 1.3 + 3.0 * vn3(vec3(U * 5.0, W * 2.2, 4))) * .4; float amp = .0105 * smoothstep(.03, .20, W) * (1.0 - .45 * smoothstep(.3, 1.0, W)); in_.n = bump(normalize(in_.n), in_.wp, fold * amp + .0035 * vn3(vec3(U * 26.0, W * 17.0, 2)));
    if (dot(V, in_.n) < 0.0) { in_.n = -in_.n; in_.col.rgb *= 0.7; }
    // family crest: ring with three leaves, worn print
    vec2 q = (in_.uv - vec2(2.1, 1.95)) * vec2(1.34, 0.92); float r = length(q), an = atan(q.x, -q.y);
    float crest = smoothstep(aa, -aa, abs(r - .50) - .030); for (int k = 0; k < 3; k++) { float a = an + float(k) * 2.0944; a = a - 6.28318 * round(a / 6.28318); float w = 0.50 * sin(saturate(r / .43) * PI) * (1.0 + .18 * cos(a * 16.0)); crest = max(crest, smoothstep(.03, -.02, abs(a) * max(r, .02) * 2.1 - w * .42) * smoothstep(.43, .41, r) * smoothstep(.010, .022, abs(a) * r)); }
    float fray = texture(U_noise, in_.uv * .9).z; in_.col.rgb = mix(in_.col.rgb, vec3(.58, .47, .30), crest * smoothstep(.22, .42, fray) * .85);
    float hem = smoothstep(3.62, 3.62 + aa, in_.uv.y) * smoothstep(3.80, 3.80 - aa, in_.uv.y); float zig = smoothstep(-aa * 3.0, aa * 3.0, (in_.uv.y - 3.62) / .18 - abs(fract(in_.uv.x * 5.5) - .5) * 2.0); in_.col.rgb = mix(in_.col.rgb, mix(vec3(.40, .29, .12), vec3(.035, .03, .035), zig), hem);
    float ed = min(U, 1.0 - U); in_.col.rgb = mix(in_.col.rgb, vec3(.40, .28, .10), smoothstep(.014 + aa * .3, .014, ed)); in_.col.rgb = mix(in_.col.rgb, vec3(.14, .11, .085), .5 * smoothstep(.86, 1.0, W + .10 * vn3(vec3(U * 14.0, W * 6.0, 8))));
    in_.col.rgb *= .72 + .5 * texture(U_noise, in_.uv * vec2(.35, .22)).x; in_.col.rgb *= 1.0 + .22 * fold * smoothstep(.05, .3, W); GBuf o = shadeMesh(in_, U_C, U_Nn, U_noise); o.mat.g = 0.26; return o;
}
void main() { writeGBuf(cloth_fs(receiveMeshOut())); }
#pragma end

// ---------------------------------------------------------------- the wanderer: garments are painted per pixel in rest-pose space, so no edge depends on the mesh
float band(float x, float c, float w, float aa) { return smoothstep(w + aa, w - aa, abs(x - c)); }
#pragma fragment hero_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
// the outfit (people.ts): jacket, its pattern, trousers, sash and its pattern, scarf
uniform vec4 U_jacket;
uniform vec4 U_pattern;
uniform vec4 U_hakama;
uniform vec4 U_sash;
uniform vec4 U_sash2;
uniform vec4 U_scarf;
// the face (people.ts: Face): complexion and age, hair colour and style, beard, brows, eye size, how feminine
uniform vec4 U_skin;    // rgb complexion, w age 0..1
uniform vec4 U_hair;    // rgb hair, w style: 0 short with a topknot, 1 shaved, 2 long and tied back
uniform vec4 U_face;    // x beard (0 none, 1 stubble, 2 moustache and tuft, 3 full), y brow thickness 0..1, z eye size, w feminine 0..1
// The head, painted per pixel in the rest pose (p), so every detail stays sharp and sticks to the face: complexion, eye sockets, eyes,
// lids and brows, nose, lips, the lines of age, facial hair and hair
void paintHead(vec3 p, float aa, inout vec3 c, inout float h, inout bool skin, inout float rough) {
    vec3 SKIN = U_skin.rgb, HAIR = U_hair.rgb; float age = U_skin.w, style = U_hair.w, beard = U_face.x, fem = U_face.w;
    float ax = abs(p.x), y = p.y, z = p.z, front = smoothstep(.03, .07, z); vec3 q = p - vec3(0, 1.640, 0);
    skin = true; rough = mix(.62, .5, max(exp(-(sq(p.x) * 3000.0 + sq(y - 1.62) * 900.0)), smoothstep(1.66, 1.69, y)) * front);
    // complexion: warmer cheeks, nose tip and ears, a cooler jaw, fine mottling
    c = SKIN * (.97 + .05 * vn3(p * 140.0));
    float cheek = exp(-(sq(ax - .044) + sq(q.y + .03)) * 1500.0) * front, tip = exp(-(sq(p.x) + sq(y - 1.61)) * 4500.0) * step(.085, z);
    c = mix(c, SKIN * vec3(1.12, .86, .82), .18 * cheek + .08 * tip + .15 * smoothstep(.07, .08, ax));
    c = mix(c, SKIN * vec3(.86, .84, .88), .25 * smoothstep(1.575, 1.545, y) * front);
    // eye sockets in soft shadow under the brow
    c *= 1.0 - .16 * exp(-(sq(ax - .033) * 2600.0 + sq(q.y - .002) * 4200.0)) * front;
    // the face is round, not a mask: it darkens towards the temples and the sides of the jaw, and under the chin
    c *= 1.0 - .1 * smoothstep(.045, .078, ax) * front - .18 * smoothstep(1.565, 1.535, y) * smoothstep(.07, .02, z);
    // age: forehead lines, crow's feet, the lines from nose to mouth, bags under the eyes; a sallower skin
    if (age > .05) {
        float lines = smoothstep(1.668, 1.676, y) * smoothstep(1.70, 1.69, y) * front * step(ax, .05) * smoothstep(.75, 1.0, sin(y * 900.0 + sin(p.x * 60.0) * 1.5));
        vec2 cf = vec2(ax - .052, q.y); float crow = smoothstep(.016, .008, length(cf)) * smoothstep(.6, 1.0, sin(atan(cf.y, cf.x) * 14.0)) * step(.049, ax);
        float t = clamp((1.603 - y) / .037, 0.0, 1.0), nl = band(ax - mix(.017, .029, t) - .004 * sin(t * 3.14), 0.0, .0012 + .0008 * age, aa) * step(1.562, y) * step(y, 1.606) * front;
        float bag = band(q.y + .0105 + .002 * sq((ax - .033) / .015), 0.0, .0015, aa) * step(abs(ax - .033), .014) * front;
        float wr = (lines * .5 + crow * .5) * smoothstep(.25, .9, age) + nl * .6 * smoothstep(.2, .8, age) + bag * smoothstep(.3, .9, age) * .5;
        c *= 1.0 - .16 * wr; h -= .0005 * wr; c = mix(c, c * vec3(1.0, .96, .92), .3 * age);
    }
    // shade in the hollows: beside the nose, under it, under the lower lip, at the inner corners of the eyes
    float hol = exp(-(sq(ax - .016) * 9000.0 + sq(y - 1.612) * 3000.0)) * .5 + exp(-(sq(p.x) * 6000.0 + sq(y - 1.596) * 30000.0)) * .15
              + exp(-(sq(p.x) * 2500.0 + sq(y - 1.5615) * 60000.0)) * .45 + exp(-(sq(ax - .015) * 40000.0 + sq(y - 1.641) * 30000.0)) * .4;
    c *= 1.0 - .2 * hol * front;
    // nostrils, and the creases round the wings of the nose
    float nostril = smoothstep(.0028, .0014, length(vec2(ax - .0082, y - 1.6005) * vec2(1.0, 1.8))) * step(.088, z);
    c = mix(c, SKIN * .3, nostril * .7);
    c *= 1.0 - .2 * band(length(vec2(ax - .013, y - 1.605)), .006, .0009, aa) * step(.08, z) * step(y, 1.607);
    // lips: the upper darker, the lower fuller, a dark line between with its corners a little down; some colour on the women's
    float mw = .020 * (1.0 + .06 * fem), ml = 1.5712 + .0015 * sq(ax / mw), across = sqrt(max(1.0 - sq(min(ax / mw, 1.0)), 0.0));
    float upper = smoothstep(aa, -aa, abs(y - ml - .0028) - .0028 * across) * front;
    float lower = smoothstep(aa, -aa, abs(y - ml + .0036) - (.0034 + .0008 * fem) * across) * front;
    vec3 lip = mix(SKIN * vec3(.95, .62, .6), vec3(.36, .11, .10), .4 * fem);
    c = mix(c, lip * .74, upper * .9); c = mix(c, lip * (1.0 + .05 * smoothstep(.003, -.001, abs(y - ml + .0030) - .001)), lower * .85);
    c = mix(c, lip * .28, band(y, ml, .0006, aa) * smoothstep(mw + .002, mw - .002, ax) * front); c *= 1.0 - .25 * exp(-(sq(ax - mw - .001) + sq(y - ml)) * 2.0e5) * front;
    c *= 1.0 - .08 * band(ax, .0045, .0012, aa) * step(ml + .007, y) * step(y, 1.598) * front;                  // the philtrum's ridges
    if (z > .045) {
        // eyes: almond shaped, outer corners a little up. Sclera shaded under the lid; a brown iris with streaks and a dark rim; pupil; catchlight
        vec2 e = vec2(ax - .0325, q.y) / U_face.z; e.y -= (.10 + .08 * fem) * e.x;
        float w = .0165, lid = .0082 * (1.0 - sq(e.x / w)), lo = .0056 * (1.0 - sq(e.x / w));
        float open = smoothstep(aa, -aa, e.y - lid * .86) * smoothstep(aa, -aa, -e.y - lo * .84) * step(abs(e.x), w);
        vec3 sclera = vec3(.78, .74, .70) * (1.0 - .22 * smoothstep(-.003, .005, e.y) - .2 * smoothstep(.008, .016, abs(e.x)));
        vec2 ic = e - vec2(-.0008, .0006); float r = length(ic);
        vec3 iris = vec3(.13, .075, .04) * (1.0 + .5 * smoothstep(.0055, .0025, r) * (.6 + .4 * vn3(vec3(atan(ic.y, ic.x) * 8.0, r * 600.0, 0.0))));
        iris = mix(iris, vec3(.015, .01, .008), smoothstep(.0048, .0060, r)); iris = mix(iris, vec3(.008), smoothstep(.0027, .0021, r));
        vec3 eye = mix(sclera, iris, smoothstep(.0066 + aa, .0066 - aa, r)) * (1.0 - .25 * smoothstep(lid * .2, lid * .86, e.y));
        eye = mix(eye, vec3(.95), smoothstep(.0012, .0006, length(e - vec2(.0016, .0028))));
        c = mix(c, eye, open); if (open > .5) { skin = false; rough = .08; }
        // the upper lid's line and lashes, heavier towards the outer end; a fold above it; a faint lower line
        c = mix(c, HAIR * .6, band(e.y, lid * .86, .0007 + .0005 * smoothstep(-.005, .015, e.x) + .0004 * fem, aa) * step(abs(e.x), w + .001));
        c *= 1.0 - .22 * band(e.y, lid * .86 + .0042, .0009, aa) * step(abs(e.x), w * .9);
        c *= 1.0 - .18 * band(-e.y, lo * .84, .0008, aa) * step(abs(e.x), w * .85);
        // brows: thick at the inner end and tapering out, drawn as short hairs; greying with age
        vec2 b = vec2(ax - .034, q.y - .0185 - .0045 * (1.0 - sq((ax - .038) / .02)) + .002 * fem);
        float bw = (.0024 + .0024 * U_face.y) * (1.0 - .6 * smoothstep(-.012, .020, b.x)) * (1.0 - .3 * fem), soft = aa + .0006;
        float hairs = .75 + .25 * vn3(vec3(p.x * 260.0 + q.y * 500.0, q.y * 2200.0 - p.x * 300.0, 1.0));
        float brow = smoothstep(soft, -soft, abs(b.y) - bw) * smoothstep(.021, .015, abs(b.x + .001)) * hairs;
        c = mix(c, mix(HAIR * 1.1, vec3(.38, .36, .34), .5 * smoothstep(.5, .95, age)), min(brow * 1.15, 1.0)); h += brow * .0003;
    }
    // facial hair: stubble along the jaw; or a moustache and a tuft on the chin; or a full beard
    if (fem < .5 && beard > .5) {
        float jaw = smoothstep(1.590, 1.574, y - .016 * smoothstep(.02, .06, ax) + .008 * smoothstep(.03, .0, ax)) * smoothstep(-.015, .02, z) * smoothstep(1.50, 1.52, y) * (1.0 - upper - lower);
        vec3 stubble = mix(c * vec3(.70, .72, .78), HAIR * 2.0, .25);
        if (beard < 1.5) c = mix(c, stubble, jaw * (.45 + .3 * vn3(p * 700.0)));
        else {
            float strands = vn3(vec3(p.x * 700.0, p.y * 60.0, p.z * 700.0)), fray = .0005 * (strands - .5);
            float mt = clamp(ax / .027, 0.0, 1.0), must = smoothstep(.0012, -.0012, abs(y - ml - .0078 + .004 * sq(mt)) - .0034 * (1.0 - mt * mt) - fray) * front;
            float chin = smoothstep(.0012, -.0012, ax - .009 * smoothstep(1.548, 1.562, y) - fray) * smoothstep(1.5625, 1.558, y) * smoothstep(1.535, 1.545, y) * front;
            float bd = (beard < 2.5 ? max(must, chin) : max(must, jaw * smoothstep(.0, .01, ml - .005 - y + .02 * smoothstep(.02, .0, ax)))) * (.75 + .25 * strands);
            c = mix(mix(c, stubble, jaw * .4), HAIR * (1.0 + .8 * strands), bd); h += bd * .0009 * strands; if (bd > .5) { skin = false; rough = .5; }
        }
    }
    // hair: short with a topknot, the hairline over the brow and round the ears; long, tied back, parted; or shaved, only a shadow of it
    // the hairline round the head, by the angle from the front: a soft arc over the forehead, a little higher at the temples, down to
    // sideburns in front of the ears, and low at the nape
    float th = atan(ax, z + .014), edge = .0055 + .002 * vn3(p * 400.0) + .006 * smoothstep(.8, 1.3, th) * smoothstep(1.7, 1.4, th);
    float hy = th < 1.5 ? mix(1.709 + .006 * smoothstep(.25, .75, th), 1.632, smoothstep(.9, 1.5, th)) : mix(1.632, 1.565, smoothstep(1.55, 2.0, th));
    if (style > 1.5) hy = th < 1.5 ? mix(1.712 - .010 * smoothstep(.15, .7, th), 1.655, smoothstep(.8, 1.45, th)) : mix(1.655, 1.575, smoothstep(1.6, 2.1, th));
    float hl = smoothstep(-edge, edge, y - hy - .0015 * (vn3(p * 250.0) - .5));
    hl *= 1.0 - smoothstep(.074, .078, ax) * step(abs(z + .008), .022) * step(y, style > 1.5 ? 1.648 : 1.665);         // not over the ears
    if (style > .5 && style < 1.5) c = mix(c, c * vec3(.80, .82, .88), hl * .55);
    else if (hl > .02) {
        // the hair thins out over the last few millimetres of the hairline rather than ending like a cap; matte, with a soft sheen
        float str = vn3(style > 1.5 ? vec3(p.x * 40.0, p.y * 260.0 + ax * 200.0, p.z * 260.0) : vec3(p.x * 260.0, p.y * 30.0, p.z * 60.0));
        float fine = vn3(p * vec3(900.0, 300.0, 900.0)), cover = smoothstep(.1, .9, hl) * mix(.75, 1.0, smoothstep(.0, .6, fine + hl - .5));
        c = mix(c, HAIR * (1.0 + .5 * str + .25 * fine), cover); h = .0012 * str * cover;
        if (cover > .5) { skin = false; rough = .6; }
        if (style > 1.5) c *= 1.0 - .5 * band(p.x, 0.0, .0016, aa) * step(-.04, z) * step(1.70, y);
    }
}
uniform float U_seen;  // how much of a villager is drawn: less when the camera is nearly inside it, dithered away
GBuf hero_fs(MeshOut in_) {
    if (U_seen < 1.0) lodFade(max(U_seen, 1e-3), in_.pos.xy);
    uint part = in_.mat >> 16; if (part == 0u) return shadeMesh(in_, U_C, U_Nn, U_noise);
    vec3 p = in_.op, N = normalize(in_.n); float aa = max(length(fwidth(p)) * 0.7, 0.0004), h = 0.0; vec3 c = in_.col.rgb; float s = float(p.x > 0.0 ? 1 : -1); float ax = abs(p.x); bool skin = false; float rough = 0.0;
    vec3 INDIGO = U_jacket.rgb, PAT = U_pattern.rgb; vec3 SK = U_skin.rgb; const vec3 CREAM = vec3(.60, .54, .42), GOLD = vec3(.52, .36, .12);
    if (part == 1u) {                                            // jacket: crossed lapels, small woven crosses, folds pulled towards the sash
        c = INDIGO; vec2 q = p.xy * 34.0; q.x += step(1.0, fmod(floor(q.y), 2.0)) * .5; vec2 f = abs(fract(q) - .5); c = mix(c, PAT, (max(band(f.x, 0.0, .05, aa * 34.0) * step(f.y, .17), band(f.y, 0.0, .05, aa * 34.0) * step(f.x, .17))) * .55);
        h = 0.0060 * wrinkle(p + vec3(0, 0, 0), vec3(13, 4.5, 13), 0.03) + 0.004 * wrinkle(p + 3.0, vec3(7, 17, 7), .03) * smoothstep(1.22, 1.10, p.y);
        float fr = smoothstep(0.02, 0.05, p.z); float v = (p.y - 1.285) * 0.46;             // the V opening
        float e = p.y > 1.285 ? abs(ax - v) : abs(p.x + (p.y - 1.285) * 0.46); float inV = p.y > 1.285 ? smoothstep(aa, -aa, ax - v) : 0.0;
        c = mix(c, SK, inV * fr); float under = inV * fr * band(v - ax, .020, .0055, aa); c = mix(c, vec3(.74, .72, .66), under); skin = inV * fr > .5 && under < .5; h *= 1.0 - inV * fr;
        float lap = band(e, 0.0, .0185, aa) * fr; c = mix(c, CREAM, lap); c = mix(c, CREAM * .45, band(e, .0150, .0012, aa) * fr); h += lap * .004;
    } else if (part == 2u) {                                     // sleeves: in.uv.x distance along the forearm from the cuff
        c = INDIGO; vec2 q = (abs(in_.on.x) > abs(in_.on.z) ? p.zy : p.xy) * 34.0; q.x += step(1.0, fmod(floor(q.y), 2.0)) * .5; vec2 f = abs(fract(q) - .5); c = mix(c, PAT, (max(band(f.x, 0.0, .05, aa * 34.0) * step(f.y, .17), band(f.y, 0.0, .05, aa * 34.0) * step(f.x, .17))) * .55);
        float t = in_.uv.x; h = 0.0085 * wrinkle(p, vec3(9, 15, 9), .035) * (.35 + .65 * exp(-sq((t - .22) * 8.0))) + .004 * wrinkle(p + 7.0, vec3(12, 5, 12), .02);
        c = mix(c, CREAM, band(t, .016, .012, aa)); c = mix(c, GOLD, band(t, .040, .0022, aa));
    } else if (part == 3u) {                                     // sash: three wraps, woven diamonds and a twisted cord
        float y = p.y - 1.045; float an = atan(p.x, p.z); vec2 q = vec2(an * 5.5, y * 34.0); vec2 f = abs(fract(q) - .5); c = mix(U_sash.rgb, U_sash2.rgb, smoothstep(.03, -.03, f.x + f.y - .30) * .8); c = mix(c, U_sash.rgb, smoothstep(.02, -.02, f.x + f.y - .15));
        h = .0035 * (abs(fract(y * 30.0 + sin(an * 2.0) * .25) - .5)) + .002 * wrinkle(p, vec3(8, 30, 8), .02); float cord = band(y, 0.0 + .004 * sin(an * 3.0), .0075, aa); c = mix(c, GOLD * (.6 + .6 * abs(sin(an * 60.0 + y * 400.0))), cord); h += cord * .005;
    } else if (part == 4u) {                                     // hakama: pinstripes, knife pleats and a dusty hem
        float st = abs(fract((atan(p.z, ax - .12)) * 9.0) - .5); c = U_hakama.rgb * (1.0 + .35 * smoothstep(.10, .02, st)); h = .0075 * wrinkle(p, vec3(15, 2.6, 15), .025) + .005 * wrinkle(p + 4.0, vec3(6, 13, 6), .04) * (exp(-sq((p.y - .52) * 7.0)) + smoothstep(.30, .18, p.y));
        float dust = smoothstep(.42, .14, p.y + .10 * vn3(p * 13.0)); c = mix(c, vec3(.135, .105, .072), dust * .55);
    } else if (part == 5u) {                                     // hands in fingerless gloves. uv.x: distance from the wrist towards the finger tips
        float t = in_.uv.x; float g = smoothstep(aa, -aa, t - .062 - .004 * sin(p.z * 150.0)); c = mix(SK * (1.0 - .10 * smoothstep(.5, .9, vn3(p * 90.0))), vec3(.030, .028, .032), g); skin = g < .5; h = skin ? .0007 * vn3(p * 160.0) : .0016 * wrinkle(p, vec3(40), .01); for (int k = 0; k < 2; k++) { float cb = band(t, -.030 - .016 * float(k), .0035, aa); c = mix(c, vec3(.26, .035, .025), cb); h += cb * .0022; }
        c = mix(c, SK * vec3(1.12, .92, .88), (1.0 - g) * smoothstep(.118, .135, t) * .6);
    } else if (part == 6u) {                                     // split-toe socks in straw sandals
        float top = p.y; float cx = s * .11; c = vec3(.42, .39, .33); h = .0022 * wrinkle(p, vec3(16, 26, 16), .02); c = mix(c, c * .35, band(p.x - cx, -s * .012, .0016, aa) * smoothstep(.10, .13, p.z));
        float sole = smoothstep(.0265 + aa, .0265 - aa, top); c = mix(c, vec3(.36, .26, .12) * (.7 + .5 * abs(sin(p.z * 260.0)) ), sole); float strap = band(p.z - .085 - abs(p.x - cx) * .75, 0.0, .0085, aa) * step(.026, top); strap = max(strap, band(top, .112, .006, aa)); c = mix(c, vec3(.17, .030, .022), strap); h += strap * .003 + sole * .0016 * abs(sin(p.z * 260.0));
        float leg = smoothstep(.125, .135, top); c = mix(c, vec3(.055, .052, .060), leg); h += leg * .003 * abs(sin((top + p.z * .25) * 130.0)); c = mix(c, vec3(.15, .115, .08), smoothstep(.10, .0, top) * .35);
    } else if (part == 7u) {                                     // head and face
        paintHead(p, aa, c, h, skin, rough);
    } else {                                                    // scarf: soft knitted folds
        float an = atan(p.x, p.z); c = U_scarf.rgb * (.86 + .14 * sin(p.y * 900.0 + an * 8.0)); h = .0100 * wrinkle(vec3(an * .10, p.y, length(p.xz) * .7), vec3(8, 30, 20), .02); c *= .78 + .3 * smoothstep(.1, .7, h / .010); }
    in_.col.rgb = c; in_.n = bump(N, in_.wp, h); if (!skin) in_.mat &= ~MATF_SKIN; else in_.mat |= MATF_SKIN;
    GBuf o = shadeMesh(in_, U_C, U_Nn, U_noise); if (rough > 0.0) o.mat.r = rough; return o;
}
void main() { writeGBuf(hero_fs(receiveMeshOut())); }
#pragma end

// skinned character
#pragma vertex skin_vs
uniform vec4 U_shape;   // the face's shape (people.ts: Face): jaw width, nose, cheeks, chin, each -1..1
uniform vec4 U_face;    // w: feminine 0..1, a softer brow
uniform vec4 U_hair;    // w: hair style, 1 shaved
// Reshapes the head (part 7) a little, in the rest pose; the painting stays on the undeformed surface (op), so it moves with it
vec3 faceShape(vec3 p, inout vec3 n) {
    float ax = abs(p.x), front = smoothstep(.0, .05, p.z), neck = smoothstep(1.52, 1.545, p.y);
    p.x *= 1.0 + U_shape.x * .07 * smoothstep(1.625, 1.56, p.y) * smoothstep(-.03, .02, p.z) * neck;
    p += n * U_shape.y * .005 * exp(-(sq(p.x) + sq(p.y - 1.612) + sq(p.z - .098)) / sq(.013));
    p += n * U_shape.z * .004 * exp(-(sq(ax - .045) + sq(p.y - 1.61) + sq(p.z - .058)) / sq(.017));
    float ch = smoothstep(1.575, 1.545, p.y) * smoothstep(.04, .07, p.z) * neck; p.y -= U_shape.w * .008 * ch; p.z += U_shape.w * .004 * ch;
    p -= n * U_face.w * .002 * exp(-(sq(ax - .03) + sq(p.y - 1.662) + sq(p.z - .078)) / sq(.015));
    // a shaved head has no topknot: what the mesh has of one is drawn back onto the skull
    p = shaveKnot(p, U_hair.w, n);
    // a woman's hair: fuller over the crown and the sides, and a large bun at the back
    float hair = smoothstep(1.69, 1.73, p.y) * smoothstep(.07, .0, p.z) + smoothstep(1.62, 1.68, p.y) * smoothstep(-.0, -.04, p.z) * .8;
    p += n * U_face.w * (.007 * min(hair, 1.0) + .02 * exp(-(sq(p.x * 1.3) + sq(p.y - 1.705) + sq(p.z + .12)) / sq(.03)));
    return p;
}
MeshOut skin_vs() {
    uint vid = uint(gl_VertexID);
    MeshVertex a = meshVertex(); vec4 w = unpack4x8(skinWeights); w /= max(w.x + w.y + w.z + w.w, 1e-4); uvec4 b = (uvec4(skinBones) >> uvec4(0, 8, 16, 24)) & 255u;
    mat4 m = sk.bones[b.x] * w.x + sk.bones[b.y] * w.y + sk.bones[b.z] * w.z + sk.bones[b.w] * w.w, mp = sk.prevBones[b.x] * w.x + sk.prevBones[b.y] * w.y + sk.prevBones[b.z] * w.z + sk.prevBones[b.w] * w.w;
    MeshOut o; vec4 p = vec4(a.p, 1); o.op = p.xyz; vec3 an = a.n; if ((a.mat >> 16) == 7u) p.xyz = faceShape(p.xyz, an); o.on = an; o.wp = (m * p).xyz; o.n = normalize((m * vec4(o.on, 0)).xyz); o.uv = a.uv; o.col = unpack4x8(a.color); if ((a.mat >> 16) == 7u) o.col.a = mix(o.col.a, 1.0, shavedKnot(a.p, U_hair.w)); o.mat = a.mat; o.fade = 0.0; o.q = vec4(0, 0, 0, 1);
    o.pos = u.viewProj * vec4(o.wp, 1); o.cur = u.viewProjNJ * vec4(o.wp, 1); o.prev = u.prevViewProjNJ * vec4((mp * p).xyz, 1); return o;
}
void main() { sendMeshOut(skin_vs()); }
#pragma end
// simulated cloth: world-space vertices plus last frame's positions
#pragma vertex cape_vs
layout(location = 4) in vec4 prevPos;      // last frame's position
MeshOut cape_vs() {
    uint vid = uint(gl_VertexID);
    MeshVertex a = meshVertex(); MeshOut o; o.wp = a.p; o.op = o.wp; o.n = a.n; o.on = o.n; o.uv = a.uv; o.col = unpack4x8(a.color); o.mat = a.mat; o.fade = 0.0; o.q = vec4(0, 0, 0, 1);
    o.pos = u.viewProj * vec4(o.wp, 1); o.cur = u.viewProjNJ * vec4(o.wp, 1); o.prev = u.prevViewProjNJ * vec4(prevPos.xyz, 1); return o;
}
void main() { sendMeshOut(cape_vs()); }
#pragma end
