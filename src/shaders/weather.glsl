// ================================================================ weather on surfaces
// expanding rings of rain drops: gradient of a small height field
vec2 rainRipple(vec2 xz, float t, float amount) {
    vec2 g = vec2(0);
    for (int l = 0; l < 3; l++) {
        float cell = 0.34 + 0.17 * float(l); vec2 q = xz / cell + float(l) * 17.3, i = floor(q);
        float rate = 1.15 + 0.25 * float(l); float tt = t * rate + hashCell(ivec2(i), uint(500 + l)).w; vec4 h = hashCell(ivec2(i) + ivec2(int(floor(tt)) * 31, 7), uint(510 + l)); if (h.z > amount * 0.9 + 0.1) continue;
        float age = fract(tt); vec2 d = q - i - (0.3 + 0.4 * h.xy); float r = length(d), R = age * 0.42; float w = (r - R) * 34.0;
        g += d / max(r, 1e-3) * sin(w) * exp(-w * w * 0.10) * (1.0 - age) * (1.0 - age);
    }
    return g * 0.55;
}
// Wets any g-buffer surface in the rain, except under a roof. G: geometric normal, porous: how much water darkens it
void weatherSurface(inout vec3 alb, inout float rough, vec3 wp, vec3 G, float porous) {
    float wet = u.weather.w; if (wet < 0.004) return;
    if (u.counts.w > 0u) { float in_ = shelter(wp + G * .22).x; wet *= 1.0 - in_; }               // dry under a roof
    float w = wet; alb *= mix(1.0, 0.58, w * porous); rough = mix(rough, max(rough * 0.42, 0.12 + 0.10 * porous), w * saturate(0.55 + 0.55 * G.y) * 0.9);
}

// ================================================================ falling rain (stateless particles wrapped around the camera)
struct PrecOut { vec4 pos; vec2 uv; vec4 col; float z; float soft; };
// p: x count split
// PrecOut: from the vertex to the fragment shader
VARYING vec2 PrecOut_uv;
VARYING vec4 PrecOut_col;
VARYING float PrecOut_z;
flat VARYING float PrecOut_soft;
#ifdef VERTEX_SHADER
void sendPrecOut(PrecOut o) { place(o.pos); PrecOut_uv = o.uv; PrecOut_col = o.col; PrecOut_z = o.z; PrecOut_soft = o.soft; }
#else
PrecOut receivePrecOut() { PrecOut o; o.pos = gl_FragCoord; o.uv = PrecOut_uv; o.col = PrecOut_col; o.z = PrecOut_z; o.soft = PrecOut_soft; return o; }
#endif
#pragma vertex precip_vs
uniform vec4 U_p;
uniform sampler2D U_sh;
PrecOut precip_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    const vec2 q6[6] = vec2[6]( vec2(-1, -1), vec2(1, -1), vec2(1, 1), vec2(-1, -1), vec2(1, 1), vec2(-1, 1) ); vec2 q = q6[vid];
    vec4 h = hashCell(ivec2(iid, 21), 601u), h2 = hashCell(ivec2(iid, 22), 602u);
    float S = float(iid) < U_p.x ? 20.0 : 60.0; vec3 box = vec3(S, S * 0.5, S); vec3 off = u.rainOff.xyz; float amount = u.weather.x;
    vec3 w = h.xyz * box + off;
    vec3 c = u.camPos.xyz + u.camFwd.xyz * S * 0.42; w = c + (fract((w - c) / box + 0.5) - 0.5) * box;
    vec4 cp = u.viewProjNJ * vec4(w, 1); float z = cp.w; PrecOut o; o.uv = q; o.z = z; o.soft = 0.0; o.col = vec4(0); o.pos = vec4(0, 0, -1, 1); if (z < 0.35 || h2.w > amount) return o;
    if (u.counts.w > 0u && shelter(w).x > 0.5) return o;                  // no rain indoors
    vec3 V = normalize(w - u.camPos.xyz); float px = 2.0 * length(u.camUp.xyz) * u.outSize.w * z; float a; vec3 ax, ay;
    { vec3 v = normalize(vec3(u.wind.x * u.weather2.z * 0.85, -9.5, u.wind.y * u.weather2.z * 0.85)); float len = 0.09 + 0.10 * h2.x + 0.004 * z; float r = 0.0009 + 0.0009 * h2.y * h2.y, R = max(r, px * 0.60); a = min(1.0, r / R) * 0.55; ay = v * len; ax = normalize(cross(v, V)) * R; }
    w += ax * q.x + ay * q.y; o.pos = u.viewProjNJ * vec4(w, 1);
    a *= smoothstep(0.35, 0.9, z) * smoothstep(S * 0.95, S * 0.6, z) * (S > 30.0 ? smoothstep(6.0, 11.0, z) : 1.0);
    vec3 amb = shIrradiance(U_sh, vec3(0, 1, 0)) / PI, hz = shIrradiance(U_sh, -V) / PI; float fwd = hg(dot(V, u.sunDir.xyz), 0.75); vec3 c3 = (amb * 0.8 + hz * 0.4) * 1.25 + u.sunColor.rgb * fwd * 1.1;
    c3 += u.flashCol.rgb * 0.16; for (uint i = 0u; i < u.counts.x; i++) { vec3 l = u.lightPos[i].xyz - w; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 < r * r) c3 += u.lightCol[i].rgb * sq(saturate(1.0 - d2 / (r * r))) / (d2 + 0.3) * 0.16; }
    o.col = vec4(c3, a); return o;
}
void main() { sendPrecOut(precip_vs()); }
#pragma end
#pragma fragment precip_fs
layout(location = 0) out vec4 color;
uniform sampler2D U_D;  // sNear
vec4 precip_fs(PrecOut in_) {
    float sd = linDepth(textureLod(U_D, in_.pos.xy * u.outSize.zw, 0.0).x); if (sd < in_.z) discard;
    float f = (1.0 - in_.uv.x * in_.uv.x) * smoothstep(1.0, 0.2, abs(in_.uv.y)); float a = in_.col.a * f * saturate((sd - in_.z) * 4.0); return vec4(in_.col.rgb * a, a);
}
void main() { color = precip_fs(receivePrecOut()); }
#pragma end
// small crowns where drops hit the ground
#pragma vertex splash_vs
uniform sampler2D U_sh;
uniform sampler2D U_H;  // sLin
PrecOut splash_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    const vec2 q6[6] = vec2[6]( vec2(-1, 0), vec2(1, 0), vec2(1, 1), vec2(-1, 0), vec2(1, 1), vec2(-1, 1) ); vec2 q = q6[vid]; vec4 h = hashCell(ivec2(iid, 31), 611u); float tt = u.camPos.w * 3.6 + h.w; vec4 k = hashCell(ivec2(iid, int(floor(tt))), 612u); float age = fract(tt);
    const float S = 22.0; vec2 c = u.camPos.xz + normalize(u.camFwd.xz + 1e-4) * S * 0.40, w2 = c + (fract((k.xy * S - c) / S + 0.5) - 0.5) * S; float y = max(heightAt(U_H, w2), WATER_LEVEL); vec3 w = vec3(w2.x, y, w2.y);
    PrecOut o; o.uv = vec2(q.x, q.y); o.soft = age; o.col = vec4(0); o.pos = vec4(0, 0, -1, 1); o.z = 1.0; if (k.z > u.weather.x) return o; float s = (0.018 + 0.028 * k.w) * (0.5 + age); w += normalize(u.camRight.xyz) * q.x * s + vec3(0, q.y * s * 1.5, 0); vec4 cp = u.viewProjNJ * vec4(w, 1); o.pos = cp; o.z = cp.w;
    vec3 amb = shIrradiance(U_sh, vec3(0, 1, 0)) / PI; o.col = vec4(amb * 1.5 + u.sunColor.rgb * 0.05 + u.flashCol.rgb * 0.12, 0.60 * (1.0 - age) * smoothstep(S * .85, S * .3, cp.w)); return o;
}
void main() { sendPrecOut(splash_vs()); }
#pragma end
#pragma fragment splash_fs
layout(location = 0) out vec4 color;
uniform sampler2D U_D;  // sNear
vec4 splash_fs(PrecOut in_) {
    float sd = linDepth(textureLod(U_D, in_.pos.xy * u.outSize.zw, 0.0).x); if (sd < in_.z - 0.04) discard;
    // a ring that widens on the ground, and one thin spout out of the middle that falls back
    float age = in_.soft, x = in_.uv.x, y = in_.uv.y, ring = length(vec2(x, (y - .16) * 4.2)), high = .16 + 2.9 * age * (1.0 - age);
    float a = .55 * smoothstep(.17, .0, abs(ring - .2 - .6 * age)) + smoothstep(.13, .02, abs(x)) * smoothstep(.10, .20, y) * smoothstep(high, high * .5, y); a = min(a, 1.0) * in_.col.a; return vec4(in_.col.rgb * a, a);
}
void main() { color = splash_fs(receivePrecOut()); }
#pragma end

// ================================================================ lightning channel (camera-facing ribbons, added to the HDR image)
struct BoltOut { vec4 pos; vec2 uv; float br; float w; };
// BoltOut: from the vertex to the fragment shader
VARYING vec2 BoltOut_uv;
VARYING float BoltOut_br;
VARYING float BoltOut_w;
#ifdef VERTEX_SHADER
void sendBoltOut(BoltOut o) { place(o.pos); BoltOut_uv = o.uv; BoltOut_br = o.br; BoltOut_w = o.w; }
#else
BoltOut receiveBoltOut() { BoltOut o; o.pos = gl_FragCoord; o.uv = BoltOut_uv; o.br = BoltOut_br; o.w = BoltOut_w; return o; }
#endif
#pragma vertex bolt_vs
layout(location = 0) in vec4 segA;      // start, width
layout(location = 1) in vec4 segB;      // end, brightness
uniform vec4 U_p;
BoltOut bolt_vs() {
    uint vid = uint(gl_VertexID);
    uint iid = uint(gl_InstanceID);
    const vec2 q6[6] = vec2[6]( vec2(-1, 0), vec2(1, 0), vec2(1, 1), vec2(-1, 0), vec2(1, 1), vec2(-1, 1) ); vec2 q = q6[vid]; vec3 a = segA.xyz, b = segB.xyz, d = normalize(b - a); vec3 c = mix(a, b, q.y); float dist = distance(c, u.camPos.xyz);
    float px = 2.0 * length(u.camUp.xyz) * u.renderSize.w * dist; float w = max(segA.w, px * 0.9), W = w * 7.0; c += normalize(cross(d, c - u.camPos.xyz)) * q.x * W + d * (q.y * 2.0 - 1.0) * w * 0.5;
    BoltOut o; o.pos = u.viewProj * vec4(c, 1); o.uv = q; o.w = 7.0; float y = (mix(a, b, q.y).y - U_p.z) / 820.0; o.br = segB.w * U_p.x * (float(y > 1.0 - U_p.y * 1.05 ? 1 : 0)) * min(1.0, segA.w / w + 0.25); return o;
}
void main() { sendBoltOut(bolt_vs()); }
#pragma end
#pragma fragment bolt_fs
layout(location = 0) out vec4 color;
vec4 bolt_fs(BoltOut in_) { float r = abs(in_.uv.x) * in_.w; float core = exp(-r * r * 1.1), halo = 0.030 * exp(-r * 0.75) * smoothstep(1.0, 0.6, abs(in_.uv.x)); return vec4((vec3(.86, .92, 1.0) * core * 70.0 + vec3(.42, .50, 1.0) * halo * 60.0) * in_.br, 0); }
void main() { color = bolt_fs(receiveBoltOut()); }
#pragma end
