// Makes one building after the other, as they are ordered (builders.ts)
import { deliver } from './builders.js';
onmessage = e => {
  const [delivery, transfer] = deliver(e.data);
  postMessage(delivery, { transfer: transfer as ArrayBuffer[] });
};
