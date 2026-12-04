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

/** Most strokes kept on a whiteboard, and bounds on one stroke from a peer. */
export const MAX_STROKES = 2000;
const MAX_POINTS = 5000, MAX_ID = 64, MAX_SIZE = 100, MAX_COORD = 1e5;
const STROKE_TOOLS = new Set(['pen', 'highlighter', 'eraser', 'line', 'rect']);

const validStroke = (s: unknown): boolean => {
  if (!s || typeof s !== 'object') return false;
  const { id, tool, color, size, points } = s as Record<string, unknown>;
  return typeof id === 'string' && id.length > 0 && id.length <= MAX_ID
    && typeof tool === 'string' && STROKE_TOOLS.has(tool)
    && typeof color === 'string' && /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i.test(color)
    && typeof size === 'number' && Number.isFinite(size) && size > 0 && size <= MAX_SIZE
    && Array.isArray(points) && points.length <= MAX_POINTS
    && points.every((p) => !!p && typeof p === 'object' && [p.x, p.y].every((v) => typeof v === 'number' && Math.abs(v) <= MAX_COORD));
};

const BOARD_KINDS = new Set(['stroke', 'undo', 'clear', 'snapshot']);

/** Parses a whiteboard message from a peer; undefined when it is oversized, not JSON, or not a known shape (every stroke is validated). */
export function parseBoardMsg(raw: string): { kind: string; [k: string]: unknown } | undefined {
  if (raw.length > MAX_BOARD_CHARS) return undefined;
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return undefined; }
  if (!m || typeof m !== 'object') return undefined;
  const o = m as { kind?: unknown; stroke?: unknown; strokes?: unknown; id?: unknown };
  if (typeof o.kind !== 'string' || !BOARD_KINDS.has(o.kind)) return undefined;
  if (o.kind === 'stroke' && !validStroke(o.stroke)) return undefined;
  if (o.kind === 'snapshot' && (!Array.isArray(o.strokes) || o.strokes.length > MAX_STROKES || !o.strokes.every(validStroke))) return undefined;
  if (o.kind === 'undo' && typeof o.id !== 'string') return undefined;
  return o as { kind: string };
}
