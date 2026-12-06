// Types for shaders.js, which tools/msl2glsl.py generates from the Metal shaders
export interface ShaderTexture { name: string; kind: string; samplers: string[] }
export interface ShaderAttrib { buf: string; loc: number; n: number; int: boolean }
export interface Shader {
  stage: 'vertex' | 'fragment';
  /** a compute kernel, run as a full-screen pass */
  kernel: boolean;
  src: string;
  textures: ShaderTexture[];
  uniforms: [name: string, type: string][];
  attribs: ShaderAttrib[];
  blocks: string[];
  /** number of render targets the fragment shader writes */
  outputs: number;
}
/** uniform block layouts: field name, type, array length or null */
export const layouts: Record<string, [name: string, type: string, count: number | null][]>;
export const shaders: Record<string, Shader>;
