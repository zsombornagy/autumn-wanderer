// Builds WebGL programs from the GLSL files in src/shaders. Each file holds shared code (functions, structs, constants) and entry points,
// each between "#pragma kernel|vertex|fragment <name>" and "#pragma end". A program gets the shared code its entry point uses,
// in the order of the files, so that a file can use everything before it
import common from '../shaders/common.glsl';
import worldgen from '../shaders/worldgen.glsl';
import atmosphere from '../shaders/atmosphere.glsl';
import weather from '../shaders/weather.glsl';
import terrain from '../shaders/terrain.glsl';
import grass from '../shaders/grass.glsl';
import meshes from '../shaders/meshes.glsl';
import trees from '../shaders/trees.glsl';
import lighting from '../shaders/lighting.glsl';
import water from '../shaders/water.glsl';
import post from '../shaders/post.glsl';

/** A texture an entry point reads: uniform U_<name>, through the sampler named in its comment (none: nearest). depthArray: also read with depth comparison, through U_<name>_c */
export interface ShaderTexture {
  name: string;
  sampler?: string;
  depthArray: boolean;
}
/** kernel: a former compute shader, drawn as a full-screen pass that writes its render targets */
export interface Shader {
  stage: 'kernel' | 'vertex' | 'fragment';
  src: string;
  textures: ShaderTexture[];
}
export type Defines = Record<string, string | number | boolean>;

/** always: #if, #ifndef, #endif and the like, which keep their place */
interface Item {
  text: string;
  names: string[];
  refs: string[];
  always?: boolean;
}
const KEEP = new Set([
  'if',
  'else',
  'for',
  'while',
  'return',
  'break',
  'continue',
  'discard',
  'const',
  'in',
  'out',
  'inout',
  'struct',
  'uniform',
  'layout',
  'define',
]);
/** a declaration of built-in type, up to its end: "vec3 a = f(x, y), b" declares a and b */
const DECL = /\b(?:float|int|uint|bool|[iub]?vec[234]|mat[234])\s+(\w+)([^;{}]*)/g;
const unnest = (s: string) => {
  for (let t; (t = s.replace(/\([^()]*\)|\[[^[\]]*\]/g, '')) !== s;) s = t;
  return s;
};
/** The names a piece of code refers to, without the variables it declares itself (a local u is not the uniform block u) */
const words = (s: string) => {
  const own = new Set<string>();
  for (const [, first, rest] of s.matchAll(DECL)) {
    own.add(first);
    for (const m of unnest(rest).matchAll(/,\s*(\w+)/g)) own.add(m[1]);
  }
  return [...new Set(s.match(/\b[A-Za-z_]\w*/g) ?? [])].filter(w => !KEEP.has(w) && !own.has(w));
};
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/** Splits shared code into top-level pieces: preprocessor lines, functions, structs, declarations */
function split(code: string): Item[] {
  const out: Item[] = [];
  let i = 0;
  while (i < code.length) {
    while (i < code.length && /\s/.test(code[i])) i++;
    if (i >= code.length) break;
    let j = i;
    if (code[i] === '#') {
      j = code.indexOf('\n', i);
      if (j < 0) j = code.length;
    } else {
      let depth = 0;
      for (; j < code.length; j++) {
        const c = code[j];
        if (c === '{' || c === '(') depth++;
        else if (c === '}' || c === ')') {
          depth--;
          // a function ends with its body; a struct, block or array declaration ends with ';'
          if (
            c === '}' &&
            depth === 0 &&
            !/^\s*(struct|layout|const|uniform)\b/.test(code.slice(i, j)) &&
            !/=/.test(code.slice(i, code.indexOf('{', i)))
          ) {
            j++;
            break;
          }
        } else if (c === ';' && depth === 0) {
          j++;
          break;
        }
      }
    }
    const text = code.slice(i, j),
      head = text.split(/[({=;]/)[0];
    let names: string[];
    if (text.startsWith('#')) names = [text.match(/^#\s*define\s+(\w+)/)?.[1] ?? ''];
    else if (/^\s*struct\b/.test(text)) names = [text.match(/struct\s+(\w+)/)![1]];
    else if (/\buniform\b[^;]*\{/.test(text)) names = [text.match(/uniform\s+(\w+)/)![1], text.match(/\}\s*(\w+)\s*;\s*$/)![1]];
    else if (text.trimEnd().endsWith('}')) names = [head.trim().split(/\s+/).pop()!];
    else
      names = text
        .replace(/layout\([^)]*\)|\[[^\]]*\]/g, '')
        .split(/,(?![^(]*\))/)
        .map(d => d.split('=')[0].match(/(\w+)\s*;?\s*$/)?.[1] ?? '');
    out.push({ text, names: names.filter(Boolean), refs: words(text), always: /^#\s*(if|ifdef|ifndef|else|elif|endif)\b/.test(text) });
    i = j;
  }
  return out;
}

/** The textures an entry point declares, with the sampler named in the comment after each: "uniform sampler2D U_H;  // sLin" */
function readTextures(text: string) {
  const textures: ShaderTexture[] = [];
  for (const [, type, n, sampler] of text.matchAll(/uniform\s+(sampler\w+)\s+U_(\w+)\s*;[ \t]*(?:\/\/\s*(s[A-Z]\w*))?/g)) {
    if (type === 'sampler2DArrayShadow') {
      const t = textures.find(t => t.name + '_c' === n);
      if (t) t.depthArray = true;
      continue;
    }
    textures.push({ name: n, sampler, depthArray: false });
  }
  return textures;
}
const library: Item[] = [],
  entries = new Map<string, { stage: Shader['stage']; text: string; textures: ShaderTexture[] }>();
for (const file of [common, worldgen, atmosphere, weather, terrain, grass, meshes, trees, lighting, water, post]) {
  const rest = file.replace(
    /#pragma (kernel|vertex|fragment) (\w+)\n([\s\S]*?)#pragma end\n?/g,
    (_, stage: Shader['stage'], name: string, text: string) => {
      if (entries.has(name)) throw new Error('two shaders named ' + name);
      entries.set(name, { stage, text: strip(text), textures: readTextures(text) });
      return '';
    },
  );
  library.push(...split(strip(rest)));
}
const byName = new Map<string, Item[]>();
for (const it of library) for (const n of it.names) byName.set(n, [...(byName.get(n) ?? []), it]);

const HEADER = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D; precision highp sampler2DArray; precision highp sampler3D; precision highp sampler2DArrayShadow;
`;
/** The complete source of an entry point, with the given #defines */
export function shader(name: string, defines: Defines = {}): Shader {
  const e = entries.get(name);
  if (!e) throw new Error('no shader ' + name);
  const need = new Set<Item>(),
    todo = words(e.text);
  for (let w; (w = todo.pop()) !== undefined;)
    for (const it of byName.get(w) ?? [])
      if (!need.has(it)) {
        need.add(it);
        todo.push(...it.refs);
      }
  defines = { [e.stage === 'vertex' ? 'VERTEX_SHADER' : 'FRAGMENT_SHADER']: true, ...defines };
  const defs = Object.entries(defines)
    .filter(([, v]) => v !== false)
    .map(([k, v]) => `#define ${k}${v === true ? '' : ' ' + v}\n`)
    .join('');
  return {
    stage: e.stage,
    src:
      HEADER +
      defs +
      library
        .filter(it => it.always || need.has(it))
        .map(it => it.text)
        .join('\n') +
      '\n' +
      e.text,
    textures: e.textures.map(t => ({ ...t })),
  };
}
export const shaderNames = () => [...entries.keys()];

/** Member offsets in floats of a std140 uniform block in common.glsl (all members are vec4, uvec4 or mat4, so no padding) */
export function blockLayout(block: string) {
  const it = byName.get(block)?.[0],
    body = it?.text.match(/\{([\s\S]*)\}/)?.[1];
  if (!body) throw new Error('no uniform block ' + block);
  const at: Record<string, number> = {};
  let size = 0;
  for (const [, type, n, count] of body.matchAll(/(\w+)\s+(\w+)(?:\[(\w+)\])?\s*;/g)) {
    at[n] = size;
    const k = count ? Number(/^\d+$/.test(count) ? count : byName.get(count)?.[0].text.match(/(\d+)\s*$/)?.[1]) : 1;
    size += (type === 'mat4' ? 16 : 4) * k;
  }
  return { at, size };
}
