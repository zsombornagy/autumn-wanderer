// Long work on the main thread (building the world) is split into steps with a pause between them, so the page can draw its progress
let channel: MessageChannel | null = null;
const waiting: (() => void)[] = [];
/** Lets the page breathe between two steps. Timers are limited to one per second in background tabs, messages are not */
export function breathe() {
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()?.();
  }
  return new Promise<void>(r => {
    waiting.push(r);
    channel!.port2.postMessage(0);
  });
}
