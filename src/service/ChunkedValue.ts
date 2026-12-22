// SecureStore publishes its count after overwriting chunks from left to right.
// A process death can expose a prefix of the next generation and a suffix of
// the previous one under the old count (including a shortened final chunk).
export const CHUNK_SIZE = 1800;
export function isRecoverableWrite(previous: string | null, next: string, current: string | null) {
  if (current === previous || current === next) return true;
  if (!current || !previous) return false;
  const limit = Math.ceil(Math.min(previous.length, next.length) / CHUNK_SIZE);
  for (let k = 1; k <= limit; k++) {
    const offset = k * CHUNK_SIZE;
    const prefix = next.slice(0, offset);
    if (!current.startsWith(prefix)) return false;
    if (current.slice(prefix.length) === previous.slice(offset)) return true;
  }
  return false;
}
