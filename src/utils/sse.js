import { Readable } from 'node:stream';

/**
 * Turn a list of pre-built SSE frames into a readable stream that emits one
 * frame every `delayMs` milliseconds.
 */
export function framesToStream(frames, delayMs = 0) {
  const stream = new Readable({ read() {} });
  let index = 0;

  function next() {
    if (index >= frames.length) {
      stream.push(null);
      return;
    }
    stream.push(frames[index++]);
    if (delayMs > 0) setTimeout(next, delayMs);
    else setImmediate(next);
  }

  next();
  return stream;
}
