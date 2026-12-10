// GLSL files are bundled as text (esbuild --loader:.glsl=text)
declare module '*.glsl' {
  const source: string;
  export default source;
}
