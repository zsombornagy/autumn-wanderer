#!/usr/bin/env python3
"""Translates the Metal shaders in ../Shaders to GLSL ES 3.00 so both versions share one source.

It is a small typed compiler for the subset of Metal used here: GLSL has no implicit conversions,
so every expression carries its type and conversions are written out.
  kernels          -> fragment shaders (texture writes become render target outputs)
  constant Frame&  -> one std140 uniform block
  vertex buffers   -> attributes;  small constant float4* buffers -> one-row textures
  grass_cull       -> vertex shader for transform feedback
Usage: msl2glsl.py <Shaders dir> <out.js>"""
import json, os, re, sys

TOK = re.compile(r'\s+|//[^\n]*|/\*.*?\*/|(?P<num>0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.\d*|\.\d+|\d+)(?:[eE][+-]?\d+)?[fFuUhH]?)|(?P<id>[A-Za-z_]\w*)|(?P<op>::|<<=|>>=|\+\+|--|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%&|^]=|[-+*/%&|^~!<>=?:;,.(){}\[\]#])', re.S)
def lex(s):
    out, p = [], 0
    while p < len(s):
        m = TOK.match(s, p)
        if not m: raise SyntaxError('cannot read: ' + s[p:p + 60])
        p = m.end()
        if m.lastgroup: out.append(m.group())
    return out
isid = lambda t: bool(re.match(r'[A-Za-z_]', t))

# ---------------------------------------------------------------- preprocessor
def expand(toks, macros, hide=()):
    out, i = [], 0
    while i < len(toks):
        t = toks[i]
        if t in macros and t not in hide:
            params, body = macros[t]
            if params is None: out += expand(body, macros, hide + (t,)); i += 1; continue
            if i + 1 < len(toks) and toks[i + 1] == '(':
                args, cur, d, j = [], [], 0, i + 1
                while True:
                    x = toks[j]
                    if x == '(':
                        d += 1
                        if d > 1: cur.append(x)
                    elif x == ')':
                        d -= 1
                        if d == 0: args.append(cur); break
                        cur.append(x)
                    elif x == ',' and d == 1: args.append(cur); cur = []
                    else: cur.append(x)
                    j += 1
                args = [expand(a, macros, hide) for a in args]; m = dict(zip(params, args)); b = []
                for x in body: b += m[x] if x in m else [x]
                out += expand(b, macros, hide + (t,)); i = j + 1; continue
        out.append(t); i += 1
    return out
def preprocess(src):
    macros, out, run, on = {'__METAL_VERSION__': (None, [])}, [], [], [True]
    src = re.sub(r'/\*.*?\*/', ' ', src, flags=re.S)
    def flush():
        out.extend(expand(lex('\n'.join(run)), macros)); run.clear()
    for line in src.split('\n'):
        s = re.sub(r'//.*', '', line).strip()
        if s.startswith('#'):
            flush(); m = re.match(r'#\s*(\w+)\s*(.*)', s); d, rest = m.group(1), m.group(2).strip()
            if d == 'ifdef': on.append(on[-1] and rest in macros)
            elif d == 'ifndef': on.append(on[-1] and rest not in macros)
            elif d == 'else': on[-1] = on[-2] and not on[-1]
            elif d == 'endif': on.pop()
            elif on[-1] and d == 'define':
                m = re.match(r'(\w+)(\(([^)]*)\))?\s*(.*)', rest)
                macros[m.group(1)] = ([p.strip() for p in m.group(3).split(',')] if m.group(2) else None, lex(m.group(4)))
            elif on[-1] and d == 'undef': macros.pop(rest, None)
        elif on[-1]: run.append(line)
    flush(); return out

# ---------------------------------------------------------------- types
VEC = {f'{b}{n}': (b, n) for b in ('float', 'int', 'uint', 'bool') for n in (2, 3, 4)}
MAT = {'float2x2': 2, 'float3x3': 3, 'float4x4': 4}
SCALAR = {'float', 'int', 'uint', 'bool'}
TEX = {'texture2d': 'sampler2D', 'depth2d': 'sampler2D', 'texture2d_array': 'sampler2DArray', 'depth2d_array': 'sampler2DArray', 'texture3d': 'sampler3D'}
def el(t): return VEC[t][0] if t in VEC else t
def dim(t): return VEC[t][1] if t in VEC else 1
def mk(b, n): return b if n == 1 else f'{b}{n}'
def gl(t):
    if t in VEC: b, n = VEC[t]; return {'float': 'vec', 'int': 'ivec', 'uint': 'uvec', 'bool': 'bvec'}[b] + str(n)
    return f'mat{MAT[t]}' if t in MAT else t
RES = set('''in out inout flat smooth sample filter input output half fixed active common partition noise far near tan sin cos round sign step main texture
 varying attribute centroid layout patch resource double long short union enum class template this inline public static extern interface using namespace cast packed goto
 volatile superp sizeof asm hit distance length mix min max pow exp log dot cross floor fract abs mod any all not lowp mediump highp precision invariant buffer shared'''.split())
def nm(n): n = n.replace('__', '_'); return n + '_' if n in RES else n

class E:
    __slots__ = ('c', 't', 'lit', 'x')
    def __init__(s, c, t, lit=None, x=None): s.c, s.t, s.lit, s.x = c, t, lit, x
def conv(e, t):
    if e.t == t: return e.c
    if e.t in SCALAR and t in SCALAR:
        if e.lit is not None and t == 'float': return f'{e.lit}.0' if e.lit >= 0 else f'(-{-e.lit}.0)'
        if e.lit is not None and t == 'uint' and e.lit >= 0: return f'{e.lit}u'
        return f'{t}({e.c})'
    if e.t in SCALAR and t in VEC: return f'{gl(t)}({conv(e, el(t))})'
    if e.t in VEC and t in VEC and dim(e.t) == dim(t): return f'{gl(t)}({e.c})'
    raise TypeError(f'cannot convert {e.t} to {t}: {e.c[:80]}')
def rank(b): return {'bool': 0, 'int': 1, 'uint': 2, 'float': 3}[b]
def common(es, flt=False):
    b = max((el(e.t) for e in es), key=rank); b = 'float' if flt else ('int' if b == 'bool' else b)
    return mk(b, max(dim(e.t) for e in es))

# ---------------------------------------------------------------- parser
PREC = [('||',), ('&&',), ('|',), ('^',), ('&',), ('==', '!='), ('<', '>', '<=', '>='), ('<<', '>>'), ('+', '-'), ('*', '/', '%')]
QUAL = {'constant', 'device', 'thread', 'const', 'constexpr', 'static', 'inline', 'threadgroup'}
class Parser:
    def __init__(s, toks): s.t, s.p, s.structs, s.funcs, s.globals, s.samplers = toks, 0, {}, {}, {}, set()
    def pk(s, k=0): return s.t[s.p + k] if s.p + k < len(s.t) else ''
    def nx(s): s.p += 1; return s.t[s.p - 1]
    def eat(s, x):
        if s.pk() != x: raise SyntaxError(f'expected {x} got {s.pk()} near: ' + ' '.join(s.t[max(0, s.p - 12):s.p + 8]))
        s.p += 1
    def opt(s, x):
        if s.pk() == x: s.p += 1; return True
        return False
    def istype(s, t): return t in SCALAR or t in VEC or t in MAT or t in s.structs or t in TEX or t in ('unsigned', 'void', 'sampler', 'gradient2d', 'atomic_uint')
    def attr(s):
        a = None
        while s.pk() == '[' and s.pk(1) == '[':
            s.p += 2; d, b = 0, []
            while not (s.pk() == ']' and s.pk(1) == ']' and d == 0):
                x = s.nx(); d += (x == '(') - (x == ')'); b.append(x)
            s.p += 2; a = ''.join(b)
        return a
    def type(s):
        q = set()
        while s.pk() in QUAL: q.add(s.nx())
        t = s.nx(); t = 'uint' if t in ('unsigned', 'atomic_uint') else t
        if t in TEX:
            s.eat('<'); w = False
            while not s.opt('>'): w |= s.nx() == 'write'
            if w: q.add('write')
        while s.pk() in QUAL: q.add(s.nx())
        return t, q
    def top(s):
        while s.p < len(s.t):
            if s.opt(';'): continue
            if s.pk() in ('struct', 'typedef'):
                td = s.opt('typedef'); s.eat('struct'); n = None if s.pk() == '{' else s.nx(); s.eat('{'); ms = []
                while not s.opt('}'):
                    t, _ = s.type()
                    while True:
                        m = s.nx(); arr = None
                        if s.pk() == '[' and s.pk(1) != '[': s.p += 1; arr = int(s.nx()); s.eat(']')
                        ms.append((m, t, arr, s.attr()))
                        if not s.opt(','): break
                    s.eat(';')
                if td: n = s.nx()
                s.eat(';'); s.structs[n] = ms; continue
            stage = s.nx() if s.pk() in ('kernel', 'vertex', 'fragment') else None
            t, q = s.type()
            if t == 'sampler':
                s.samplers.add(s.nx())
                while not s.opt(';'): s.p += 1
                continue
            n = s.nx()
            if s.pk() == '(' and 'constant' not in q: s.func(stage, t, n)
            else:
                s.p -= 1
                for d in s.decl(t): s.globals[d[0]] = (t, d[1], d[2])
                s.eat(';')
    def func(s, stage, ret, n):
        s.eat('('); ps = []
        while not s.opt(')'):
            t, q = s.type(); ref = s.opt('&'); ptr = s.opt('*'); m = s.nx(); a = s.attr(); d = s.expr(1) if s.opt('=') else None
            ps.append(dict(t=t, q=q, ref=ref, ptr=ptr, n=m, a=a, d=d)); s.opt(',')
        s.funcs.setdefault(n, []).append(dict(n=n, stage=stage, ret=ret, ps=ps, body=s.block()))
    def decl(s, t):
        ds = []
        while True:
            s.opt('&'); n = s.nx(); arr = None; init = None
            if s.opt('['): arr = s.expr(); s.eat(']')
            if s.opt('='): init = s.init()
            elif s.pk() == '(': s.eat('('); init = ('ctor', s.args())
            ds.append((n, arr, init))
            if not s.opt(','): return ds
    def init(s):
        if s.opt('{'):
            xs = []
            while not s.opt('}'): xs.append(s.init()); s.opt(',')
            return ('list', xs)
        return s.expr(1)
    def args(s):
        xs = []
        while not s.opt(')'): xs.append(s.expr(1)); s.opt(',')
        return xs
    def block(s):
        s.eat('{'); b = []
        while not s.opt('}'): b.append(s.stmt())
        return ('block', b)
    def stmt(s):
        t = s.pk()
        if t == '{': return s.block()
        if s.opt(';'): return ('block', [])
        if s.opt('if'):
            s.eat('('); c = s.expr(); s.eat(')'); a = s.stmt(); return ('if', c, a, s.stmt() if s.opt('else') else None)
        if s.opt('for'):
            s.eat('('); i = None if s.pk() == ';' else s.simple(); s.eat(';'); c = None if s.pk() == ';' else s.expr(); s.eat(';'); u = None if s.pk() == ')' else s.expr(); s.eat(')'); return ('for', i, c, u, s.stmt())
        if s.opt('while'): s.eat('('); c = s.expr(); s.eat(')'); return ('for', None, c, None, s.stmt())
        if s.opt('switch'):
            s.eat('('); c = s.expr(); s.eat(')'); s.eat('{'); b = []
            while not s.opt('}'):
                if s.opt('case'): v = s.expr(); s.eat(':'); b.append(('case', v))
                elif s.opt('default'): s.eat(':'); b.append(('case', None))
                else: b.append(s.stmt())
            return ('switch', c, b)
        if s.opt('return'): e = None if s.pk() == ';' else s.expr(); s.eat(';'); return ('return', e)
        if t in ('break', 'continue'): s.p += 1; s.eat(';'); return ('raw', t)
        r = s.simple(); s.eat(';'); return r
    def simple(s):
        if s.pk() in QUAL or (s.istype(s.pk()) and (s.pk(1) == '&' or isid(s.pk(1)))):
            t, q = s.type(); return ('decl', t, 'const' in q and 'device' not in q, s.decl(t))
        return ('expr', s.expr())
    def expr(s, noComma=0):
        e = s.assign()
        while not noComma and s.opt(','): e = ('comma', e, s.assign())
        return e
    def assign(s):
        l = s.tern()
        if s.pk() in ('=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>='): o = s.nx(); return ('set', o, l, s.assign())
        return l
    def tern(s):
        c = s.bin(0)
        if s.opt('?'): a = s.assign(); s.eat(':'); return ('?', c, a, s.assign())
        return c
    def bin(s, l):
        if l == len(PREC): return s.un()
        a = s.bin(l + 1)
        while s.pk() in PREC[l]: o = s.nx(); a = ('bin', o, a, s.bin(l + 1))
        return a
    def un(s):
        if s.pk() in ('-', '+', '!', '~', '++', '--', '&', '*'): o = s.nx(); return ('un', o, s.un())
        if s.pk() == '(' and s.pk(1) == 'void' and s.pk(2) == ')': s.p += 3; return ('void', s.un())
        return s.post()
    def post(s):
        t = s.nx()
        if t == '(': e = s.expr(); s.eat(')')
        elif re.match(r'[\d.]', t): e = ('num', t)
        elif isid(t):
            if s.pk() == '::': s.p += 1; t = s.nx()
            e = ('id', t)
        else: raise SyntaxError(f'unexpected {t} near: ' + ' '.join(s.t[max(0, s.p - 14):s.p + 8]))
        while True:
            if s.opt('('): e = ('call', e, s.args())
            elif s.opt('['): i = s.expr(); s.eat(']'); e = ('idx', e, i)
            elif s.opt('.'): e = ('mem', e, s.nx())
            elif s.pk() in ('++', '--'): e = ('post', s.nx(), e)
            else: return e

# ---------------------------------------------------------------- code generation
CMP = {'<': 'lessThan', '>': 'greaterThan', '<=': 'lessThanEqual', '>=': 'greaterThanEqual', '==': 'equal', '!=': 'notEqual'}
SAME = {'abs', 'floor', 'ceil', 'fract', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'exp', 'log', 'exp2', 'log2', 'sqrt', 'pow', 'mix', 'min', 'max', 'clamp', 'smoothstep', 'step', 'sign', 'round', 'trunc', 'atan2', 'fmod', 'rsqrt', 'saturate', 'dfdx', 'dfdy', 'fwidth', 'powr'}
REN = {'atan2': 'atan', 'rsqrt': 'inversesqrt', 'dfdx': 'dFdx', 'dfdy': 'dFdy', 'fmod': 'fmodT', 'powr': 'pow'}
HELP = 'vec4 unpack4x8(uint v) { return vec4(v & 255u, (v >> 8) & 255u, (v >> 16) & 255u, v >> 24) / 255.0; }\n' + ''.join(f'{t} fmodT({t} a, {t} b) {{ return a - b * trunc(a / b); }}\n' for t in ('float', 'vec2', 'vec3'))
class Gen:
    def __init__(s, P): s.P = P
    def entry(s, f, vstruct=None):
        s.out, s.done, s.sc, s.texU, s.uni, s.att, s.deps = [], {}, [{}], [], [], [], set(); s.stage, s.f, s.ncol = f['stage'], f, 0; s.ubo = set(); s.decls = []; s.tf = f['n'] == 'grass_cull'
        s.cur = dict(samp={}); g = s.sc[0]; pre, call, loc = [], [], 0; ret = f['ret']; s.kw = {}
        for p in f['ps']:
            t, n, a = p['t'], p['n'], p['a'] or ''
            if 'stage_in' in a:
                s.need(t); pre.append(f'{t} {nm(n)};')
                for (m, mt, _, ma) in s.P.structs[t]:
                    if ma == 'position': pre.append(f'{nm(n)}.{nm(m)} = gl_FragCoord;')
                    else: s.decls.append(('flat ' if ma == 'flat' or el(mt) != 'float' else '') + f'in {gl(mt)} v_{m};'); pre.append(f'{nm(n)}.{nm(m)} = v_{m};')
                g[n] = (nm(n), t)
            elif 'vertex_id' in a: g[n] = ('uint(gl_VertexID)', 'uint')
            elif 'instance_id' in a: g[n] = ('uint(gl_InstanceID)', 'uint')
            elif 'front_facing' in a: g[n] = ('gl_FrontFacing', 'bool')
            elif 'thread_position_in_grid' in a:
                s.uni += [('U_outSize', 'int3', None)] + ([('U_slice', 'int', None)] if t == 'uint3' else [])
                if s.tf: g[n] = ('uvec2(gl_VertexID % U_outSize.x, gl_VertexID / U_outSize.x)', t)
                else: g[n] = ({'uint': 'uint(0)', 'uint2': 'uvec2(gl_FragCoord.xy)', 'uint3': 'uvec3(uvec2(gl_FragCoord.xy), uint(U_slice))'}[t], t)
            elif t in TEX:
                if 'write' in p['q']: g[n] = (f'o_{s.ncol}', 'write'); s.decls.append(f'layout(location = {s.ncol}) out vec4 o_{s.ncol};'); s.ncol += 1
                else: g[n] = ('U_' + n, t); s.texU.append((n, t)); s.cur['samp'][n] = set()
            elif p['ptr']:
                if s.tf: g[n] = (n, 'tfbuf'); continue
                if s.stage == 'kernel' and 'device' in p['q']: g[n] = ('U_' + n, ('rwbuf', t)); s.texU.append((n, 'buf')); s.decls.append('layout(location = 0) out vec4 o_0;'); s.ncol = 1
                elif s.stage == 'vertex' and not (t == 'float4' and 'constant' in p['q']):
                    ms = s.P.structs.get(t); flds = [(m, mt) for (m, mt, _, _) in ms] if ms else [('v', t)]; args = []
                    i = 0                                        # pack neighbouring floats into vec4 attributes
                    while i < len(flds):
                        b = flds[i][1]
                        if b == 'float':
                            k = 1
                            while k < 4 and i + k < len(flds) and flds[i + k][1] == 'float': k += 1
                            an = f'a{loc}'; s.att.append(dict(buf=n, loc=loc, n=k, int=False)); s.decls.append(f'layout(location = {loc}) in {gl(mk("float", k))} {an};'); args += [an if k == 1 else f'{an}.{"xyzw"[j]}' for j in range(k)]; i += k
                        else: an = f'a{loc}'; s.att.append(dict(buf=n, loc=loc, n=dim(b), int=el(b) != 'float')); s.decls.append(f'layout(location = {loc}) in {gl(b)} {an};'); args.append(an); i += 1
                        loc += 1
                    if ms: s.need(t); g[n] = (f'{t}({", ".join(args)})', ('vbuf', t))
                    else: g[n] = (args[0], ('vbuf', t))
                else: g[n] = ('U_' + n, ('buf', t)); s.texU.append((n, 'buf'))
            elif t in ('Frame', 'Skin'): s.block(t, n); g[n] = (n, t)
            else:
                if t in s.P.structs: s.need(t)
                s.uni.append(('U_' + n, t, None)); g[n] = ('U_' + n, t)
        s.sc.append({})
        if s.tf: s.decls += ['out vec4 tfA;', 'out vec4 tfB;']
        s.retT = 'void' if s.stage == 'kernel' else ret; body = s.st(f['body'], 0); s.sc.pop()
        if ret in s.P.structs: s.need(ret)
        main = []
        if s.stage == 'kernel': main = [f'void main() {{ {"gl_Position = vec4(0); tfA = vec4(0); tfB = vec4(0);" if s.tf else ""}', body, '}']
        else:
            sig = ', '.join(f'{p["t"]} {nm(p["n"])}' for p in f['ps'] if 'stage_in' in (p['a'] or '')); arg = ', '.join(nm(p['n']) for p in f['ps'] if 'stage_in' in (p['a'] or ''))
            main = [f'{gl(ret)} entry({sig})', body, 'void main() {', *pre]
            if ret == 'void': main.append(f'entry({arg});')
            else:
                main.append(f'{gl(ret)} r_ = entry({arg});')
                if s.stage == 'vertex':
                    for (m, mt, _, ma) in s.P.structs[ret]:
                        if ma == 'position': main.append(f'gl_Position = r_.{nm(m)}; gl_Position.y = -gl_Position.y;' + (' gl_Position.z = clamp(gl_Position.z, 0.0, 1.0);' if f['n'].startswith('sh_') else '') + '\n#ifdef NO_CLIP_CONTROL\ngl_Position.z = 2.0 * gl_Position.z - gl_Position.w;\n#endif')
                        else: s.decls.append(('flat ' if ma == 'flat' or el(mt) != 'float' else '') + f'out {gl(mt)} v_{m};'); main.append(f'v_{m} = r_.{nm(m)};')
                elif ret in s.P.structs:
                    for (m, mt, _, ma) in s.P.structs[ret]: k = re.search(r'\d+', ma).group(); s.decls.append(f'layout(location = {k}) out {gl(mt)} o_{k};'); main.append(f'o_{k} = r_.{nm(m)};')
                else: s.decls.append('layout(location = 0) out vec4 o_0;'); main.append('o_0 = r_;')
            main.append('}')
        us, tex = [], []
        for (n, t, _) in s.uni: us.append(f'uniform {gl(t)} {n};')
        for (n, t) in s.texU:
            us.append(f'uniform highp {"sampler2D" if t == "buf" else TEX[t]} U_{n};'); sm = s.cur['samp'].get(n, set()); tex.append(dict(name=n, kind=t, samplers=sorted(sm)))
            if t == 'depth2d_array': us.append(f'uniform highp sampler2DArrayShadow U_{n}_c;')
        src = '#version 300 es\nprecision highp float; precision highp int;\n' + '\n'.join(x[1] for x in s.out if x[0] == 'struct') + '\n' + '\n'.join(s.decls + us) + '\n' + HELP + '\n'.join(x[1] for x in s.out if x[0] != 'struct') + '\n' + '\n'.join(main)
        return dict(stage='vertex' if s.stage == 'vertex' or s.tf else 'fragment', kernel=s.stage == 'kernel', src=src, textures=tex, uniforms=[(n, t) for n, t, _ in s.uni], attribs=s.att, blocks=sorted(s.ubo), outputs=s.ncol)
    def block(s, t, n):
        if t in s.ubo: return
        s.ubo.add(t); s.out.append(('struct', f'layout(std140) uniform {t}Block {{ ' + ' '.join(f'{gl(mt)} {nm(m)}{f"[{a}]" if a else ""};' for (m, mt, a, _) in s.P.structs[t]) + f' }} {n};'))
    def need(s, t):
        if t in s.done or t not in s.P.structs: return
        s.done[t] = 1
        for (_, mt, _, _) in s.P.structs[t]: s.need(mt)
        s.out.append(('struct', f'struct {t} {{ ' + ' '.join(f'{gl(mt)} {nm(m)}{f"[{a}]" if a else ""};' for (m, mt, a, _) in s.P.structs[t]) + ' };'))
    def glob(s, n):
        if n in s.done: return
        s.done[n] = 1; t, arr, init = s.P.globals[n]; s.sc, keep = [{}], s.sc; c = s.initc(init, t, arr); s.sc = keep; s.out.append(('const', f'const {gl(t)} {nm(n)}{"[]" if arr else ""} = {c};'))
    def initc(s, init, t, arr):
        if init[0] == 'list':
            if arr is not None: return f'{gl(t)}[{len(init[1])}]({", ".join(s.initc(x, t, None) for x in init[1])})'
            return f'{gl(t)}({", ".join(s.ex(x).c for x in init[1])})'
        return conv(s.ex(init), t)
    # user functions are emitted on first use; Frame arguments disappear because the block is global
    def fn(s, f):
        k = id(f)
        if k in s.done: return s.done[k]
        keep = s.sc, s.cur, s.retT; s.sc, s.cur, s.retT = [{}], dict(samp={}), f['ret']; ps = []
        s.need(f['ret'])
        for p in f['ps']:
            t, n = p['t'], p['n']
            if t in ('Frame', 'Skin'): s.block(t, n); s.sc[0][n] = (n, t)
            elif t in TEX:
                ps.append(f'highp {TEX[t]} {nm(n)}'); s.sc[0][n] = (nm(n), t); s.cur['samp'][n] = set()
                if t == 'depth2d_array': ps.append(f'highp sampler2DArrayShadow {nm(n)}_c')
            elif p['ptr']: ps.append(f'highp sampler2D {nm(n)}'); s.sc[0][n] = (nm(n), ('buf', t))
            else: s.need(t); ps.append(('inout ' if p['ref'] and 'thread' in p['q'] else '') + f'{gl(t)} {nm(n)}'); s.sc[0][n] = (nm(n), t)
        s.sc.append({}); b = s.st(f['body'], 0); info = dict(samp=s.cur['samp']); s.sc, s.cur, s.retT = keep; s.done[k] = info
        s.out.append(('fn', f'{gl(f["ret"])} {nm(f["n"])}({", ".join(ps)}) {b}')); return info
    def look(s, n):
        for d in reversed(s.sc):
            if n in d: return d[n]
        if n in s.P.globals: s.glob(n); t, arr, _ = s.P.globals[n]; return (nm(n), ('arr', t) if arr else t)
        if n in ('true', 'false'): return (n, 'bool')
        raise NameError(n)
    def cond(s, x): return conv(s.ex(x), 'bool')
    def st(s, x, d):
        k = x[0]
        if k == 'block': s.sc.append({}); r = '{\n' + '\n'.join(s.st(y, d + 1) for y in x[1]) + '\n}'; s.sc.pop(); return r
        if k == 'raw': return x[1] + ';'
        if k == 'decl': return s.dcl(x)
        if k == 'expr': return s.ex(x[1]).c + ';' if x[1][0] != 'void' else ''
        if k == 'if': return f'if ({s.cond(x[1])}) {s.scoped(x[2], d)}' + (f' else {s.scoped(x[3], d)}' if x[3] else '')
        if k == 'for':
            s.sc.append({}); i = s.st(x[1], d) if x[1] else ';'; c = s.cond(x[2]) if x[2] else ''; u = s.ex(x[3]).c if x[3] else ''; b = s.scoped(x[4], d); s.sc.pop(); return f'for ({i} {c}; {u}) {b}'
        if k == 'switch':
            e = s.ex(x[1]); s.sc.append({}); b = []
            for y in x[2]: b.append(('default:' if y[1] is None else f'case {conv(s.ex(y[1]), e.t)}:') if y[0] == 'case' else s.st(y, d))
            s.sc.pop(); return f'switch ({e.c}) {{\n' + '\n'.join(b) + '\n}'
        if k == 'return':
            if x[1] is None: return 'return;'
            return f'return {conv(s.ex(x[1]), s.retT)};'
        raise SyntaxError(k)
    def scoped(s, x, d): return s.st(x if x[0] == 'block' else ('block', [x]), d)
    def dcl(s, x):
        _, t, cst, ds = x; r = []; s.need(t)
        for (n, arr, init) in ds:
            if t == 'gradient2d': a = [s.ex(q).c for q in init[1]]; r.append(f'vec2 {n}_x = {a[0]}, {n}_y = {a[1]};'); s.sc[-1][n] = (n, 'gradient2d'); continue
            c = None if init is None else s.initc(init, t, arr); sz = '' if arr is None else f'[{s.ex(arr).c}]'
            s.sc[-1][n] = (nm(n), ('arr', t) if arr else t); r.append(f'{gl(t)} {nm(n)}{sz}' + (f' = {c}' if c else '') + ';')
        if len(ds) > 1 and t != 'gradient2d': return f'{gl(t)} ' + ', '.join(y[len(gl(t)) + 1:-1] for y in r) + ';'
        return ' '.join(r)
    # ------------ expressions
    def ex(s, x):
        k = x[0]
        if k == 'num':
            n = x[1]
            if n[:2].lower() == '0x': u = n[-1] in 'uU'; v = int(n.rstrip('uU'), 16); return E(f'{v}u', 'uint') if u else E(str(v), 'int', v)
            if n[-1] in 'uU': return E(n, 'uint')
            if re.fullmatch(r'\d+', n): return E(n, 'int', int(n))
            n = n.rstrip('fFhH'); return E(n if '.' in n or 'e' in n.lower() else n + '.0', 'float')
        if k == 'id': c, t = s.look(x[1]); return E(c, t, x=x[1])
        if k == 'comma': a, b = s.ex(x[1]), s.ex(x[2]); return E(f'{a.c}, {b.c}', b.t)
        if k == '?':
            c, a, b = s.cond(x[1]), s.ex(x[2]), s.ex(x[3]); t = a.t if a.t == b.t else common([a, b]); return E(f'({c} ? {conv(a, t)} : {conv(b, t)})', t)
        if k == 'un':
            o, a = x[1], s.ex(x[2])
            if o == '!': return E(f'(!{conv(a, "bool")})', 'bool')
            if o in ('++', '--'): return E(f'{o}{a.c}', a.t)
            if o == '-' and a.lit is not None: return E(f'(-{a.lit})', 'int', -a.lit)
            return E(f'({o}{a.c})', a.t)
        if k == 'post': a = s.ex(x[2]); return E(f'{a.c}{x[1]}', a.t)
        if k == 'bin': return s.binop(x[1], s.ex(x[2]), s.ex(x[3]))
        if k == 'set': return s.setop(x)
        if k == 'mem':
            a = s.ex(x[1]); m = x[2]
            if a.t in s.P.structs:
                for (n, t, arr, _) in s.P.structs[a.t]:
                    if n == m: return E(f'{a.c}.{nm(m)}', ('arr', t) if arr else t)
                raise NameError(f'{a.t}.{m}')
            if a.t in SCALAR: return E(a.c, a.t)
            return E(f'{a.c}.{m}', mk(el(a.t), len(m)))
        if k == 'idx':
            a, i = s.ex(x[1]), s.ex(x[2])
            if isinstance(a.t, tuple):
                kind, t = a.t
                if kind == 'arr': return E(f'{a.c}[{i.c}]', t)
                if kind == 'vbuf': return E(a.c, t)
                return E(f'texelFetch({a.c}, ivec2({conv(i, "int")}, 0), 0)' + ('.x' if t == 'float' else ''), t)
            if a.t in MAT: return E(f'{a.c}[{i.c}]', f'float{MAT[a.t]}')
            return E(f'{a.c}[{i.c}]', el(a.t))
        if k == 'call': return s.call(x)
        raise SyntaxError(k)
    def binop(s, o, a, b):
        if o in ('&&', '||'): return E(f'({conv(a, "bool")} {o} {conv(b, "bool")})', 'bool')
        if a.t in MAT or b.t in MAT:
            if a.t in MAT and b.t in MAT: t = a.t
            elif a.t in VEC or b.t in VEC: t = b.t if b.t in VEC else a.t
            else: t = a.t if a.t in MAT else b.t; a, b = (a, E(conv(b, 'float'), 'float')) if a.t in MAT else (E(conv(a, 'float'), 'float'), b)
            return E(f'({a.c} {o} {b.c})', t)
        if o in ('<<', '>>'): return E(f'({a.c} {o} {b.c})', a.t)
        t = common([a, b]); n = dim(t)
        if o in CMP:
            if a.t == b.t == 'bool': return E(f'({a.c} {o} {b.c})', 'bool')
            return E(f'({conv(a, t)} {o} {conv(b, t)})', 'bool') if n == 1 else E(f'{CMP[o]}({conv(a, t)}, {conv(b, t)})', f'bool{n}')
        c = lambda e: conv(e, mk(el(t), dim(e.t)))
        if a.lit is not None and b.lit is not None and o in '+-*': v = {'+': a.lit + b.lit, '-': a.lit - b.lit, '*': a.lit * b.lit}[o]; return E(f'({v})', 'int', v)
        return E(f'({c(a)} {o} {c(b)})', t)
    def setop(s, x):
        _, o, l, r = x
        if l[0] == 'idx' and l[1][0] == 'id':
            c, t = s.look(l[1][1])
            if t == 'tfbuf': b = s.ex(r); return E(f'tfA = {b.c}.a, tfB = {b.c}.b', 'float4')
            if isinstance(t, tuple) and t[0] == 'rwbuf': i, v = s.ex(l[2]), s.ex(r); v4 = conv(v, t[1]); v4 = f'vec4({v4}, 0, 0, 1)' if t[1] == 'float' else v4; return E(f'o_0 = (int(gl_FragCoord.x) == {conv(i, "int")}) ? {v4} : o_0', 'float4')
        a, b = s.ex(l), s.ex(r)
        if o == '=' : return E(f'{a.c} = {conv(b, a.t)}', a.t)
        if o in ('<<=', '>>=') or b.t in MAT: return E(f'{a.c} {o} {b.c}', a.t)
        return E(f'{a.c} {o} {conv(b, mk(el(a.t), dim(b.t)) if a.t not in MAT else "float")}', a.t)
    def tex(s, T, m, args):
        t = T.t; arr = t in ('texture2d_array', 'depth2d_array'); dep = t.startswith('depth'); rt = 'float' if dep else 'float4'; z = '.x' if dep else ''
        if m in ('get_width', 'get_height'): return E(f'uint(textureSize({T.c}, 0).{"x" if m == "get_width" else "y"})', 'uint')
        if m == 'read':
            a = [s.ex(q) for q in args]; co = f'ivec3({a[0].c}, {a[1].c})' if arr else f'{"ivec3" if t == "texture3d" else "ivec2"}({a[0].c})'; lod = a[2 if arr else 1].c if len(a) > (2 if arr else 1) else '0'; return E(f'texelFetch({T.c}, {co}, int({lod})){z}', rt)
        smp, rest = args[0][1], args[1:]; opt = None
        if rest and rest[-1][0] == 'call' and rest[-1][1] == ('id', 'level'): opt = ('lod', conv(s.ex(rest[-1][2][0]), 'float')); rest = rest[:-1]
        elif rest and rest[-1][0] == 'id' and s.look(rest[-1][1])[1] == 'gradient2d': opt = ('grad', rest[-1][1]); rest = rest[:-1]
        a = [s.ex(q) for q in rest]; uv = conv(a[0], 'float3' if t == 'texture3d' else 'float2')
        if m == 'sample_compare': return E(f'texture({T.c}_c, vec4({uv}, {conv(a[1], "float")}, {conv(a[2], "float")}))', 'float')
        s.cur['samp'].setdefault(T.x, set()).add(smp); co = f'vec3({uv}, {conv(a[1], "float")})' if arr else uv
        if opt and opt[0] == 'lod': return E(f'textureLod({T.c}, {co}, {opt[1]}){z}', rt)
        if opt: return E(f'textureGrad({T.c}, {co}, {opt[1]}_x, {opt[1]}_y){z}', rt)
        return E(f'texture({T.c}, {co}){z}', rt)
    def call(s, x):
        _, f, args = x
        if f[0] == 'mem':
            T = s.ex(f[1]); m = f[2]
            if T.t == 'write':
                if m == 'write': return E(f'{T.c} = {conv(s.ex(args[0]), "float4")}', 'float4')
                return E(f'uint(U_outSize.{"x" if m == "get_width" else "y"})', 'uint')
            return s.tex(T, m, args)
        n = f[1]
        if n == 'atomic_fetch_add_explicit': return E('0u', 'uint')
        if n == 'discard_fragment': return E('discard', 'void')
        if n in SCALAR or n in VEC or n in MAT:
            a = [s.ex(q) for q in args]
            if len(a) == 1 and (n in SCALAR or n in VEC): return E(conv(a[0], n), n) if a[0].t in SCALAR or dim(a[0].t) == dim(n) else E(f'{gl(n)}({a[0].c})', n)
            return E(f'{gl(n)}({", ".join(conv(q, mk(el(n) if n in VEC else "float", dim(q.t))) for q in a)})', n)
        if n in s.P.funcs: return s.user(n, args)
        a = [s.ex(q) for q in args]
        if n in SAME:
            ints = n in ('min', 'max', 'clamp', 'abs', 'sign') and all(el(q.t) != 'float' for q in a); t = common(a, not ints); c = [conv(q, t) for q in a]
            if n == 'saturate': return E(f'clamp({c[0]}, 0.0, 1.0)', t)
            return E(f'{REN.get(n, n)}({", ".join(c)})', t)
        if n in ('dot', 'distance', 'cross', 'reflect', 'length', 'normalize', 'length_squared'):
            t = common(a, True); c = [conv(q, t) for q in a]
            if n == 'length_squared': return E(f'dot({c[0]}, {c[0]})', 'float')
            return E(f'{n}({", ".join(c)})', t if n in ('cross', 'reflect', 'normalize') else 'float')
        if n in ('any', 'all'): return E(f'{n}({a[0].c})', 'bool') if a[0].t in VEC else E(a[0].c, 'bool')
        if n == 'select': t = common(a[:2]); return E(f'mix({conv(a[0], t)}, {conv(a[1], t)}, {a[2].c})', t)
        if n == 'unpack_unorm4x8_to_float': return E(f'unpack4x8({a[0].c})', 'float4')
        raise NameError('function ' + n)
    def user(s, n, args):
        a = [s.ex(q) for q in args]; best = None
        for f in s.P.funcs[n]:
            ps = f['ps']
            if len(a) > len(ps) or any(p['d'] is None for p in ps[len(a):]): continue
            sc = sum(0 if q.t == p['t'] else (1 if not isinstance(q.t, tuple) and dim(q.t) == dim(p['t']) else 5) for q, p in zip(a, ps) if p['t'] not in TEX and not p['ptr'])
            if best is None or sc < best[0]: best = (sc, f)
        f = best[1]; info = s.fn(f); c = []
        for i, p in enumerate(f['ps']):
            if p['t'] in ('Frame', 'Skin'): continue
            if i >= len(a): c.append(conv(s.ex(p['d']), p['t'])); continue
            q = a[i]
            if p['t'] in TEX:
                c.append(q.c); s.cur['samp'].setdefault(q.x, set()).update(info['samp'].get(p['n'], ()))
                if p['t'] == 'depth2d_array': c.append(q.c + '_c')
            elif p['ptr']: c.append(q.c)
            else: c.append(conv(q, p['t']))
        return E(f'{nm(n)}({", ".join(c)})', f['ret'])

# ---------------------------------------------------------------- driver
SKIP = {'froxel_integrate', 'grass_args', 'grass_reset'}       # replaced by blending and by drawing without indirect arguments
def load(d):
    src = open(os.path.join(d, 'ShaderTypes.h')).read()
    for f in sorted(os.listdir(d)):
        if f.endswith('.metal'): src += '\n' + open(os.path.join(d, f)).read()
    # the only statement expression in the sources
    a = 'inline float gnoise(float2 p, float2 per, float seed) {'; i = src.index('#define GRAD(o)'); j = src.index('\n', i)
    src = src[:i] + '#define GRAD(o) gradAt(i + o, f - o, per, seed)' + src[j:]
    return src.replace(a, 'inline float gradAt(float2 i, float2 f, float2 per, float seed) { float2 c = wrapc(i, per) + seed * 17.13f; float a = hash12(c) * 6.2831853f; return dot(float2(cos(a), sin(a)), f); }\n' + a)
def main():
    P = Parser(preprocess(load(sys.argv[1]))); P.top(); G = Gen(P); out, bad = {}, 0
    for n, fs in P.funcs.items():
        for f in fs:
            if not f['stage'] or n in SKIP: continue
            try: out[n] = G.entry(f)
            except Exception as e: bad += 1; print(f'{n}: {type(e).__name__}: {e}')
    layouts = {k: [(m, t, a) for (m, t, a, _) in v] for k, v in P.structs.items() if k in ('Frame', 'Skin')}
    open(sys.argv[2], 'w').write('// generated by tools/msl2glsl.py, do not edit\nexport const layouts = ' + json.dumps(layouts) + ';\nexport const shaders = ' + json.dumps(out, indent=0) + ';\n')
    multi = [(n, t['name'], t['samplers']) for n, o in out.items() for t in o['textures'] if len(t['samplers']) > 1]
    print(f'{len(out)} translated, {bad} failed, {os.path.getsize(sys.argv[2]) // 1024} KB'); [print('two samplers:', *m) for m in multi]; sys.exit(bad > 0)
main()
