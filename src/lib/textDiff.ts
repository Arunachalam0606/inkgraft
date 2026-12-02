import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';

export type DiffKind = 'added' | 'removed' | 'unchanged';

export interface DiffToken {
  text: string;
  changed: boolean;
}

export interface DiffLine {
  kind: DiffKind;
  text: string;
  leftLine?: number;
  rightLine?: number;
  tokens?: DiffToken[];
}

export interface PageTextDiff {
  page: number;
  lines: DiffLine[];
  addedCount: number;
  removedCount: number;
  unchangedCount: number;
  leftLineCount: number;
  rightLineCount: number;
}

interface PositionedSpan {
  str: string;
  vx: number;
  vy: number;
  width: number;
  fontSize: number;
}

interface RawDiffOp {
  kind: DiffKind;
  text: string;
}

const isTextItem = (item: TextItem | TextMarkedContent): item is TextItem =>
  'str' in item && 'transform' in item;

/** Extract visual lines from a single 1-based PDF page in top-to-bottom, left-to-right reading order. */
export async function extractPageLines(doc: PDFDocumentProxy, pageNumber: number): Promise<string[]> {
  if (pageNumber < 1 || pageNumber > doc.numPages) return [];

  const page = await doc.getPage(pageNumber);
  const vp = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();

  const spans = content.items
    .filter(isTextItem)
    .map((item): PositionedSpan | null => {
      if (!item.str.trim()) return null;
      const matrix = item.transform.map(Number);
      const scaleX = Math.hypot(matrix[0] ?? 0, matrix[1] ?? 0);
      const scaleY = Math.hypot(matrix[2] ?? 0, matrix[3] ?? 0);
      const fontSize = Math.max(4, item.height > 0 ? item.height : scaleY || scaleX || 12);
      const [vx, vy] = vp.convertToViewportPoint(matrix[4] ?? 0, matrix[5] ?? 0);
      return {
        str: item.str,
        vx,
        vy,
        width: Math.max(item.width, fontSize * 0.3),
        fontSize,
      };
    })
    .filter((span): span is PositionedSpan => span !== null);

  if (!spans.length) return [];

  const rows = spans.reduce<{ baselineY: number; fontSize: number; spans: PositionedSpan[] }[]>((acc, span) => {
    const match = acc.find(
      (row) => Math.abs(row.baselineY - span.vy) <= Math.max(2.5, Math.max(row.fontSize, span.fontSize) * 0.4),
    );
    if (match) {
      match.spans.push(span);
      return acc;
    }

    return [...acc, { baselineY: span.vy, fontSize: span.fontSize, spans: [span] }];
  }, []);

  return [...rows]
    .sort((a, b) => a.baselineY - b.baselineY)
    .map((row) => {
      const sorted = [...row.spans].sort((a, b) => a.vx - b.vx);
      const joined = sorted.reduce<{ text: string; prevEnd: number; prevSize: number }>(
        (acc, span, index) => {
          if (index === 0) {
            return { text: span.str, prevEnd: span.vx + span.width, prevSize: span.fontSize };
          }

          const gap = span.vx - acc.prevEnd;
          const threshold = Math.max(acc.prevSize, span.fontSize) * 0.16;
          const needsSpace = gap > threshold && !acc.text.endsWith(' ') && !span.str.startsWith(' ');
          return {
            text: needsSpace ? `${acc.text} ${span.str}` : `${acc.text}${span.str}`,
            prevEnd: Math.max(acc.prevEnd, span.vx + span.width),
            prevSize: span.fontSize,
          };
        },
        { text: '', prevEnd: 0, prevSize: 12 },
      );

      return joined.text.replace(/[ \t]+/g, ' ').trim();
    })
    .filter((line) => line.length > 0);
}

const findCommonPrefix = (left: string[], right: string[]): number => {
  const limit = Math.min(left.length, right.length);
  const mismatch = Array.from({ length: limit }).findIndex((_, index) => left[index] !== right[index]);
  return mismatch === -1 ? limit : mismatch;
};

const findCommonSuffix = (left: string[], right: string[], prefixLen: number): number => {
  const maxSuffix = Math.min(left.length - prefixLen, right.length - prefixLen);
  const mismatch = Array.from({ length: maxSuffix }).findIndex(
    (_, offset) => left[left.length - 1 - offset] !== right[right.length - 1 - offset],
  );
  return mismatch === -1 ? maxSuffix : mismatch;
};

const lcsOps = (left: string[], right: string[]): RawDiffOp[] => {
  const m = left.length;
  const n = right.length;
  if (m === 0) return right.map((text) => ({ kind: 'added', text }));
  if (n === 0) return left.map((text) => ({ kind: 'removed', text }));

  // Guard huge synthetic inputs with divide-and-conquer split
  if (m * n > 200_000) {
    const midLeft = Math.floor(m / 2);
    const pivot = left[midLeft];
    const pivotMatch = right.indexOf(pivot);
    if (pivotMatch >= 0) {
      return [
        ...diffSequence(left.slice(0, midLeft), right.slice(0, pivotMatch)),
        { kind: 'unchanged', text: pivot },
        ...diffSequence(left.slice(midLeft + 1), right.slice(pivotMatch + 1)),
      ];
    }

    const midRight = Math.floor(n / 2);
    return [
      ...diffSequence(left.slice(0, midLeft), right.slice(0, midRight)),
      ...diffSequence(left.slice(midLeft), right.slice(midRight)),
    ];
  }

  const cols = n + 1;
  const dp = new Int32Array((m + 1) * cols);

  const rowIndices = Array.from({ length: m }, (_, idx) => m - 1 - idx);
  const colIndices = Array.from({ length: n }, (_, idx) => n - 1 - idx);

  rowIndices.forEach((row) => {
    colIndices.forEach((col) => {
      if (left[row] === right[col]) {
        dp[row * cols + col] = 1 + dp[(row + 1) * cols + (col + 1)];
        return;
      }

      const down = dp[(row + 1) * cols + col];
      const nextRight = dp[row * cols + (col + 1)];
      dp[row * cols + col] = down >= nextRight ? down : nextRight;
    });
  });

  const out: RawDiffOp[] = [];
  const walk = (row: number, col: number): void => {
    if (row >= m && col >= n) return;
    if (row < m && col < n && left[row] === right[col]) {
      out.push({ kind: 'unchanged', text: left[row] });
      walk(row + 1, col + 1);
      return;
    }

    if (row < m && (col === n || dp[(row + 1) * cols + col] >= dp[row * cols + (col + 1)])) {
      out.push({ kind: 'removed', text: left[row] });
      walk(row + 1, col);
      return;
    }

    out.push({ kind: 'added', text: right[col] });
    walk(row, col + 1);
  };

  walk(0, 0);
  return out;
};

const diffSequence = (left: string[], right: string[]): RawDiffOp[] => {
  const prefixLen = findCommonPrefix(left, right);
  const suffixLen = findCommonSuffix(left, right, prefixLen);

  const prefixOps: RawDiffOp[] = left.slice(0, prefixLen).map((text) => ({ kind: 'unchanged', text }));
  const leftMid = left.slice(prefixLen, left.length - suffixLen);
  const rightMid = right.slice(prefixLen, right.length - suffixLen);
  const midOps = lcsOps(leftMid, rightMid);
  const suffixOps: RawDiffOp[] = left
    .slice(left.length - suffixLen)
    .map((text) => ({ kind: 'unchanged', text }));

  return [...prefixOps, ...midOps, ...suffixOps];
};

const computeInlinePairTokens = (
  removedText: string,
  addedText: string,
): { removedTokens: DiffToken[]; addedTokens: DiffToken[] } => {
  const leftWords = removedText.split(/(\s+)/).filter((part) => part.length > 0);
  const rightWords = addedText.split(/(\s+)/).filter((part) => part.length > 0);
  if (leftWords.length * rightWords.length > 25_000) {
    return {
      removedTokens: [{ text: removedText, changed: true }],
      addedTokens: [{ text: addedText, changed: true }],
    };
  }

  const ops = diffSequence(leftWords, rightWords);
  const removedTokens = ops
    .filter((op) => op.kind !== 'added')
    .map((op) => ({ text: op.text, changed: op.kind === 'removed' }));
  const addedTokens = ops
    .filter((op) => op.kind !== 'removed')
    .map((op) => ({ text: op.text, changed: op.kind === 'added' }));

  return { removedTokens, addedTokens };
};

const annotateInlineChanges = (lines: DiffLine[]): DiffLine[] => {
  const annotated = [...lines];

  const hunks = lines.reduce<{ kind: DiffKind; indices: number[] }[]>((acc, line, index) => {
    const prev = acc[acc.length - 1];
    if (prev && prev.kind === line.kind) {
      prev.indices.push(index);
      return acc;
    }

    return [...acc, { kind: line.kind, indices: [index] }];
  }, []);

  hunks.forEach((hunk, hunkIdx) => {
    const nextHunk = hunks[hunkIdx + 1];
    if (hunk.kind !== 'removed' || !nextHunk || nextHunk.kind !== 'added') return;

    const pairCount = Math.min(hunk.indices.length, nextHunk.indices.length);
    Array.from({ length: pairCount }).forEach((_, offset) => {
      const remIdx = hunk.indices[offset];
      const addIdx = nextHunk.indices[offset];
      if (remIdx === undefined || addIdx === undefined) return;

      const remLine = annotated[remIdx];
      const addLine = annotated[addIdx];
      if (!remLine || !addLine) return;

      const { removedTokens, addedTokens } = computeInlinePairTokens(remLine.text, addLine.text);
      annotated[remIdx] = { ...remLine, tokens: removedTokens };
      annotated[addIdx] = { ...addLine, tokens: addedTokens };
    });
  });

  return annotated;
};

/** Compute line-by-line and inline word diffs between original and changed lines of a page. */
export function diffTextLines(leftLines: string[], rightLines: string[], page = 1): PageTextDiff {
  const rawOps = diffSequence(leftLines, rightLines);

  const numbered = rawOps.reduce<{ lines: DiffLine[]; leftNum: number; rightNum: number }>(
    (acc, op) => {
      if (op.kind === 'unchanged') {
        const nextLeft = acc.leftNum + 1;
        const nextRight = acc.rightNum + 1;
        acc.lines.push({
          kind: 'unchanged',
          text: op.text,
          leftLine: nextLeft,
          rightLine: nextRight,
        });
        return { lines: acc.lines, leftNum: nextLeft, rightNum: nextRight };
      }

      if (op.kind === 'removed') {
        const nextLeft = acc.leftNum + 1;
        acc.lines.push({
          kind: 'removed',
          text: op.text,
          leftLine: nextLeft,
        });
        return { lines: acc.lines, leftNum: nextLeft, rightNum: acc.rightNum };
      }

      const nextRight = acc.rightNum + 1;
      acc.lines.push({
        kind: 'added',
        text: op.text,
        rightLine: nextRight,
      });
      return { lines: acc.lines, leftNum: acc.leftNum, rightNum: nextRight };
    },
    { lines: [], leftNum: 0, rightNum: 0 },
  );

  const lines = annotateInlineChanges(numbered.lines);
  const addedCount = lines.filter((line) => line.kind === 'added').length;
  const removedCount = lines.filter((line) => line.kind === 'removed').length;
  const unchangedCount = lines.filter((line) => line.kind === 'unchanged').length;

  return {
    page,
    lines,
    addedCount,
    removedCount,
    unchangedCount,
    leftLineCount: leftLines.length,
    rightLineCount: rightLines.length,
  };
}

/** Extract lines from page `pageNumber` (1-based) of both PDF documents and return a full diff. */
export async function comparePageText(
  docA: PDFDocumentProxy,
  docB: PDFDocumentProxy,
  pageNumber: number,
): Promise<PageTextDiff> {
  const [linesA, linesB] = await Promise.all([
    extractPageLines(docA, pageNumber),
    extractPageLines(docB, pageNumber),
  ]);

  return diffTextLines(linesA, linesB, pageNumber);
}

/** Return 1-based page numbers where extracted text differs (or page count differs). */
export async function scanChangedTextPages(docA: PDFDocumentProxy, docB: PDFDocumentProxy): Promise<number[]> {
  const totalPages = Math.max(docA.numPages, docB.numPages);
  const pageNumbers = Array.from({ length: totalPages }, (_, index) => index + 1);

  const results = await Promise.all(
    pageNumbers.map(async (pageNumber) => {
      const diff = await comparePageText(docA, docB, pageNumber);
      return diff.addedCount > 0 || diff.removedCount > 0 ? pageNumber : null;
    }),
  );

  return results.filter((page): page is number => page !== null);
}
