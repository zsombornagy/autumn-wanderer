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
// Puts rain and snow on any g-buffer surface. N: shading normal, G: geometric normal, porous: how much water darkens it, cover: local snow multiplier
void weatherSurface(inout vec3 alb, inout float rough, inout vec3 N, inout float transl, vec3 wp, vec3 G, float porous, float cover, sampler2D noise) {
    float sc = u.weather.z * cover, wet = u.weather.w; if (sc < 0.004 && wet < 0.004) return; float k = 0.0;
    if (sc > 0.004) {
        float n = texture(noise, wp.xz / 2.9 + wp.y * 0.11).x * 0.6 + texture(noise, wp.xz / 0.62 + wp.y * 0.3).w * 0.4; float up = G.y * 0.72 + N.y * 0.28; float lo = mix(1.12, 0.22, sqrt(saturate(sc)));
        k = smoothstep(lo, lo + 0.20, up + (n - 0.5) * 0.55); float sp = texture(noise, wp.xz / 0.19).w;
        alb = mix(alb, vec3(.80, .85, .92) * (0.92 + 0.10 * n), k); rough = mix(rough, 0.55 - 0.2 * smoothstep(.62, .8, sp), k); N = normalize(mix(N, normalize(G + vec3(0, .25, 0) + vec3(n - .5, 0, sp - .5) * 0.10), k * 0.85)); transl = mix(transl, 0.12, k);
    }
    float w = wet * (1.0 - k); alb *= mix(1.0, 0.58, w * porous); rough = mix(rough, max(rough * 0.42, 0.12 + 0.10 * porous), w * saturate(0.55 + 0.55 * G.y) * 0.9);
}

// ================================================================ falling rain and snow (stateless particles wrapped around the camera)
struct PrecOut { vec4 pos; vec2 uv; vec4 col; float z; float soft; };
// p: x count split, y kind 0 rain 1 snow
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
    vec4 h = hashCell(ivec2(iid, 21), 601u), h2 = hashCell(ivec2(iid, 22), 602u); bool snow = U_p.y > 0.5; float t = u.camPos.w;
    float S = float(iid) < U_p.x ? 20.0 : 60.0; vec3 box = vec3(S, S * 0.5, S); vec3 off = snow ? u.snowOff.xyz : u.rainOff.xyz; float amount = snow ? u.weather.y : u.weather.x;
    vec3 w = h.xyz * box + off; if (snow) w += vec3(sin(t * (0.7 + h2.x) + h.x * 50.0), 0.35 * sin(t * 1.3 + h.y * 40.0), cos(t * (0.6 + h2.y) + h.z * 45.0)) * (0.25 + 0.45 * h2.z);
    vec3 c = u.camPos.xyz + u.camFwd.xyz * S * 0.42; w = c + (fract((w - c) / box + 0.5) - 0.5) * box;
    vec4 cp = u.viewProjNJ * vec4(w, 1); float z = cp.w; PrecOut o; o.uv = q; o.z = z; o.soft = float(snow ? 1 : 0); o.col = vec4(0); o.pos = vec4(0, 0, -1, 1); if (z < 0.35 || h2.w > amount) return o;
    vec3 V = normalize(w - u.camPos.xyz); float px = 2.0 * length(u.camUp.xyz) * u.outSize.w * z; float a; vec3 ax, ay;
    if (snow) { float r = 0.0060 + 0.0080 * h2.x * h2.x; float blur = 0.010 * saturate(1.6 - z) * 1.2; float R = max(r + blur, px * 1.15); a = min(1.0, r / R * 1.25) * 0.95; ax = normalize(u.camRight.xyz) * R; ay = normalize(u.camUp.xyz) * R; }
    else { vec3 v = normalize(vec3(u.wind.x * u.weather2.z * 0.85, -9.5, u.wind.y * u.weather2.z * 0.85)); float len = 0.09 + 0.10 * h2.x + 0.004 * z; float r = 0.0009 + 0.0009 * h2.y * h2.y, R = max(r, px * 0.60); a = min(1.0, r / R) * 0.55; ay = v * len; ax = normalize(cross(v, V)) * R; }
    w += ax * q.x + ay * q.y; o.pos = u.viewProjNJ * vec4(w, 1);
    a *= smoothstep(0.35, 0.9, z) * smoothstep(S * 0.95, S * 0.6, z) * (S > 30.0 ? smoothstep(6.0, 11.0, z) : 1.0);
    vec3 amb = shIrradiance(U_sh, vec3(0, 1, 0)) / PI, hz = shIrradiance(U_sh, -V) / PI; float fwd = hg(dot(V, u.sunDir.xyz), snow ? 0.45 : 0.75); vec3 c3 = snow ? (amb * 0.9 + hz * 0.6) * 1.25 + u.sunColor.rgb * (fwd + 0.05) * 0.5 : (amb * 0.8 + hz * 0.4) * 1.25 + u.sunColor.rgb * fwd * 1.1;
    c3 += u.flashCol.rgb * 0.16; for (uint i = 0u; i < u.counts.x; i++) { vec3 l = u.lightPos[i].xyz - w; float d2 = dot(l, l), r = u.lightPos[i].w; if (d2 < r * r) c3 += u.lightCol[i].rgb * sq(saturate(1.0 - d2 / (r * r))) / (d2 + 0.3) * (snow ? 0.22 : 0.16); }
    o.col = vec4(c3, a); return o;
}
void main() { sendPrecOut(precip_vs()); }
#pragma end
#pragma fragment precip_fs
layout(location = 0) out vec4 color;
uniform sampler2D U_D;  // sNear
vec4 precip_fs(PrecOut in_) {
    float sd = linDepth(textureLod(U_D, in_.pos.xy * u.outSize.zw, 0.0).x); if (sd < in_.z) discard;
    float f = in_.soft > 0.5 ? smoothstep(1.0, 0.25, length(in_.uv)) : (1.0 - in_.uv.x * in_.uv.x) * smoothstep(1.0, 0.2, abs(in_.uv.y)); float a = in_.col.a * f * saturate((sd - in_.z) * 4.0); return vec4(in_.col.rgb * a, a);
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
    float age = in_.soft, x = in_.uv.x, y = in_.uv.y, a = 0.0; for (int i = 0; i < 4; i++) { float vx = (float(i) - 1.5) * 0.55; vec2 p = vec2(vx * (0.4 + age), (0.25 + 0.55 * (float(i == 1 || i == 2))) * 4.0 * age * (1.0 - age) + 0.06); a = max(a, smoothstep(0.17, 0.05, length(vec2(x, y) - p))); }
    a = max(a, 0.5 * smoothstep(0.10, 0.02, abs(y - 0.05)) * smoothstep(1.0, 0.4, abs(x))); a *= in_.col.a; return vec4(in_.col.rgb * a, a);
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

// ================================================================ the sword's trail
struct TrailOut { vec4 pos; float a; float z; };
// TrailOut: from the vertex to the fragment shader
VARYING float TrailOut_a;
VARYING float TrailOut_z;
#ifdef VERTEX_SHADER
void sendTrailOut(TrailOut o) { place(o.pos); TrailOut_a = o.a; TrailOut_z = o.z; }
#else
TrailOut receiveTrailOut() { TrailOut o; o.pos = gl_FragCoord; o.a = TrailOut_a; o.z = TrailOut_z; return o; }
#endif
#pragma vertex trail_vs
layout(location = 0) in vec4 point;     // position, how strong (0 at the base, the fade at the tip)
TrailOut trail_vs() { TrailOut o; o.pos = u.viewProj * vec4(point.xyz, 1); o.a = point.w; o.z = dot(point.xyz - u.camPos.xyz, u.camFwd.xyz); return o; }
void main() { sendTrailOut(trail_vs()); }
#pragma end
#pragma fragment trail_fs
layout(location = 0) out vec4 color;
uniform sampler2D U_ex;
uniform sampler2D U_D;  // sNear
// a pale streak about as bright as white paper on screen, whatever the exposure; strongest at the tip. Behind something it fades:
// half as strong just behind (the wanderer's own body, seen from behind), gone a metre further
vec4 trail_fs(TrailOut in_) { float behind = in_.z - linDepth(texelFetch(U_D, ivec2(in_.pos.xy), 0).x), a = in_.a * in_.a * 0.8 * (behind <= 0.0 ? 1.0 : 0.55 * (1.0 - smoothstep(0.3, 1.2, behind))), ex = max(texelFetch(U_ex, ivec2(0), 0).x * u.params.z, 1e-4); return vec4(vec3(1.0, 0.97, 0.92) * 0.75 / ex * a, a); }
void main() { color = trail_fs(receiveTrailOut()); }
#pragma end
