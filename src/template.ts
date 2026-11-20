import { sha256 } from "./paths.js";
import type {
  ConflictHunk,
  DiffHunk,
  DiffLine,
  DiffWordToken,
  OverrideDocument,
  RenderSegment,
  RenderedTarget,
} from "./types.js";

const SLOT_PLACEHOLDER_RE = /^\{\{slot:([a-zA-Z0-9_-]+)\}\}$/;
const SLOT_HEADER_RE = /^\s*<!--\s*@slot:([a-zA-Z0-9_-]+)\s*-->\s*$/;
const APPEND_HEADER_RE = /^\s*<!--\s*@append\s*-->\s*$/;
const HEADING_RE = /^\s*#{1,6}\s+(.+?)\s*#*\s*$/;

const MAX_MYERS_D = 2500;

interface SplitText {
  lines: string[];
  trailingNewline: boolean;
}

interface RawDiffOp {
  kind: "equal" | "delete" | "insert";
  oldLine?: string;
  newLine?: string;
  oldIndex?: number;
  newIndex?: number;
}

interface ChangeHunk {
  oldStart: number;
  oldEnd: number;
  newStart: number;
  newEnd: number;
  newLines: string[];
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function splitLines(text: string): SplitText {
  const normalized = normalizeNewlines(text);
  if (normalized.length === 0) {
    return { lines: [], trailingNewline: false };
  }
  const trailingNewline = normalized.endsWith("\n");
  const body = trailingNewline ? normalized.slice(0, -1) : normalized;
  return {
    lines: body.split("\n"),
    trailingNewline,
  };
}

function joinLines(lines: string[], trailingNewline: boolean): string {
  if (lines.length === 0) return "";
  return `${lines.join("\n")}${trailingNewline ? "\n" : ""}`;
}

function slotValueToLines(value: string): string[] {
  if (value.length === 0) return [];
  return normalizeNewlines(value).split("\n");
}

function hasOwn(obj: Record<string, string>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

/**
 * Parses an override file (`overrides/<key>.md` or `overrides/_default.md`).
 * Named slots start with `<!-- @slot:SLOT_NAME -->` on their own line and run
 * until the next header or EOF. Text before the first header or after
 * `<!-- @append -->` is stored in `append`.
 */
export function parseOverrideDocument(text: string | null): OverrideDocument {
  if (text === null || text.length === 0) {
    return { slots: {}, append: "" };
  }

  const { lines } = splitLines(text);
  const slots: Record<string, string> = {};
  const appendChunks: string[] = [];

  type SectionKind = "preamble" | "slot" | "append";
  let currentKind: SectionKind = "preamble";
  let currentSlotName = "";
  let currentLines: string[] = [];

  const flushSection = (followedByHeader: boolean): void => {
    const sectionLines = currentLines.slice();
    if (followedByHeader && sectionLines.length > 0 && sectionLines[sectionLines.length - 1] === "") {
      sectionLines.pop();
    }

    if (currentKind === "preamble") {
      while (sectionLines.length > 0 && sectionLines[sectionLines.length - 1] === "") {
        sectionLines.pop();
      }
      if (sectionLines.length > 0) {
        appendChunks.push(sectionLines.join("\n"));
      }
    } else if (currentKind === "slot") {
      slots[currentSlotName] = sectionLines.join("\n");
    } else {
      const value = sectionLines.join("\n");
      if (value.length > 0) {
        appendChunks.push(value);
      }
    }
    currentLines = [];
  };

  for (const line of lines) {
    const slotMatch = SLOT_HEADER_RE.exec(line);
    if (slotMatch && slotMatch[1]) {
      flushSection(true);
      currentKind = "slot";
      currentSlotName = slotMatch[1];
      continue;
    }

    if (APPEND_HEADER_RE.test(line)) {
      flushSection(true);
      currentKind = "append";
      currentSlotName = "";
      continue;
    }

    currentLines.push(line);
  }

  flushSection(false);

  return {
    slots,
    append: appendChunks.join("\n\n"),
  };
}

/**
 * Serializes an OverrideDocument back into canonical override Markdown.
 */
export function serializeOverrideDocument(doc: OverrideDocument): string {
  const slotEntries = Object.entries(doc.slots);
  const appendNorm = normalizeNewlines(doc.append);

  if (slotEntries.length === 0) {
    if (appendNorm.length === 0) {
      return "";
    }
    const appendLines = appendNorm.split("\n");
    const containsHeader = appendLines.some(
      (line) => SLOT_HEADER_RE.test(line) || APPEND_HEADER_RE.test(line),
    );
    if (containsHeader) {
      return `<!-- @append -->\n${appendNorm}\n`;
    }
    return `${appendNorm}\n`;
  }

  const sections: string[] = [];
  for (const [slotName, rawValue] of slotEntries) {
    const value = normalizeNewlines(rawValue);
    if (value.length === 0) {
      sections.push(`<!-- @slot:${slotName} -->`);
    } else {
      sections.push(`<!-- @slot:${slotName} -->\n${value}`);
    }
  }

  if (appendNorm.length > 0) {
    sections.push(`<!-- @append -->\n${appendNorm}`);
  }

  return `${sections.join("\n\n")}\n`;
}

/**
 * Renders `baseContent` with per-target `overrideText` and fallback `defaultOverrideText`,
 * producing rendered content, SHA-256 digest, and exact 0-based line source map segments.
 */
export function renderTemplate(
  baseContent: string,
  overrideText: string | null,
  defaultOverrideText: string | null,
  key: string,
): RenderedTarget {
  const baseSplit = splitLines(baseContent);
  const override = parseOverrideDocument(overrideText);
  const defaultOverride = parseOverrideDocument(defaultOverrideText);

  const outLines: string[] = [];
  const segments: RenderSegment[] = [];

  let baseRunStartOut = 0;
  let baseRunStartBase = -1;

  const flushBaseRun = (baseEndExclusive: number): void => {
    if (baseRunStartBase < 0) return;
    if (outLines.length > baseRunStartOut) {
      segments.push({
        kind: "base",
        startLine: baseRunStartOut,
        endLine: outLines.length,
        baseStartLine: baseRunStartBase,
        baseEndLine: baseEndExclusive,
      });
    }
    baseRunStartBase = -1;
  };

  for (let i = 0; i < baseSplit.lines.length; i += 1) {
    const line = baseSplit.lines[i] ?? "";
    const slotMatch = SLOT_PLACEHOLDER_RE.exec(line.trim());

    if (slotMatch && slotMatch[1]) {
      flushBaseRun(i);
      const slotName = slotMatch[1];
      let resolved: string | null = null;
      if (hasOwn(override.slots, slotName)) {
        resolved = override.slots[slotName] ?? "";
      } else if (hasOwn(defaultOverride.slots, slotName)) {
        resolved = defaultOverride.slots[slotName] ?? "";
      }

      const slotStart = outLines.length;
      if (resolved !== null && resolved.length > 0) {
        const slotLines = slotValueToLines(resolved);
        for (const sLine of slotLines) {
          outLines.push(sLine);
        }
      }
      segments.push({
        kind: "slot",
        slotName,
        startLine: slotStart,
        endLine: outLines.length,
      });
    } else {
      if (baseRunStartBase < 0) {
        baseRunStartBase = i;
        baseRunStartOut = outLines.length;
      }
      outLines.push(line);
    }
  }
  flushBaseRun(baseSplit.lines.length);

  const effectiveAppend =
    override.append.length > 0
      ? override.append
      : overrideText === null
        ? defaultOverride.append
        : "";

  if (effectiveAppend.length > 0) {
    const appendLines = slotValueToLines(effectiveAppend);
    if (appendLines.length > 0) {
      if (outLines.length > 0 && outLines[outLines.length - 1] !== "") {
        outLines.push("");
      }
      const appendStart = outLines.length;
      for (const aLine of appendLines) {
        outLines.push(aLine);
      }
      segments.push({
        kind: "append",
        startLine: appendStart,
        endLine: outLines.length,
      });
    }
  }

  let trailingNewline = baseSplit.trailingNewline;
  if (!trailingNewline && outLines.length > 0 && baseSplit.lines.length === 0) {
    const sourceText = overrideText ?? defaultOverrideText ?? "";
    trailingNewline = sourceText.length === 0 ? true : normalizeNewlines(sourceText).endsWith("\n");
  }

  const content = joinLines(outLines, trailingNewline);
  return {
    key,
    content,
    digest: sha256(content),
    segments,
  };
}

/**
 * Myers O((N+M)D) diff on string arrays with common prefix/suffix trimming.
 */
function diffArrays(oldArr: readonly string[], newArr: readonly string[]): RawDiffOp[] {
  let prefix = 0;
  const minLen = Math.min(oldArr.length, newArr.length);
  while (prefix < minLen && oldArr[prefix] === newArr[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < oldArr.length - prefix &&
    suffix < newArr.length - prefix &&
    oldArr[oldArr.length - 1 - suffix] === newArr[newArr.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const ops: RawDiffOp[] = [];
  for (let i = 0; i < prefix; i += 1) {
    ops.push({
      kind: "equal",
      oldLine: oldArr[i],
      newLine: newArr[i],
      oldIndex: i,
      newIndex: i,
    });
  }

  const a = oldArr.slice(prefix, oldArr.length - suffix);
  const b = newArr.slice(prefix, newArr.length - suffix);

  if (a.length === 0) {
    for (let j = 0; j < b.length; j += 1) {
      ops.push({
        kind: "insert",
        newLine: b[j],
        newIndex: prefix + j,
      });
    }
  } else if (b.length === 0) {
    for (let i = 0; i < a.length; i += 1) {
      ops.push({
        kind: "delete",
        oldLine: a[i],
        oldIndex: prefix + i,
      });
    }
  } else {
    const middleOps = myersDiffCore(a, b, prefix, prefix);
    for (const op of middleOps) {
      ops.push(op);
    }
  }

  const oldSuffixStart = oldArr.length - suffix;
  const newSuffixStart = newArr.length - suffix;
  for (let i = 0; i < suffix; i += 1) {
    ops.push({
      kind: "equal",
      oldLine: oldArr[oldSuffixStart + i],
      newLine: newArr[newSuffixStart + i],
      oldIndex: oldSuffixStart + i,
      newIndex: newSuffixStart + i,
    });
  }

  return ops;
}

function myersDiffCore(
  a: readonly string[],
  b: readonly string[],
  oldOffset: number,
  newOffset: number,
): RawDiffOp[] {
  const n = a.length;
  const m = b.length;
  const maxD = Math.min(n + m, MAX_MYERS_D);
  const vOffset = maxD;
  const v = new Int32Array(2 * maxD + 1);
  const trace: Int32Array[] = [];

  let foundD = -1;
  for (let d = 0; d <= maxD; d += 1) {
    const snapshot = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && (v[vOffset + k - 1] ?? 0) < (v[vOffset + k + 1] ?? 0))) {
        x = v[vOffset + k + 1] ?? 0;
      } else {
        x = (v[vOffset + k - 1] ?? 0) + 1;
      }
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) {
        x += 1;
        y += 1;
      }
      v[vOffset + k] = x;
      snapshot[k + d] = x;
      if (x >= n && y >= m) {
        foundD = d;
        break;
      }
    }
    trace.push(snapshot);
    if (foundD >= 0) {
      break;
    }
  }

  if (foundD < 0) {
    // Fallback for extreme edit distances beyond MAX_MYERS_D.
    const fallback: RawDiffOp[] = [];
    for (let i = 0; i < n; i += 1) {
      fallback.push({ kind: "delete", oldLine: a[i], oldIndex: oldOffset + i });
    }
    for (let j = 0; j < m; j += 1) {
      fallback.push({ kind: "insert", newLine: b[j], newIndex: newOffset + j });
    }
    return fallback;
  }

  const reversed: RawDiffOp[] = [];
  let x = n;
  let y = m;

  for (let d = foundD; d > 0; d -= 1) {
    const prevTrace = trace[d - 1]!;
    const prevD = d - 1;
    const k = x - y;

    let prevK: number;
    if (
      k === -d ||
      (k !== d && (prevTrace[k - 1 + prevD] ?? 0) < (prevTrace[k + 1 + prevD] ?? 0))
    ) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }

    const prevX = prevTrace[prevK + prevD] ?? 0;
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x -= 1;
      y -= 1;
      reversed.push({
        kind: "equal",
        oldLine: a[x],
        newLine: b[y],
        oldIndex: oldOffset + x,
        newIndex: newOffset + y,
      });
    }

    if (x === prevX) {
      y -= 1;
      reversed.push({
        kind: "insert",
        newLine: b[y],
        newIndex: newOffset + y,
      });
    } else {
      x -= 1;
      reversed.push({
        kind: "delete",
        oldLine: a[x],
        oldIndex: oldOffset + x,
      });
    }
  }

  while (x > 0 && y > 0) {
    x -= 1;
    y -= 1;
    reversed.push({
      kind: "equal",
      oldLine: a[x],
      newLine: b[y],
      oldIndex: oldOffset + x,
      newIndex: newOffset + y,
    });
  }

  reversed.reverse();
  return reversed;
}

function opsToChangeHunks(ops: readonly RawDiffOp[]): ChangeHunk[] {
  const hunks: ChangeHunk[] = [];
  let oldCursor = 0;
  let newCursor = 0;
  let i = 0;

  while (i < ops.length) {
    const op = ops[i]!;
    if (op.kind === "equal") {
      oldCursor += 1;
      newCursor += 1;
      i += 1;
      continue;
    }

    const oldStart = oldCursor;
    const newStart = newCursor;
    const newLines: string[] = [];

    while (i < ops.length && ops[i]!.kind !== "equal") {
      const cur = ops[i]!;
      if (cur.kind === "delete") {
        oldCursor += 1;
      } else if (cur.kind === "insert") {
        newLines.push(cur.newLine ?? "");
        newCursor += 1;
      }
      i += 1;
    }

    hunks.push({
      oldStart,
      oldEnd: oldCursor,
      newStart,
      newEnd: newCursor,
      newLines,
    });
  }

  return hunks;
}

function tokenizeLineForWords(line: string): string[] {
  if (line.length === 0) return [];
  return line.match(/[A-Za-z0-9_]+|\s+|[^\sA-Za-z0-9_]+/g) ?? [line];
}

function computeLineSimilarity(oldLine: string, newLine: string): number {
  if (oldLine === newLine) return 1;
  const maxLen = Math.max(oldLine.length, newLine.length);
  if (maxLen === 0) return 1;

  const oldTokens = tokenizeLineForWords(oldLine);
  const newTokens = tokenizeLineForWords(newLine);
  const ops = diffArrays(oldTokens, newTokens);
  let sameChars = 0;
  for (const op of ops) {
    if (op.kind === "equal" && op.oldLine !== undefined) {
      sameChars += op.oldLine.length;
    }
  }
  return sameChars / maxLen;
}

function buildWordHighlights(
  oldLine: string,
  newLine: string,
): { removedWords: DiffWordToken[]; addedWords: DiffWordToken[] } | null {
  const maxLen = Math.max(oldLine.length, newLine.length);
  if (maxLen === 0) return null;

  const oldTokens = tokenizeLineForWords(oldLine);
  const newTokens = tokenizeLineForWords(newLine);
  const ops = diffArrays(oldTokens, newTokens);

  let sameChars = 0;
  for (const op of ops) {
    if (op.kind === "equal" && op.oldLine !== undefined) {
      sameChars += op.oldLine.length;
    }
  }

  if (sameChars / maxLen < 0.35) {
    return null;
  }

  const pushToken = (target: DiffWordToken[], kind: DiffWordToken["kind"], text: string): void => {
    if (text.length === 0) return;
    const prev = target[target.length - 1];
    if (prev && prev.kind === kind) {
      prev.text += text;
    } else {
      target.push({ kind, text });
    }
  };

  const removedWords: DiffWordToken[] = [];
  const addedWords: DiffWordToken[] = [];

  for (const op of ops) {
    if (op.kind === "equal") {
      const txt = op.oldLine ?? "";
      pushToken(removedWords, "same", txt);
      pushToken(addedWords, "same", txt);
    } else if (op.kind === "delete") {
      pushToken(removedWords, "removed", op.oldLine ?? "");
    } else {
      pushToken(addedWords, "added", op.newLine ?? "");
    }
  }

  return { removedWords, addedWords };
}

/**
 * Builds a unified-style line diff with optional word-level highlights for paired
 * removed/added lines when line similarity >= 0.35.
 */
export function buildLineDiff(
  oldText: string,
  newText: string,
  contextLines = 3,
): { additions: number; deletions: number; identical: boolean; hunks: DiffHunk[] } {
  const normOld = normalizeNewlines(oldText);
  const normNew = normalizeNewlines(newText);
  if (normOld === normNew) {
    return { additions: 0, deletions: 0, identical: true, hunks: [] };
  }

  const oldLines = splitLines(normOld).lines;
  const newLines = splitLines(normNew).lines;
  const ops = diffArrays(oldLines, newLines);

  let additions = 0;
  let deletions = 0;
  const changedIndices: number[] = [];

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i]!;
    if (op.kind === "insert") {
      additions += 1;
      changedIndices.push(i);
    } else if (op.kind === "delete") {
      deletions += 1;
      changedIndices.push(i);
    }
  }

  if (changedIndices.length === 0) {
    // Only trailing newline difference.
    return { additions: 0, deletions: 0, identical: false, hunks: [] };
  }

  const ctx = Math.max(0, contextLines);
  const ranges: Array<{ start: number; end: number }> = [];
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - ctx);
    const end = Math.min(ops.length - 1, idx + ctx);
    const prev = ranges[ranges.length - 1];
    if (prev && start <= prev.end + 1) {
      prev.end = Math.max(prev.end, end);
    } else {
      ranges.push({ start, end });
    }
  }

  // Precompute 1-based line numbers before each op.
  const oldNumAtOp: number[] = new Array<number>(ops.length + 1);
  const newNumAtOp: number[] = new Array<number>(ops.length + 1);
  let oldLineNum = 1;
  let newLineNum = 1;
  for (let i = 0; i < ops.length; i += 1) {
    oldNumAtOp[i] = oldLineNum;
    newNumAtOp[i] = newLineNum;
    const op = ops[i]!;
    if (op.kind === "equal") {
      oldLineNum += 1;
      newLineNum += 1;
    } else if (op.kind === "delete") {
      oldLineNum += 1;
    } else {
      newLineNum += 1;
    }
  }
  oldNumAtOp[ops.length] = oldLineNum;
  newNumAtOp[ops.length] = newLineNum;

  const hunks: DiffHunk[] = [];

  for (const range of ranges) {
    const lines: DiffLine[] = [];
    let oldCount = 0;
    let newCount = 0;
    let firstOld: number | null = null;
    let firstNew: number | null = null;

    for (let i = range.start; i <= range.end; i += 1) {
      const op = ops[i]!;
      const curOld = oldNumAtOp[i] ?? 1;
      const curNew = newNumAtOp[i] ?? 1;
      if (op.kind === "equal") {
        if (firstOld === null) firstOld = curOld;
        if (firstNew === null) firstNew = curNew;
        oldCount += 1;
        newCount += 1;
        lines.push({
          kind: "context",
          text: op.oldLine ?? "",
          oldNumber: curOld,
          newNumber: curNew,
        });
      } else if (op.kind === "delete") {
        if (firstOld === null) firstOld = curOld;
        oldCount += 1;
        lines.push({
          kind: "removed",
          text: op.oldLine ?? "",
          oldNumber: curOld,
          newNumber: null,
        });
      } else {
        if (firstNew === null) firstNew = curNew;
        newCount += 1;
        lines.push({
          kind: "added",
          text: op.newLine ?? "",
          oldNumber: null,
          newNumber: curNew,
        });
      }
    }

    // Annotate paired removed/added runs with word-level highlights.
    let li = 0;
    while (li < lines.length) {
      if (lines[li]!.kind !== "removed") {
        li += 1;
        continue;
      }
      const remStart = li;
      while (li < lines.length && lines[li]!.kind === "removed") {
        li += 1;
      }
      const addStart = li;
      while (li < lines.length && lines[li]!.kind === "added") {
        li += 1;
      }
      const pairCount = Math.min(addStart - remStart, li - addStart);
      for (let p = 0; p < pairCount; p += 1) {
        const remLine = lines[remStart + p]!;
        const addLine = lines[addStart + p]!;
        const highlights = buildWordHighlights(remLine.text, addLine.text);
        if (highlights) {
          remLine.words = highlights.removedWords;
          addLine.words = highlights.addedWords;
        }
      }
    }

    const oldStart =
      oldCount === 0 ? Math.max(0, (oldNumAtOp[range.start] ?? 1) - 1) : (firstOld ?? 1);
    const newStart =
      newCount === 0 ? Math.max(0, (newNumAtOp[range.start] ?? 1) - 1) : (firstNew ?? 1);

    hunks.push({
      oldStart,
      oldCount,
      newStart,
      newCount,
      lines,
    });
  }

  return {
    additions,
    deletions,
    identical: false,
    hunks,
  };
}

interface PartitionSlice {
  segmentIndex: number;
  oldLines: string[];
}

function scoreSliceMatch(oldSlice: readonly string[], newSlice: readonly string[]): number {
  const lenPenalty = 0.15 * Math.abs(oldSlice.length - newSlice.length);
  const exactBonus = oldSlice.length === newSlice.length ? 0.25 : 0;
  const pairCount = Math.min(oldSlice.length, newSlice.length);
  let simSum = 0;
  for (let i = 0; i < pairCount; i += 1) {
    simSum += computeLineSimilarity(oldSlice[i] ?? "", newSlice[i] ?? "");
  }
  return simSum + exactBonus - lenPenalty;
}

/**
 * Splits `newLines` across multiple overlapping segment slices while preserving order
 * and maximizing line similarity to each slice's original content.
 */
function partitionLinesAcrossSlices(
  slices: readonly PartitionSlice[],
  newLines: readonly string[],
): string[][] {
  const k = slices.length;
  const m = newLines.length;
  if (k === 0) return [];
  if (k === 1) return [newLines.slice()];
  if (m === 0) return Array.from({ length: k }, () => []);

  // Guard against cubic DP blowup on massive rewrites.
  if (k * m * m > 200_000) {
    const totalOld = slices.reduce((sum, s) => sum + Math.max(1, s.oldLines.length), 0);
    const out: string[][] = [];
    let cursor = 0;
    for (let i = 0; i < k; i += 1) {
      if (i === k - 1) {
        out.push(newLines.slice(cursor));
      } else {
        const share = Math.round((Math.max(1, slices[i]!.oldLines.length) / totalOld) * m);
        const nextCursor = Math.min(m, cursor + share);
        out.push(newLines.slice(cursor, nextCursor));
        cursor = nextCursor;
      }
    }
    return out;
  }

  const negInf = Number.NEGATIVE_INFINITY;
  const dp: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(m + 1).fill(negInf));
  const choice: number[][] = Array.from({ length: k + 1 }, () => new Array<number>(m + 1).fill(0));
  dp[0]![0] = 0;

  for (let i = 1; i <= k; i += 1) {
    const oldSlice = slices[i - 1]!.oldLines;
    for (let end = 0; end <= m; end += 1) {
      let bestScore = negInf;
      let bestStart = 0;
      for (let start = 0; start <= end; start += 1) {
        const prev = dp[i - 1]![start] ?? negInf;
        if (prev === negInf) continue;
        const candidate = prev + scoreSliceMatch(oldSlice, newLines.slice(start, end));
        if (candidate > bestScore) {
          bestScore = candidate;
          bestStart = start;
        }
      }
      dp[i]![end] = bestScore;
      choice[i]![end] = bestStart;
    }
  }

  const result: string[][] = new Array<string[]>(k);
  let pos = m;
  for (let i = k; i >= 1; i -= 1) {
    const start = choice[i]![pos] ?? 0;
    result[i - 1] = newLines.slice(start, pos);
    pos = start;
  }
  return result;
}

interface EditableRegion {
  kind: "base" | "slot" | "append-sep" | "append";
  slotName?: string;
  baseStartLine?: number;
  baseEndLine?: number;
  startLine: number;
  endLine: number;
  lines: string[];
  modified: boolean;
}

/**
 * Reverse-projects an external edit on a rendered target file back into `baseContent`
 * and/or `overrideText`, preserving `{{slot:...}}` placeholders and round-trip fidelity.
 */
export function decompileExternalEdit(args: {
  baseContent: string;
  overrideText: string | null;
  defaultOverrideText: string | null;
  previous: RenderedTarget;
  editedContent: string;
}): {
  nextBase: string;
  nextOverrideText: string | null;
  baseChanged: boolean;
  overrideChanged: boolean;
} {
  const { baseContent, overrideText, defaultOverrideText, previous } = args;
  const normPrev = normalizeNewlines(previous.content);
  const normEdited = normalizeNewlines(args.editedContent);

  if (normEdited === normPrev) {
    return {
      nextBase: baseContent,
      nextOverrideText: overrideText,
      baseChanged: false,
      overrideChanged: false,
    };
  }

  const prevSplit = splitLines(normPrev);
  const editSplit = splitLines(normEdited);
  const baseSplit = splitLines(baseContent);

  const prevOverrideDoc = parseOverrideDocument(overrideText);
  const defaultOverrideDoc = parseOverrideDocument(defaultOverrideText);

  // Build ordered list of editable regions matching previous.segments plus any append separator line.
  const regions: EditableRegion[] = [];
  let cursor = 0;
  for (const seg of previous.segments) {
    if (seg.kind === "append" && seg.startLine === cursor + 1 && prevSplit.lines[cursor] === "") {
      regions.push({
        kind: "append-sep",
        startLine: cursor,
        endLine: seg.startLine,
        lines: [""],
        modified: false,
      });
      cursor = seg.startLine;
    }
    regions.push({
      kind: seg.kind,
      slotName: seg.slotName,
      baseStartLine: seg.baseStartLine,
      baseEndLine: seg.baseEndLine,
      startLine: seg.startLine,
      endLine: seg.endLine,
      lines: prevSplit.lines.slice(seg.startLine, seg.endLine),
      modified: false,
    });
    cursor = seg.endLine;
  }

  // If the rendered file was previously completely empty and had no segments at all,
  // create a synthetic base region so the edit maps cleanly into baseContent.
  if (regions.length === 0) {
    regions.push({
      kind: "base",
      baseStartLine: 0,
      baseEndLine: baseSplit.lines.length,
      startLine: 0,
      endLine: 0,
      lines: [],
      modified: false,
    });
  }

  const ops = diffArrays(prevSplit.lines, editSplit.lines);
  const hunks = opsToChangeHunks(ops);

  // Per-region splice list: { localStart, localEnd, replacement } applied from back to front.
  const splices: Array<Array<{ localStart: number; localEnd: number; replacement: string[] }>> =
    Array.from({ length: regions.length }, () => []);

  const findRegionForPureInsertion = (pos: number): number => {
    // 1. Strictly inside a region (startLine < pos < endLine).
    for (let idx = 0; idx < regions.length; idx += 1) {
      const r = regions[idx]!;
      if (r.kind !== "append-sep" && r.startLine < pos && pos < r.endLine) {
        return idx;
      }
    }

    // 2. If at EOF and an append region exists, extend append.
    const lastIdx = regions.length - 1;
    if (lastIdx >= 0 && regions[lastIdx]!.kind === "append" && pos === prevSplit.lines.length) {
      return lastIdx;
    }

    // 3. Preceding non-empty region ending at pos (preferring base/slot/append over append-sep).
    for (let idx = regions.length - 1; idx >= 0; idx -= 1) {
      const r = regions[idx]!;
      if (r.kind !== "append-sep" && r.startLine < r.endLine && r.endLine === pos) {
        return idx;
      }
    }

    // 4. Following non-empty region starting at pos.
    for (let idx = 0; idx < regions.length; idx += 1) {
      const r = regions[idx]!;
      if (r.kind !== "append-sep" && r.startLine < r.endLine && r.startLine === pos) {
        return idx;
      }
    }

    // 5. Fallback to first base region if available, else last region.
    const firstBase = regions.findIndex((r) => r.kind === "base");
    return firstBase >= 0 ? firstBase : Math.max(0, lastIdx);
  };

  for (const hunk of hunks) {
    if (hunk.oldStart === hunk.oldEnd) {
      // Pure insertion.
      const targetIdx = findRegionForPureInsertion(hunk.oldStart);
      const region = regions[targetIdx]!;
      const localPos = Math.max(0, Math.min(region.lines.length, hunk.oldStart - region.startLine));
      splices[targetIdx]!.push({
        localStart: localPos,
        localEnd: localPos,
        replacement: hunk.newLines.slice(),
      });
      continue;
    }

    // Find all non-empty regions overlapped by [hunk.oldStart, hunk.oldEnd).
    const overlapped: number[] = [];
    for (let idx = 0; idx < regions.length; idx += 1) {
      const r = regions[idx]!;
      if (r.startLine < r.endLine && r.startLine < hunk.oldEnd && hunk.oldStart < r.endLine) {
        overlapped.push(idx);
      }
    }

    if (overlapped.length === 0) {
      const targetIdx = findRegionForPureInsertion(hunk.oldStart);
      const region = regions[targetIdx]!;
      const localPos = Math.max(0, Math.min(region.lines.length, hunk.oldStart - region.startLine));
      splices[targetIdx]!.push({
        localStart: localPos,
        localEnd: localPos,
        replacement: hunk.newLines.slice(),
      });
      continue;
    }

    // Special case: hunk covers append-sep + append cleanly.
    if (
      overlapped.length === 2 &&
      regions[overlapped[0]!]!.kind === "append-sep" &&
      regions[overlapped[1]!]!.kind === "append"
    ) {
      const sepIdx = overlapped[0]!;
      const appIdx = overlapped[1]!;
      const appRegion = regions[appIdx]!;
      const appLocalEnd = Math.min(appRegion.endLine, hunk.oldEnd) - appRegion.startLine;

      if (hunk.newLines.length === 0 && appLocalEnd === appRegion.lines.length) {
        // Entire append block and its blank separator were removed.
        splices[sepIdx]!.push({ localStart: 0, localEnd: 1, replacement: [] });
        splices[appIdx]!.push({
          localStart: 0,
          localEnd: appRegion.lines.length,
          replacement: [],
        });
        continue;
      }

      if (hunk.newLines[0] === "") {
        // Separator blank line was preserved; remaining lines belong to append.
        splices[appIdx]!.push({
          localStart: 0,
          localEnd: appLocalEnd,
          replacement: hunk.newLines.slice(1),
        });
        continue;
      }

      // Separator blank line was deleted so text now touches the preceding main content.
      splices[sepIdx]!.push({ localStart: 0, localEnd: 1, replacement: [] });
      splices[appIdx]!.push({
        localStart: 0,
        localEnd: appLocalEnd,
        replacement: hunk.newLines.slice(),
      });
      continue;
    }

    if (overlapped.length === 1) {
      const idx = overlapped[0]!;
      const region = regions[idx]!;
      const localStart = Math.max(0, hunk.oldStart - region.startLine);
      const localEnd = Math.min(region.lines.length, hunk.oldEnd - region.startLine);
      splices[idx]!.push({
        localStart,
        localEnd,
        replacement: hunk.newLines.slice(),
      });
      continue;
    }

    // Multi-region spanning edit: distribute newLines across non-empty overlapped regions.
    const slices: PartitionSlice[] = overlapped.map((idx) => {
      const r = regions[idx]!;
      const localStart = Math.max(0, hunk.oldStart - r.startLine);
      const localEnd = Math.min(r.lines.length, hunk.oldEnd - r.startLine);
      return {
        segmentIndex: idx,
        oldLines: r.lines.slice(localStart, localEnd),
      };
    });

    const parts = partitionLinesAcrossSlices(slices, hunk.newLines);
    for (let i = 0; i < overlapped.length; i += 1) {
      const idx = overlapped[i]!;
      const r = regions[idx]!;
      const localStart = Math.max(0, hunk.oldStart - r.startLine);
      const localEnd = Math.min(r.lines.length, hunk.oldEnd - r.startLine);
      splices[idx]!.push({
        localStart,
        localEnd,
        replacement: parts[i] ?? [],
      });
    }
  }

  // Apply splices to each region in reverse order so offsets stay valid.
  for (let idx = 0; idx < regions.length; idx += 1) {
    const regionSplices = splices[idx]!;
    if (regionSplices.length === 0) continue;
    const region = regions[idx]!;
    const updated = region.lines.slice();
    regionSplices.sort((a, b) => b.localStart - a.localStart);
    for (const sp of regionSplices) {
      updated.splice(sp.localStart, sp.localEnd - sp.localStart, ...sp.replacement);
    }
    if (!arraysEqual(updated, region.lines)) {
      region.lines = updated;
      region.modified = true;
    }
  }

  // Handle separator deletion where append still has non-empty lines: fold append into preceding main region.
  const sepIndex = regions.findIndex((r) => r.kind === "append-sep");
  const appIndex = regions.findIndex((r) => r.kind === "append");
  if (
    sepIndex >= 0 &&
    appIndex >= 0 &&
    regions[sepIndex]!.lines.length === 0 &&
    regions[appIndex]!.lines.length > 0
  ) {
    const prevMainIdx = sepIndex - 1;
    if (prevMainIdx >= 0) {
      regions[prevMainIdx]!.lines.push(...regions[appIndex]!.lines);
      regions[prevMainIdx]!.modified = true;
      regions[appIndex]!.lines = [];
      regions[appIndex]!.modified = true;
    }
  }

  // Handle single-blank-line slot edge case: `[""]` cannot be distinguished from empty slot `""`.
  // Move a single blank line to an adjacent base region so round-trip stays byte-exact.
  for (let idx = 0; idx < regions.length; idx += 1) {
    const r = regions[idx]!;
    if (r.kind === "slot" && r.modified && r.lines.length === 1 && r.lines[0] === "") {
      const prevRegion = idx > 0 ? regions[idx - 1] : undefined;
      const nextRegion = idx + 1 < regions.length ? regions[idx + 1] : undefined;
      if (prevRegion && prevRegion.kind === "base") {
        prevRegion.lines.push("");
        prevRegion.modified = true;
        r.lines = [];
      } else if (nextRegion && nextRegion.kind === "base") {
        nextRegion.lines.unshift("");
        nextRegion.modified = true;
        r.lines = [];
      }
    }
  }

  // Reconstruct nextBase from baseSplit + modified base regions while preserving all {{slot:...}} lines.
  let baseChanged = false;
  const baseRegionByStart = new Map<number, EditableRegion>();
  for (const r of regions) {
    if (r.kind === "base" && r.baseStartLine !== undefined) {
      baseRegionByStart.set(r.baseStartLine, r);
      if (r.modified) baseChanged = true;
    }
  }

  const nextBaseLines: string[] = [];
  if (baseSplit.lines.length === 0) {
    for (const r of regions) {
      if (r.kind === "base") {
        nextBaseLines.push(...r.lines);
      }
    }
  } else {
    let bIdx = 0;
    while (bIdx < baseSplit.lines.length) {
      const reg = baseRegionByStart.get(bIdx);
      if (reg && reg.baseEndLine !== undefined) {
        nextBaseLines.push(...reg.lines);
        bIdx = reg.baseEndLine;
      } else {
        // Slot placeholder line or untouched base line.
        nextBaseLines.push(baseSplit.lines[bIdx] ?? "");
        bIdx += 1;
      }
    }
  }

  // Determine override mutations.
  let overrideChanged = false;
  const nextOverrideDoc: OverrideDocument = {
    slots: { ...prevOverrideDoc.slots },
    append:
      overrideText === null && defaultOverrideDoc.append.length > 0
        ? defaultOverrideDoc.append
        : prevOverrideDoc.append,
  };

  for (const r of regions) {
    if (r.kind === "slot" && r.modified && r.slotName) {
      nextOverrideDoc.slots[r.slotName] = r.lines.join("\n");
      overrideChanged = true;
    } else if (r.kind === "append" && r.modified) {
      nextOverrideDoc.append = r.lines.join("\n");
      overrideChanged = true;
    }
  }

  let nextBaseTrailing = baseSplit.trailingNewline;
  if (editSplit.trailingNewline !== prevSplit.trailingNewline) {
    nextBaseTrailing = editSplit.trailingNewline;
    baseChanged = true;
  }

  let nextBase = baseChanged ? joinLines(nextBaseLines, nextBaseTrailing) : baseContent;
  let nextOverrideText: string | null = overrideText;

  if (overrideChanged) {
    const serialized = serializeOverrideDocument(nextOverrideDoc);
    if (serialized.length === 0 && overrideText === null && defaultOverrideDoc.append.length === 0) {
      nextOverrideText = null;
    } else {
      nextOverrideText = serialized;
    }
  }

  // Round-trip safety check: verify rendered output matches normEdited byte-for-byte.
  const verify = renderTemplate(nextBase, nextOverrideText, defaultOverrideText, previous.key);
  if (verify.content !== normEdited) {
    // Handle trailing-newline-only mismatch first.
    if (
      verify.content.endsWith("\n") &&
      !normEdited.endsWith("\n") &&
      verify.content.slice(0, -1) === normEdited
    ) {
      nextBase = nextBase.endsWith("\n") ? nextBase.slice(0, -1) : nextBase;
      baseChanged = nextBase !== baseContent;
    } else if (
      !verify.content.endsWith("\n") &&
      normEdited.endsWith("\n") &&
      `${verify.content}\n` === normEdited
    ) {
      nextBase = `${nextBase}\n`;
      baseChanged = nextBase !== baseContent;
    } else {
      // Fallback: if a rare construct (e.g. duplicate slot placeholders edited asymmetrically)
      // prevented exact reconstruction, update base directly while clearing conflicting override.
      nextBase = normEdited;
      baseChanged = nextBase !== baseContent;
      if (overrideText !== null || defaultOverrideDoc.append.length > 0) {
        const hasDefaultSlots = Object.keys(defaultOverrideDoc.slots).length > 0;
        if (hasDefaultSlots || defaultOverrideDoc.append.length > 0) {
          nextOverrideText = "";
        } else {
          nextOverrideText = null;
        }
        overrideChanged = nextOverrideText !== overrideText;
      }
    }
  }

  return {
    nextBase,
    nextOverrideText,
    baseChanged,
    overrideChanged,
  };
}

/**
 * Computes Longest Common Subsequence of two string arrays using Myers diff.
 */
function lcsLines(a: readonly string[], b: readonly string[]): string[] {
  const ops = diffArrays(a, b);
  const common: string[] = [];
  for (const op of ops) {
    if (op.kind === "equal" && op.oldLine !== undefined) {
      common.push(op.oldLine);
    }
  }
  return common;
}

/**
 * Finds the index in `fileLines` for each element of `backbone` (guaranteed subsequence).
 */
function alignToBackbone(backbone: readonly string[], fileLines: readonly string[]): number[] {
  if (backbone.length === 0) return [];
  const ops = diffArrays(backbone, fileLines);
  const positions: number[] = [];
  for (const op of ops) {
    if (op.kind === "equal" && op.newIndex !== undefined) {
      positions.push(op.newIndex);
    }
  }
  if (positions.length === backbone.length) {
    return positions;
  }
  // Greedy fallback (always succeeds because backbone is a subsequence of fileLines).
  const fallback: number[] = [];
  let searchFrom = 0;
  for (const line of backbone) {
    let found = -1;
    for (let i = searchFrom; i < fileLines.length; i += 1) {
      if (fileLines[i] === line) {
        found = i;
        break;
      }
    }
    if (found < 0) {
      throw new Error("Internal error: backbone is not a subsequence of file lines");
    }
    fallback.push(found);
    searchFrom = found + 1;
  }
  return fallback;
}

function slugifySlotName(raw: string): string {
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32)
    .replace(/-+$/g, "");
  return slug;
}

function chooseSlotName(
  precedingCommon: readonly string[],
  variantLines: readonly string[],
  usedNames: Set<string>,
  slotIndex: number,
): string {
  const joinedVariants = variantLines.join("\n").toLowerCase();
  let candidate = "";

  if (/\braster\b|\bgenerate_image\b|\bimage[- ]generation\b/.test(joinedVariants)) {
    candidate = "raster-assets";
  }

  if (!candidate) {
    for (let i = precedingCommon.length - 1; i >= 0; i -= 1) {
      const m = HEADING_RE.exec(precedingCommon[i] ?? "");
      if (m && m[1]) {
        candidate = slugifySlotName(m[1]);
        if (candidate) break;
      }
    }
  }

  if (!candidate) {
    for (const line of variantLines) {
      const m = HEADING_RE.exec(line);
      if (m && m[1]) {
        candidate = slugifySlotName(m[1]);
        if (candidate) break;
      }
    }
  }

  if (!candidate) {
    candidate = `slot-${slotIndex}`;
  }

  if (!usedNames.has(candidate)) {
    usedNames.add(candidate);
    return candidate;
  }

  let suffix = 2;
  while (usedNames.has(`${candidate}-${suffix}`)) {
    suffix += 1;
  }
  const unique = `${candidate}-${suffix}`;
  usedNames.add(unique);
  return unique;
}

/**
 * Extracts a shared `base.md` template with named `{{slot:...}}` placeholders,
 * per-agent `overrides`, and a safe `defaultOverride` from a map of existing agent files.
 * Guarantees byte-for-byte round-trip fidelity for every input key.
 */
export function extractTemplateFromFiles(files: Record<string, string>): {
  baseContent: string;
  overrides: Record<string, string>;
  defaultOverride: string;
} {
  const keys = Object.keys(files);
  if (keys.length === 0) {
    return { baseContent: "", overrides: {}, defaultOverride: "" };
  }

  const normalizedByKey: Record<string, string> = {};
  const splitByKey: Record<string, SplitText> = {};
  for (const key of keys) {
    const norm = normalizeNewlines(files[key] ?? "");
    normalizedByKey[key] = norm;
    splitByKey[key] = splitLines(norm);
  }

  if (keys.length === 1) {
    const onlyKey = keys[0]!;
    return {
      baseContent: normalizedByKey[onlyKey]!,
      overrides: { [onlyKey]: "" },
      defaultOverride: "",
    };
  }

  // Check if all files are completely identical.
  const firstNorm = normalizedByKey[keys[0]!]!;
  if (keys.every((k) => normalizedByKey[k] === firstNorm)) {
    const overrides: Record<string, string> = {};
    for (const k of keys) {
      overrides[k] = "";
    }
    return {
      baseContent: firstNorm,
      overrides,
      defaultOverride: "",
    };
  }

  // Compute multi-file common backbone lines via iterative LCS.
  let backbone: string[] = splitByKey[keys[0]!]!.lines.slice();
  for (let i = 1; i < keys.length; i += 1) {
    backbone = lcsLines(backbone, splitByKey[keys[i]!]!.lines);
    if (backbone.length === 0) break;
  }

  // Align each file to the backbone and compute gaps between common lines.
  const positionsByKey: Record<string, number[]> = {};
  for (const k of keys) {
    positionsByKey[k] = alignToBackbone(backbone, splitByKey[k]!.lines);
  }

  // gaps[g][k] = lines in file k between backbone[g-1] and backbone[g].
  const gaps: Array<Record<string, string[]>> = [];
  for (let g = 0; g <= backbone.length; g += 1) {
    const gapEntry: Record<string, string[]> = {};
    for (const k of keys) {
      const pos = positionsByKey[k]!;
      const fileLines = splitByKey[k]!.lines;
      const start = g === 0 ? 0 : (pos[g - 1]! + 1);
      const end = g === backbone.length ? fileLines.length : pos[g]!;
      gapEntry[k] = fileLines.slice(start, end);
    }
    gaps.push(gapEntry);
  }

  const gapHasDiff = (gap: Record<string, string[]>): boolean =>
    keys.some((k) => (gap[k]?.length ?? 0) > 0);

  const mergeAtCommonIndex = (commonIdx: number): void => {
    const commonLine = backbone[commonIdx]!;
    const leftGap = gaps[commonIdx]!;
    const rightGap = gaps[commonIdx + 1]!;
    for (const k of keys) {
      leftGap[k] = [...(leftGap[k] ?? []), commonLine, ...(rightGap[k] ?? [])];
    }
    backbone.splice(commonIdx, 1);
    gaps.splice(commonIdx + 1, 1);
  };

  // Pass 1: Coalesce blank-line bridges between two adjacent differing gaps.
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < backbone.length; i += 1) {
      if (backbone[i] === "" && gapHasDiff(gaps[i]!) && gapHasDiff(gaps[i + 1]!)) {
        mergeAtCommonIndex(i);
        merged = true;
        break;
      }
    }
  }

  // Pass 2: Eliminate any gap where an agent's slice is a bare single blank line `[""]`
  // (which cannot be distinguished from an empty slot `""` in slotValueToLines).
  let fixedSingleBlank = true;
  while (fixedSingleBlank) {
    fixedSingleBlank = false;
    for (let g = 0; g < gaps.length; g += 1) {
      const gap = gaps[g]!;
      const hasSingleBlank = keys.some((k) => {
        const arr = gap[k];
        return arr !== undefined && arr.length === 1 && arr[0] === "";
      });
      if (!hasSingleBlank) continue;

      if (g < backbone.length && backbone[g] !== "") {
        mergeAtCommonIndex(g);
        fixedSingleBlank = true;
        break;
      }
      if (g > 0 && backbone[g - 1] !== "") {
        mergeAtCommonIndex(g - 1);
        fixedSingleBlank = true;
        break;
      }
      if (g < backbone.length) {
        mergeAtCommonIndex(g);
        fixedSingleBlank = true;
        break;
      }
      if (g > 0) {
        mergeAtCommonIndex(g - 1);
        fixedSingleBlank = true;
        break;
      }
    }
  }

  // Build base lines, per-key override docs, and defaultOverride doc.
  const baseLines: string[] = [];
  const overrideDocs: Record<string, OverrideDocument> = {};
  for (const k of keys) {
    overrideDocs[k] = { slots: {}, append: "" };
  }
  const defaultDoc: OverrideDocument = { slots: {}, append: "" };

  const usedSlotNames = new Set<string>();
  for (const line of backbone) {
    const existing = SLOT_PLACEHOLDER_RE.exec(line.trim());
    if (existing && existing[1]) {
      usedSlotNames.add(existing[1]);
    }
  }

  let slotCounter = 0;
  for (let g = 0; g <= backbone.length; g += 1) {
    const gap = gaps[g]!;
    if (gapHasDiff(gap)) {
      slotCounter += 1;
      const variantLines: string[] = [];
      for (const k of keys) {
        for (const line of gap[k] ?? []) {
          variantLines.push(line);
        }
      }
      const precedingCommon = backbone.slice(0, g);
      const slotName = chooseSlotName(precedingCommon, variantLines, usedSlotNames, slotCounter);

      baseLines.push(`{{slot:${slotName}}}`);
      defaultDoc.slots[slotName] = "";

      for (const k of keys) {
        const agentLines = gap[k] ?? [];
        if (agentLines.length > 0) {
          overrideDocs[k]!.slots[slotName] = agentLines.join("\n");
        } else {
          overrideDocs[k]!.slots[slotName] = "";
        }
      }
    }

    if (g < backbone.length) {
      baseLines.push(backbone[g]!);
    }
  }

  // Determine trailing newline from non-empty files.
  const nonEmptySplits = keys
    .map((k) => splitByKey[k]!)
    .filter((s) => s.lines.length > 0);
  const trailingNewline =
    nonEmptySplits.length > 0 ? nonEmptySplits.every((s) => s.trailingNewline) : false;

  const baseContent = joinLines(baseLines, trailingNewline);
  const defaultOverride = serializeOverrideDocument(defaultDoc);
  const overrides: Record<string, string> = {};
  for (const k of keys) {
    overrides[k] = serializeOverrideDocument(overrideDocs[k]!);
  }

  return {
    baseContent,
    overrides,
    defaultOverride,
  };
}

interface MergeCluster {
  kind: "clean" | "conflict";
  lines?: string[];
  id?: string;
  baseLines?: string[];
  localLines?: string[];
  remoteLines?: string[];
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  if (aStart === aEnd && bStart === bEnd) {
    return aStart === bStart;
  }
  return aStart < bEnd && bStart < aEnd;
}

function applyChangesToBaseSlice(
  baseLines: readonly string[],
  sliceStart: number,
  sliceEnd: number,
  changes: readonly ChangeHunk[],
): string[] {
  const out: string[] = [];
  let cursor = sliceStart;
  for (const ch of changes) {
    for (let i = cursor; i < ch.oldStart; i += 1) {
      out.push(baseLines[i] ?? "");
    }
    for (const nl of ch.newLines) {
      out.push(nl);
    }
    cursor = ch.oldEnd;
  }
  for (let i = cursor; i < sliceEnd; i += 1) {
    out.push(baseLines[i] ?? "");
  }
  return out;
}

function computeThreeWayClusters(
  baseText: string,
  localText: string,
  remoteText: string,
): { clusters: MergeCluster[]; trailingNewline: boolean } {
  const baseSplit = splitLines(baseText);
  const localSplit = splitLines(localText);
  const remoteSplit = splitLines(remoteText);

  let trailingNewline: boolean;
  if (localSplit.trailingNewline === remoteSplit.trailingNewline) {
    trailingNewline = localSplit.trailingNewline;
  } else if (localSplit.trailingNewline !== baseSplit.trailingNewline) {
    trailingNewline = localSplit.trailingNewline;
  } else {
    trailingNewline = remoteSplit.trailingNewline;
  }

  const localChanges = opsToChangeHunks(diffArrays(baseSplit.lines, localSplit.lines));
  const remoteChanges = opsToChangeHunks(diffArrays(baseSplit.lines, remoteSplit.lines));

  const clusters: MergeCluster[] = [];
  let li = 0;
  let ri = 0;
  let baseCursor = 0;
  let conflictCounter = 0;

  while (li < localChanges.length || ri < remoteChanges.length) {
    const nextL = li < localChanges.length ? localChanges[li]! : null;
    const nextR = ri < remoteChanges.length ? remoteChanges[ri]! : null;

    // Pick whichever change starts earlier (preferring empty insertion before non-empty at same point).
    let takeLocalFirst: boolean;
    if (nextL && !nextR) {
      takeLocalFirst = true;
    } else if (!nextL && nextR) {
      takeLocalFirst = false;
    } else {
      if (nextL!.oldStart !== nextR!.oldStart) {
        takeLocalFirst = nextL!.oldStart < nextR!.oldStart;
      } else {
        takeLocalFirst = nextL!.oldEnd <= nextR!.oldEnd;
      }
    }

    const clusterLocal: ChangeHunk[] = [];
    const clusterRemote: ChangeHunk[] = [];
    let clusterStart: number;
    let clusterEnd: number;

    if (takeLocalFirst) {
      clusterLocal.push(nextL!);
      clusterStart = nextL!.oldStart;
      clusterEnd = nextL!.oldEnd;
      li += 1;
    } else {
      clusterRemote.push(nextR!);
      clusterStart = nextR!.oldStart;
      clusterEnd = nextR!.oldEnd;
      ri += 1;
    }

    // Expand cluster with any overlapping changes on either side.
    let grew = true;
    while (grew) {
      grew = false;
      while (li < localChanges.length) {
        const cand = localChanges[li]!;
        if (rangesOverlap(clusterStart, clusterEnd, cand.oldStart, cand.oldEnd)) {
          clusterLocal.push(cand);
          clusterStart = Math.min(clusterStart, cand.oldStart);
          clusterEnd = Math.max(clusterEnd, cand.oldEnd);
          li += 1;
          grew = true;
        } else {
          break;
        }
      }
      while (ri < remoteChanges.length) {
        const cand = remoteChanges[ri]!;
        if (rangesOverlap(clusterStart, clusterEnd, cand.oldStart, cand.oldEnd)) {
          clusterRemote.push(cand);
          clusterStart = Math.min(clusterStart, cand.oldStart);
          clusterEnd = Math.max(clusterEnd, cand.oldEnd);
          ri += 1;
          grew = true;
        } else {
          break;
        }
      }
    }

    // Emit unchanged base lines before this cluster.
    if (clusterStart > baseCursor) {
      clusters.push({
        kind: "clean",
        lines: baseSplit.lines.slice(baseCursor, clusterStart),
      });
    }

    if (clusterLocal.length > 0 && clusterRemote.length === 0) {
      const localSlice = applyChangesToBaseSlice(
        baseSplit.lines,
        clusterStart,
        clusterEnd,
        clusterLocal,
      );
      clusters.push({ kind: "clean", lines: localSlice });
    } else if (clusterRemote.length > 0 && clusterLocal.length === 0) {
      const remoteSlice = applyChangesToBaseSlice(
        baseSplit.lines,
        clusterStart,
        clusterEnd,
        clusterRemote,
      );
      clusters.push({ kind: "clean", lines: remoteSlice });
    } else {
      const baseSlice = baseSplit.lines.slice(clusterStart, clusterEnd);
      const localSlice = applyChangesToBaseSlice(
        baseSplit.lines,
        clusterStart,
        clusterEnd,
        clusterLocal,
      );
      const remoteSlice = applyChangesToBaseSlice(
        baseSplit.lines,
        clusterStart,
        clusterEnd,
        clusterRemote,
      );

      if (arraysEqual(localSlice, remoteSlice)) {
        clusters.push({ kind: "clean", lines: localSlice });
      } else {
        conflictCounter += 1;
        clusters.push({
          kind: "conflict",
          id: `conflict-${conflictCounter}`,
          baseLines: baseSlice,
          localLines: localSlice,
          remoteLines: remoteSlice,
        });
      }
    }

    baseCursor = clusterEnd;
  }

  if (baseCursor < baseSplit.lines.length) {
    clusters.push({
      kind: "clean",
      lines: baseSplit.lines.slice(baseCursor),
    });
  }

  return { clusters, trailingNewline };
}

/**
 * Performs a 3-way line merge (base vs local vs remote).
 * Non-overlapping edits and identical edits on both sides merge automatically.
 * Overlapping conflicting edits produce ConflictHunk records and conflict markers in `merged`.
 */
export function mergeThreeWay(
  base: string,
  local: string,
  remote: string,
): { merged: string; hasConflict: boolean; hunks: ConflictHunk[] } {
  const normBase = normalizeNewlines(base);
  const normLocal = normalizeNewlines(local);
  const normRemote = normalizeNewlines(remote);

  if (normLocal === normRemote) {
    return { merged: normLocal, hasConflict: false, hunks: [] };
  }
  if (normLocal === normBase) {
    return { merged: normRemote, hasConflict: false, hunks: [] };
  }
  if (normRemote === normBase) {
    return { merged: normLocal, hasConflict: false, hunks: [] };
  }

  const { clusters, trailingNewline } = computeThreeWayClusters(normBase, normLocal, normRemote);
  const mergedLines: string[] = [];
  const hunks: ConflictHunk[] = [];

  for (const cluster of clusters) {
    if (cluster.kind === "clean") {
      for (const line of cluster.lines ?? []) {
        mergedLines.push(line);
      }
    } else {
      const startLine = mergedLines.length;
      const localLines = cluster.localLines ?? [];
      const remoteLines = cluster.remoteLines ?? [];
      const baseLines = cluster.baseLines ?? [];
      const id = cluster.id ?? `conflict-${hunks.length + 1}`;

      hunks.push({
        id,
        baseLines,
        localLines,
        remoteLines,
        startLine,
      });

      mergedLines.push("<<<<<<< LOCAL");
      for (const line of localLines) {
        mergedLines.push(line);
      }
      mergedLines.push("=======");
      for (const line of remoteLines) {
        mergedLines.push(line);
      }
      mergedLines.push(">>>>>>> REMOTE");
    }
  }

  return {
    merged: joinLines(mergedLines, trailingNewline),
    hasConflict: hunks.length > 0,
    hunks,
  };
}

/**
 * Applies user conflict resolution choices (`"local"`, `"remote"`, `"both"`, or custom text)
 * to a 3-way merge and returns the resolved document.
 */
export function applyConflictResolutions(
  base: string,
  local: string,
  remote: string,
  hunks: ConflictHunk[],
  choices: Record<string, "local" | "remote" | "both" | string>,
): string {
  const normBase = normalizeNewlines(base);
  const normLocal = normalizeNewlines(local);
  const normRemote = normalizeNewlines(remote);

  if (normLocal === normRemote) return normLocal;
  if (normLocal === normBase) return normRemote;
  if (normRemote === normBase) return normLocal;

  const { clusters, trailingNewline } = computeThreeWayClusters(normBase, normLocal, normRemote);
  const outLines: string[] = [];
  let conflictIdx = 0;

  for (const cluster of clusters) {
    if (cluster.kind === "clean") {
      for (const line of cluster.lines ?? []) {
        outLines.push(line);
      }
      continue;
    }

    const mappedHunk = hunks[conflictIdx];
    const id = mappedHunk?.id ?? cluster.id ?? `conflict-${conflictIdx + 1}`;
    conflictIdx += 1;

    const choice = choices[id];
    const localLines = cluster.localLines ?? [];
    const remoteLines = cluster.remoteLines ?? [];

    if (choice === "local") {
      outLines.push(...localLines);
    } else if (choice === "remote") {
      outLines.push(...remoteLines);
    } else if (choice === "both") {
      outLines.push(...localLines, ...remoteLines);
    } else if (choice !== undefined) {
      const customLines = splitLines(choice).lines;
      outLines.push(...customLines);
    } else {
      outLines.push("<<<<<<< LOCAL");
      outLines.push(...localLines);
      outLines.push("=======");
      outLines.push(...remoteLines);
      outLines.push(">>>>>>> REMOTE");
    }
  }

  return joinLines(outLines, trailingNewline);
}
