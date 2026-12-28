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
MeshOut mesh_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    MeshVertex a = meshVertex(); Instance I = instance(); MeshOut o;
    o.op = a.p * I.posScale.w; o.on = a.n; o.wp = qrot(I.quat, o.op) + I.posScale.xyz; o.n = qrot(I.quat, o.on);
    vec3 pw = o.wp;
    if ((a.mat & 0x4000u) != 0u) { float y = a.uv.y * I.posScale.w; pw = o.wp + flutter(o.wp, y, u.prevCamPos.w, u.prevPlayer.xyz); o.wp += flutter(o.wp, y, u.camPos.w, u.player.xyz); }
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
float vn3(vec3 p) { vec3 i = floor(p), f = p - i, w = f * f * (3.0 - 2.0 * f); float r = 0.0; for (int k = 0; k < 8; k++) { vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2), m = mix(1.0 - w, w, o); r += m.x * m.y * m.z * hash33(i + o + 37.0).x; } return r * 2.0 - 1.0; }
// Paint outdoors: it chalks and pales, rain runs down it, dirt splashes up its foot, and it flakes along the grain (s.h) down to grey wood, most
// where water lies on it. p: position in the building's frame, m; up: how far the surface faces up; out_: 1 outdoors, 0 under a roof
void paintWear(inout Surf s, inout vec3 N, vec3 G, vec3 col, vec3 p, float up, float out_) {
    float n1 = vn3(p * .55 + 3.0), n2 = vn3(p * 3.1), n3 = vn3(p * 12.0 + 7.0), foot = smoothstep(1.7, .3, p.y + .35 * n2), grain = dot(s.alb, vec3(.333));
    float w = .36 * n1 + .30 * n2 + .20 * n3 - (s.h - .6) * 1.3 + .22 * max(up, 0.0) + .30 * foot - .45 * (1.0 - out_), aa = .035 + fwidth(w) * .5;
    float bare = smoothstep(.36 - aa, .36 + aa, w), edge = smoothstep(.24, .36, w) * (1.0 - bare);
    float chalk = saturate(.45 + .95 * n1 + .35 * n2 + .3 * up) * out_, run = smoothstep(.0, .6, vn3(vec3(p.xz * 6.0, p.y * .3))) * (1.0 - abs(up)) * out_;
    vec3 paint = mix(col, col * vec3(.80, 1.35, 1.6) + vec3(.06, .05, .045), .85 * chalk) * mix(.66, grain, .4);
    paint *= (1.0 - .42 * run) * (1.0 - .3 * edge); paint = mix(paint, vec3(.075, .062, .042), .5 * foot * foot * out_);
    vec3 wood = vec3(.36, .315, .26) * grain * (.85 + .3 * n2) * (1.0 - .35 * foot);
    s.alb = mix(paint, wood, bare); s.rough = mix(.56 + .22 * chalk, .88, bare); N = normalize(mix(G, N, mix(.45, 1.0, bare)));
}
// Burnt wood: the char has shrunk and cracked into small blocks, longer along the grain, black and faintly silvery on top, with ash in the cracks;
// where the fire went out, weathered wood. q: round and along the timber, m; burnt 0..1
void char_(inout Surf s, inout vec3 N, vec3 wp, vec2 q, float burnt) {
    float n = vn3(wp * 7.0), k = smoothstep(.32, .62, burnt + .28 * n + .10 * vn3(wp * 31.0));
    vec2 g = q * vec2(52.0, 27.0) + .55 * vec2(vn3(wp * 19.0), vn3(wp * 17.0 + 5.0)), c = floor(g), f = g - c; float d1 = 9.0, d2 = 9.0, id = 0.0;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) { vec2 o = vec2(i, j), h = hash22(c + o), r = o + .5 + (h - .5) * .8 - f; float d = dot(r, r); if (d < d1) { d2 = d1; d1 = d; id = h.x; } else d2 = min(d2, d); }
    float e = sqrt(d2) - sqrt(d1), near = 1.0 - smoothstep(.25, .9, max(fwidth(g.x), fwidth(g.y))), crack = mix(.8, smoothstep(.0, .3 + .25 * n, e), near), dome = smoothstep(.0, .5, e) * near;
    float ash = smoothstep(.45, .75, vn3(wp * 2.3 + 9.0) * .6 + .5 * max(N.y, 0.0) + .12 * n);
    vec3 black = mix(vec3(.011, .0105, .011), vec3(.030, .0295, .031) * (.65 + .7 * id), crack); black = mix(black, vec3(.13, .127, .122) * (.7 + .3 * id), .5 * ash * mix(.9, .6, crack));
    vec3 wood = s.alb * vec3(.46, .38, .31); wood = mix(wood, vec3(.045, .030, .020), smoothstep(.05, .45, burnt + .2 * n));
    s.alb = mix(wood, black, k); s.rough = mix(.88, mix(.95, .58 + .25 * id, crack), k); s.ao = mix(s.ao, mix(.45, 1.0, crack), k);
    float h = (.0022 * dome + .0016 * crack) * k * near; vec3 dx = dFdx(wp), dy = dFdy(wp), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1);
    N = normalize(abs(det) * N - sign(det) * (dFdx(h) * r1 + dFdy(h) * r2));
}
vec3 bump(vec3 N, vec3 wp, float h) { vec3 dx = dFdx(wp), dy = dFdy(wp), r1 = cross(dy, N), r2 = cross(N, dx); float det = dot(dx, r1); vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); return normalize(abs(det) * N - g + 1e-12); }
GBuf shadeMesh(MeshOut in_, sampler2DArray C, sampler2DArray Nn, sampler2D noise) {
    uint l = in_.mat & 0xffu; vec3 N = normalize(in_.n); Surf s; float metal = 0.0, transl = 0.0;
#ifdef PLAIN
    GBuf p; p.albedo = vec4(sqrt(saturate(in_.col.rgb * .6)), in_.col.a); p.normal = octEnc(N); p.mat = vec4(.8, 0, 0, .5); p.motion = motionVec(in_.cur, in_.prev); return p;
#endif
    if ((in_.mat & MATF_TRIPLANAR) != 0u) {
        vec3 on = normalize(in_.on); vec3 w = pow(abs(on), vec3(6)); w /= w.x + w.y + w.z; float sc = l == MAT_ROCK ? 1.0 / 3.2 : (l == MAT_CLOTH ? 4.0 : 1.0 / 2.0); vec3 rn = vec3(0); s.alb = vec3(0); s.h = 0.0; s.ao = 0.0; s.rough = 0.0;
        for (int k = 0; k < 3; k++) { if (w[k] < 0.02) continue; vec2 q = k == 0 ? in_.op.zy : k == 1 ? in_.op.xz : in_.op.xy; Surf t = sampleMat(C, Nn, l, q * sc);
            s.alb += t.alb * w[k]; s.h += t.h * w[k]; s.ao += t.ao * w[k]; s.rough += t.rough * w[k]; rn += w[k] * (k == 0 ? vec3(0, t.nts.y, t.nts.x) : k == 1 ? vec3(t.nts.x, 0, t.nts.y) : vec3(t.nts.x, t.nts.y, 0)); }
        N = normalize(N + qrot(in_.q, rn) * 0.9);
    } else { if (l == MAT_CLOTH && (in_.mat & MATF_FLUTTER) != 0u) in_.uv *= vec2(3.0, 6.0); /* uv.y is metres down from where it hangs */ s = sampleMat(C, Nn, l, in_.uv); N = perturb(N, in_.wp, in_.uv, s.nts); }
    bool wooden = l == MAT_WOOD || l == MAT_TIMBER, building = wooden || l == MAT_PLASTER || l == MAT_TILE; vec3 G = normalize(in_.n);
    float out_ = building && u.counts.w > 0u ? 1.0 - shelter(in_.wp + G * .22).x : 1.0;
    if (l == MAT_WOOD && (in_.mat & MATF_CHARRED) != 0u) char_(s, N, in_.op, in_.uv, in_.col.r);
    else if ((in_.mat & MATF_PAINTED) != 0u) paintWear(s, N, G, in_.col.rgb, in_.op, G.y, out_);
    else s.alb *= in_.col.rgb;
    if (wooden && (in_.mat & (MATF_EMISSIVE | MATF_CHARRED | MATF_LATTICE)) == 0u) {      // edges are rubbed: pale and dry, and through the paint. They are where the surface turns sharply
        float curv = length(fwidth(in_.n)) / max(length(fwidth(in_.wp)), 1e-5), rub = smoothstep(28.0, 75.0, curv) * smoothstep(-.35, .45, vn3(in_.op * 6.0) + .6 * vn3(in_.op * 27.0));
        s.alb = mix(s.alb, vec3(.27, .235, .19) * (.55 + .9 * s.h), rub * mix(.45, .7, out_)); s.rough = mix(s.rough, .85, rub);
    }
    if (l == MAT_PLASTER && (in_.mat & MATF_CHARRED) != 0u) {        // paper: long pale fibres, clouds where it is thicker, brown rings where rain got at it
        float cloud = vn3(in_.op * 7.0), fib = smoothstep(.35, .8, abs(vn3(in_.op * vec3(60.0, 13.0, 60.0)) - vn3(in_.op * vec3(17.0, 70.0, 17.0)))), wet = .6 * vn3(in_.op * 2.3 + 9.0) + .25 * cloud + .35 * smoothstep(1.6, .7, in_.op.y), ring = smoothstep(.05, .0, abs(wet - .42));
        s.alb = in_.col.rgb * vec3(1.0, .95, .85) * (.62 + .09 * cloud + .06 * fib); s.alb = mix(s.alb, s.alb * vec3(.86, .76, .58), saturate(.55 * smoothstep(.30, .60, wet) + .45 * ring) * out_); s.rough = .88; s.ao = 1.0; transl = .12; N = normalize(in_.n);
    } else if (l == MAT_PLASTER) {                                          // rain running down from the eaves, earth splashed up from the ground
        float run = smoothstep(.1, .75, vn3(vec3(in_.op.xz * 5.0, in_.op.y * .3))) * (1.0 - abs(G.y)), n = vn3(in_.op * 4.0);
        s.alb *= 1.0 - .24 * run * out_; s.alb = mix(s.alb, s.alb * vec3(.55, .47, .36), .75 * smoothstep(1.5, .5, in_.op.y + .3 * n) * out_);
        // along the timbers (alpha, see grime() in mesh.ts) lie soot and dust, and there the coat comes off first: under it is mud mixed with straw
        float by = 1.0 - in_.col.a, n2 = vn3(in_.op * 11.0), n3 = vn3(in_.op * 34.0); in_.col.a = 1.0 - .35 * by;
        s.alb = mix(s.alb, s.alb * vec3(.50, .41, .31), saturate(by * 1.25 + .30 * n * by + .2 * n2 * by) * .8);
        float off = .55 * vn3(in_.wp * .9 + 40.0) + .30 * n + .16 * n2 + .07 * n3 + .34 * by + .22 * smoothstep(2.1, 1.3, in_.op.y), aa = .02 + fwidth(off) * .5, bare = smoothstep(.56 - aa, .56 + aa, off) * out_, lip = smoothstep(.49, .56, off) * (1.0 - bare) * out_;
        vec3 straw = vec3(.40, .32, .18) * smoothstep(.72, .86, .5 + .5 * vn3(in_.op * vec3(95.0, 22.0, 95.0) + 5.0)), mud = vec3(.215, .150, .092) * (.85 + .35 * n3 + .2 * n2);
        s.alb = mix(s.alb * (1.0 + .06 * lip), mix(mud, straw, step(.05, straw.r) * .8), bare); s.rough = mix(s.rough, .95, bare); N = bump(N, in_.wp, (-.007 * smoothstep(.50, .60, off) + .0018 * n3 * bare) * out_);
    } else if (l == MAT_TILE && (in_.mat & MATF_METAL) == 0u) {      // tiles fired and replaced at different times, and years of grime and lichen
        vec2 t = in_.uv * 8.0; float one = hash12(floor(t) + 17.0), near = 1.0 - smoothstep(.25, .8, max(fwidth(t.x), fwidth(t.y)));
        vec4 big = texture(noise, in_.op.xz / 7.0 + in_.op.y * .05); s.alb *= mix(1.0, .62 + .8 * one + .5 * step(.94, one), near) * (.72 + .56 * big.x);
        s.alb = mix(s.alb, vec3(.105, .115, .062) * (.7 + .6 * s.h), .6 * smoothstep(.56, .74, big.w + .12 * (big.z - .5)));
    }
    if (wooden) {                                                    // a wet green band where a post stands in the lake
        float wl = smoothstep(.5, .12, in_.wp.y - WATER_LEVEL + .16 * vn3(in_.wp * 5.0)); if (wl > 0.0) { s.alb = mix(s.alb, vec3(.030, .038, .016) * (.6 + s.h), .85 * wl); s.rough = mix(s.rough, .35, wl); }
    }
    if ((in_.mat & MATF_MOSSY) != 0u) {
        float n = texture(noise, in_.wp.xz / 5.0 + in_.wp.y * .13).x; float up = G.y * 0.75 + N.y * 0.25, k;
        if (l == MAT_MASONRY || (in_.mat & MATF_TRODDEN) != 0u) {    // cut stone: moss starts in the joints and cracks, and creeps out where it is damp
            float fine = texture(noise, in_.wp.xz / 1.1 + in_.wp.y * .3).x, damp = .66 * up + (n - .5) * 1.2 + (fine - .5) * .9 + (.52 - s.h) * .75;
            if ((in_.mat & MATF_TRODDEN) != 0u) {
                float mid = smoothstep(1.75, .7, abs(in_.op.x) + (fine - .5) * 1.2); damp -= .55 * mid;
                float worn = mid * smoothstep(.6, .95, G.y); s.alb *= 1.0 + .22 * worn; s.rough = mix(s.rough, .62, .6 * worn);
            }
            if (l == MAT_MASONRY) s.ao = mix(1.0, s.ao, .5);
            k = smoothstep(.60, .92, damp); s.alb = mix(s.alb, s.alb * vec3(.72, .78, .55), .7 * smoothstep(.36, .66, damp));   // a green film round it
        } else {                                                    // it grows in cushions, thick in some places, a thin film or bare stone in others
            float fine = texture(noise, in_.wp.xz / .9 + in_.wp.y * .4).w, tiny = texture(noise, in_.wp.xz / .23 + in_.wp.y).x, damp = up + (n - .5) * 1.1 + (fine - .5) * 1.0 + (tiny - .5) * .35 - s.h * .22;
            s.alb = mix(s.alb, s.alb * vec3(.70, .76, .52), .75 * smoothstep(.45, .75, damp)); k = smoothstep(.66, .92, damp + (tiny - .5) * .25); }
        Surf m = sampleMat(C, Nn, MAT_MOSS, in_.wp.xz / .9);
        float dry = smoothstep(.42, .68, texture(noise, in_.wp.xz / 1.7 + in_.wp.y * .6).w);     // green where it is damp, straw and olive where it has dried
        s.alb = mix(s.alb, m.alb * mix(vec3(.85, .95, .8), vec3(1.2, 1.1, .9), s.h) * mix(vec3(.80, .74, .62), vec3(1.25, .80, .42), dry), k); s.rough = mix(s.rough, 0.96, k); N = normalize(mix(N, normalize(in_.n + vec3(m.nts.x, 0, m.nts.y) * .7), k));
        s.alb *= mix(0.5, 1.0, smoothstep(WATER_LEVEL - 0.05, WATER_LEVEL + 0.3, in_.wp.y)); s.rough *= mix(0.35, 1.0, smoothstep(WATER_LEVEL, WATER_LEVEL + 0.35, in_.wp.y));
    }
    if ((in_.mat & MATF_METAL) != 0u) { metal = 0.48; s.rough = 0.34 + 0.2 * s.h; s.alb = in_.col.rgb; }
    if ((in_.mat & MATF_SKIN) != 0u) { s.alb = in_.col.rgb; s.rough = .46; transl = .16; N = normalize(in_.n); s.ao = 1.0; }
    else if (l == MAT_CLOTH) transl = 0.10;
    // window lattice: the real bars dither out once a pixel is wider than half a bar; the glowing panel draws them with filtered coverage,
    // which settles to their average from afar instead of flickering between bar and glow
    if ((in_.mat & MATF_LATTICE) != 0u) {
        // how much a pixel covers there, m: both take over at the same distance, or bars drawn and real would show side by side from the side
        float px = distance(u.camPos.xyz, in_.wp) * length(u.camUp.xyz) * 2.0 * u.renderSize.w, far_ = smoothstep(.018, .034, px);
        if ((in_.mat & MATF_EMISSIVE) == 0u) lodFade(max(1.0 - far_, 0.001), in_.pos.xy);
        else { float w = max(fwidth(in_.uv.x), 1e-4), hb = in_.uv.y, d = abs(fract(in_.uv.x + .5) - .5), c = saturate((hb - d) / w + .5); c = mix(c, 2.0 * hb, smoothstep(0.3, 0.9, w)); in_.col.rgb *= 1.0 - 0.95 * c * far_; }
    }
    if ((in_.mat & MATF_EMISSIVE) != 0u) { metal = 1.0; s.alb = in_.col.rgb; if ((in_.mat & MATF_LATTICE) == 0u) s.alb *= mix(.4, 1.0, pow(saturate(abs(dot(normalize(u.camPos.xyz - in_.wp), normalize(in_.n)))), .6)); }   // light through paper: less at the rim
    else weatherSurface(s.alb, s.rough, in_.wp, normalize(in_.n), l == MAT_TILE || ((in_.mat & MATF_METAL) != 0u) ? 0.4 : 0.9);
    GBuf o; o.albedo = vec4(sqrt(saturate(s.alb)), s.ao * in_.col.a); o.normal = octEnc(N); o.mat = vec4(saturate(s.rough), transl, metal, (in_.mat & MATF_SKIN) != 0u ? SKIN_SPEC : l == MAT_CLOTH && metal == 0.0 ? CLOTH_SPEC : 0.5); o.motion = motionVec(in_.cur, in_.prev); return o;
}
/** Where something stands in the ground, earth and moss climb it and less light gets in, so it grows out of the ground instead of resting on it */
void settle(inout GBuf o, MeshOut in_, float k, sampler2DArray C, sampler2D noise, sampler2D H) {
    vec3 wp = in_.wp; float h = wp.y - heightAt(H, wp.xz); if (h > .5 || h < -.6) return;
    vec4 n = texture(noise, wp.xz * 1.7 + wp.y * .9); float edge = h + (n.x - .5) * .16 + (n.w - .5) * .10, up = normalize(in_.n).y;
    k *= 1.0 - shelter(wp + normalize(in_.n) * .22).x;
    float dirt = k * smoothstep(.17, .01, edge), damp = k * smoothstep(.42, .08, edge);
    vec3 a = sq(o.albedo.rgb), soil = sq(texture(C, vec3(wp.xz / 1.3 + wp.y, float(MAT_SOIL))).rgb), moss = sq(texture(C, vec3(wp.xz / .9 + wp.y * .7, float(MAT_MOSS))).rgb);
    a *= 1.0 - .30 * damp; a = mix(a, mix(soil * .8, moss, smoothstep(.44, .60, n.y + .12 * up)), dirt * .85);
    o.albedo = vec4(sqrt(a), o.albedo.a * mix(1.0, .45, k * smoothstep(.22, -.02, h))); o.mat.r = mix(o.mat.r, .92, dirt * (1.0 - u.weather.w));
}
#pragma fragment mesh_fs
uniform sampler2D U_H;  // sLin
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
// flags from bit 17 up are read here, not in shadeMesh: skinned meshes share that, and their bits from 16 up name the part of the body
GBuf mesh_fs(MeshOut in_) {
    GBuf o = shadeMesh(in_, U_C, U_Nn, U_noise);
    if ((in_.mat & (MATF_TRODDEN | MATF_EMISSIVE)) == 0u) settle(o, in_, 1.0 - .8 * smoothstep(.6, .9, normalize(in_.n).y) * 1.0, U_C, U_noise, U_H);
    if ((in_.mat & MATF_DAYLIT) != 0u) o.mat.b = .5 + .5 * .22 * (1.0 - u.skySun.w);   // stored as in a glowing surface: the glow, over .5
    return o;
}
void main() { writeGBuf(mesh_fs(receiveMeshOut())); }
#pragma end
#pragma fragment mesh_fade_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
GBuf mesh_fade_fs(MeshOut in_) { lodFade(in_.fade, in_.pos.xy); return shadeMesh(in_, U_C, U_Nn, U_noise); }
void main() { writeGBuf(mesh_fade_fs(receiveMeshOut())); }
#pragma end
float wrinkle(vec3 p, vec3 stretch, float warp) { p += warp * vec3(vn3(p * 6.0), vn3(p * 6.0 + 9.0), vn3(p * 6.0 + 21.0)); float a = 1.0 - abs(vn3(p * stretch)), b = 1.0 - abs(vn3(p * stretch * 2.1 + 5.0)); return a * a * .65 + b * b * .35; }
float band(float x, float c, float w, float aa) { return smoothstep(w + aa, w - aa, abs(x - c)); }
// two-sided cloth
#pragma fragment cloth_fs
uniform sampler2DArray U_C;  // sLinRep
uniform sampler2DArray U_Nn;  // sLinRep
uniform sampler2D U_noise;  // sLinRep
GBuf cloth_fs(MeshOut in_) {
    if ((in_.mat >> 16) != 0u) { in_.mat &= 0xffffu; GBuf t = shadeMesh(in_, U_C, U_Nn, U_noise); t.mat.g = 0.12; return t; }   // the cord and the rope: plain
    vec3 V = u.camPos.xyz - in_.wp; float U = in_.uv.x / 4.2, W = in_.uv.y / 4.0, aa = max(fwidth(in_.uv.y) + fwidth(in_.uv.x), 1e-4);
    // the hem is worn through: frayed all along, with a few tears going up into it, except where the corded front edges hold it
    float hemU = U * 4.2, tear = .006 + .010 * (.5 + .5 * vn3(vec3(hemU * 9.0, 1.7, 3.0))) + .004 * vn3(vec3(hemU * 70.0, W * 9.0, 5.0)), cell = floor(hemU * 2.6), rip = hash12(vec2(cell, 7.0)), at = abs(hemU * 2.6 - cell - .25 - .5 * hash12(vec2(cell, 3.0)) - .05 * vn3(vec3(W * 60.0, cell, 1.0)));
    tear = max(tear, (.02 + .055 * rip) * smoothstep(.16 * rip + .03, .0, at) * step(.35, rip)); if (W > 1.0 - tear * smoothstep(.0, .02, min(U, 1.0 - U))) discard;
    // fine folds that the simulation grid cannot hold: they start at the collar and open towards the hem
    float fold = sin(U * 74.0 + 2.2 * vn3(vec3(U * 9.0, W * 1.6, 1))) * .6 + sin(U * 41.0 + 1.3 + 3.0 * vn3(vec3(U * 5.0, W * 2.2, 4))) * .4; float amp = .0085 * (.65 + .7 * texture(U_noise, vec2(U * .8, .3)).x) * smoothstep(.09, .20, W) * (1.0 - .45 * smoothstep(.3, 1.0, W));
    // gathered under the rope: many small tucks that die out down the back
    float tuck = sin(U * 150.0 + 3.0 * vn3(vec3(U * 14.0, 0, 7))) * smoothstep(.05, .085, W) * smoothstep(.26, .09, W);
    // three widths of cloth sewn together, the hem turned up and stitched
    float seamAt = min(abs(U - .335), abs(U - .675)), seam = smoothstep(.0035, .0, seamAt) * smoothstep(.1, .12, W), up = smoothstep(.012, .0, abs(W - .885)); in_.n = bump(normalize(in_.n), in_.wp, fold * amp + .0028 * tuck - .003 * seam + .002 * smoothstep(.885, .892, W) + .0035 * vn3(vec3(U * 26.0, W * 17.0, 2)));
    if (dot(V, in_.n) < 0.0) { in_.n = -in_.n; in_.col.rgb *= 0.7; }
    // family crest: ring with three leaves, worn print
    vec2 q = (in_.uv - vec2(2.1, 1.95)) * vec2(1.34, 0.92); float r = length(q), an = atan(q.x, -q.y);
    float crest = smoothstep(aa, -aa, abs(r - .50) - .030); for (int k = 0; k < 3; k++) { float a = an + float(k) * 2.0944; a = a - 6.28318 * round(a / 6.28318); float w = 0.50 * sin(saturate(r / .43) * PI) * (1.0 + .18 * cos(a * 16.0)); crest = max(crest, smoothstep(.03, -.02, abs(a) * max(r, .02) * 2.1 - w * .42) * smoothstep(.43, .41, r) * smoothstep(.010, .022, abs(a) * r)); }
    float fray = texture(U_noise, in_.uv * .9).z; in_.col.rgb = mix(in_.col.rgb, vec3(.58, .47, .30), crest * smoothstep(.22, .42, fray) * .85);
    float hem = smoothstep(3.62, 3.62 + aa, in_.uv.y) * smoothstep(3.80, 3.80 - aa, in_.uv.y); float zig = smoothstep(-aa * 3.0, aa * 3.0, (in_.uv.y - 3.62) / .18 - abs(fract(in_.uv.x * 5.5) - .5) * 2.0); in_.col.rgb = mix(in_.col.rgb, mix(vec3(.40, .29, .12), vec3(.035, .03, .035), zig), hem);
    float ed = min(U, 1.0 - U); in_.col.rgb = mix(in_.col.rgb, vec3(.40, .28, .10), smoothstep(.014 + aa * .3, .014, ed)); in_.col.rgb = mix(in_.col.rgb, vec3(.14, .11, .085), .5 * smoothstep(.86, 1.0, W + .10 * vn3(vec3(U * 14.0, W * 6.0, 8))));
    in_.col.rgb *= .72 + .5 * texture(U_noise, in_.uv * vec2(.35, .22)).x; in_.col.rgb *= (1.0 + .22 * fold * smoothstep(.05, .3, W)) * (1.0 + .16 * tuck);
    // stitches: short pale threads either side of the seams, along the turned hem and inside the front edges
    float fine = smoothstep(.02, .008, aa); float down = smoothstep(.30, .22, abs(fract(in_.uv.y * 18.0) - .5)), along = smoothstep(.30, .22, abs(fract(in_.uv.x * 18.0) - .5));
    float thread = max(max(band(seamAt, .0055, .0011, aa * .25) * smoothstep(.1, .12, W), band(ed, .024, .0011, aa * .25)) * down, band(W, .880, .0012, aa * .25) * along);
    in_.col.rgb *= 1.0 - .3 * max(seam, .5 * up * step(.885, W)); in_.col.rgb = mix(in_.col.rgb, vec3(.40, .22, .12), thread * fine * .6);
    GBuf o = shadeMesh(in_, U_C, U_Nn, U_noise); o.mat.g = 0.26; return o;
}
void main() { writeGBuf(cloth_fs(receiveMeshOut())); }
#pragma end

// ---------------------------------------------------------------- the wanderer: garments are painted per pixel in rest-pose space, so no edge depends on the mesh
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
    // Painted simply, on purpose, like a picture rather than a photograph: an even warm skin, soft colour in the cheeks, eyes as dark
    // almond shapes with a soft light in them, brows as soft strokes and a short mouth. Every attempt at the real details (wrinkles,
    // hollows, nostrils, a white of the eye) brought the faces closer to real and further into the uncanny
    skin = true; rough = .7;
    c = SKIN * (.985 + .03 * vn3(p * 60.0));
    float cheek = exp(-(sq(ax - .042) + sq(q.y + .028)) * 1100.0) * front, tip = exp(-(sq(p.x) + sq(y - 1.607) * .6) * 3500.0) * step(.085, z);
    c = mix(c, SKIN * vec3(1.14, .84, .8), .24 * cheek + .1 * tip + .12 * smoothstep(.07, .08, ax));
    c = mix(c, c * vec3(1.0, .95, .9), .25 * age);                                                   // the old a little sallower
    c *= 1.0 - .05 * exp(-(sq(ax - .033) * 1800.0 + sq(q.y - .004) * 2500.0)) * front;                  // the faintest shade under the brow
    // the mouth: a short soft line, the lower lip a touch warmer below it; some colour on the women's
    float mw = .0165, ml = 1.5715 + .0012 * sq(ax / mw), across = sqrt(max(1.0 - sq(min(ax / mw, 1.0)), 0.0));
    float upper = 0.0, lower = smoothstep(.0012, -.0012, abs(y - ml + .0036) - .003 * across) * front;
    vec3 lip = mix(SKIN * vec3(1.02, .72, .68), vec3(.42, .14, .12), .45 * fem);
    c = mix(c, lip, lower * (.45 + .3 * fem));
    c = mix(c, SKIN * vec3(.55, .36, .32), smoothstep(.0011 + aa, .0011 - aa, abs(y - ml)) * smoothstep(mw, mw * .55, ax) * front * .85);
    if (z > .045) {
        // eyes: dark almond shapes, the outer corners a little up, a soft light near the top and a lid line over them
        vec2 e = vec2(ax - .0325, q.y) / U_face.z; e.y -= (.08 + .08 * fem) * e.x;
        float w = .0135, lid = .0068 * sqrt(max(1.0 - sq(e.x / w), 0.0)), lo = .0048 * sqrt(max(1.0 - sq(e.x / w), 0.0));
        float open = smoothstep(aa, -aa, e.y - lid) * smoothstep(aa, -aa, -e.y - lo) * step(abs(e.x), w);
        // a soft off-white, a large brown iris that the lids cut, lighter below, and a clear light in it
        float r = length(e - vec2(-.0008, -.0004));
        vec3 eye = vec3(.72, .67, .62) * (1.0 - .25 * smoothstep(.0, lid, e.y));
        vec3 iris = mix(vec3(.07, .045, .03), vec3(.24, .14, .07), smoothstep(.0, -.006, e.y) * .9);
        eye = mix(eye, iris, smoothstep(.0062 + aa, .0062 - aa, r));
        eye = mix(eye, vec3(.92, .9, .86), smoothstep(.0017, .0011, length(e - vec2(.0012, .0022))));
        c = mix(c, eye, open); if (open > .5) { skin = false; rough = .3; }
        c = mix(c, HAIR * .5, band(e.y, lid, .0006 + .0004 * smoothstep(-.004, .013, e.x), aa) * step(abs(e.x), w + .0015) * .9);
        // brows: soft strokes, thicker at the inner end; greying with age
        vec2 b = vec2(ax - .034, q.y - .0175 - .004 * (1.0 - sq((ax - .037) / .02)) + .002 * fem);
        float bw = (.0026 + .0022 * U_face.y) * (1.0 - .55 * smoothstep(-.012, .02, b.x)) * (1.0 - .3 * fem), soft = aa + .0008;
        float brow = smoothstep(soft, -soft, abs(b.y) - bw) * smoothstep(.02, .014, abs(b.x + .001));
        c = mix(c, mix(HAIR * 1.2, vec3(.4, .38, .36), .5 * smoothstep(.5, .95, age)), min(brow * 1.1, 1.0));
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
            c = mix(mix(c, stubble, jaw * .4), HAIR * (1.5 + .8 * strands), bd * .8); h += bd * .0009 * strands; if (bd > .5) { skin = false; rough = .5; }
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
    in_.mat &= 0xffffu;                                          // the bits above name the part of the body; to shadeMesh they are flags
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
