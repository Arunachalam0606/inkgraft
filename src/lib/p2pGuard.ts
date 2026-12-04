/** Largest file a peer may send (the receiver buffers it in memory before saving). */
export const MAX_P2P_BYTES = 2 * 1024 ** 3;
/** Largest whiteboard message accepted from a peer (a snapshot of every stroke). */
export const MAX_BOARD_CHARS = 10_000_000;

/** Why an announced size or running total is unacceptable, or undefined when fine. `announced` is the size from the meta message. */
export function transferProblem(announced: number, received: number): string | undefined {
  if (!Number.isFinite(announced) || announced < 0) return 'The sender announced an invalid file size.';
  if (announced > MAX_P2P_BYTES) return 'The file is larger than the 2 GB limit for direct transfers.';
  if (received > announced) return 'The sender sent more data than it announced.';
  return undefined;
}

const BOARD_KINDS = new Set(['stroke', 'undo', 'clear', 'snapshot']);

/** Parses a whiteboard message from a peer; undefined when it is oversized, not JSON, or not a known shape. */
export function parseBoardMsg(raw: string): { kind: string; [k: string]: unknown } | undefined {
  if (raw.length > MAX_BOARD_CHARS) return undefined;
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return undefined; }
  if (!m || typeof m !== 'object') return undefined;
  const o = m as { kind?: unknown; stroke?: unknown; strokes?: unknown; id?: unknown };
  if (typeof o.kind !== 'string' || !BOARD_KINDS.has(o.kind)) return undefined;
  if (o.kind === 'stroke' && (!o.stroke || typeof o.stroke !== 'object')) return undefined;
  if (o.kind === 'snapshot' && !Array.isArray(o.strokes)) return undefined;
  if (o.kind === 'undo' && typeof o.id !== 'string') return undefined;
  return o as { kind: string };
}
