// Builds the body away from the main thread, which meanwhile raises the terrain and places the trees
import { buildBody } from './body.js';
const m = buildBody();
postMessage(m, { transfer: [m.vertices.buffer, m.indices.buffer] });
