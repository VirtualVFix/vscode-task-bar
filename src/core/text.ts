// Offsets to line and character positions. No `vscode` import.
import type { Position } from '../model';

/** Maps text offsets to 0-based positions. Lines end at `\n`, `\r\n` or a lone `\r`, like in VS Code. */
export interface LineIndex {
  /** Line and character (UTF-16 code units) of `offset`. */
  positionAt(offset: number): Position;
  /** Offset where `line` starts. */
  lineStart(line: number): number;
}

/** Builds the line table of `text` once, so each lookup is a binary search. */
export function createLineIndex(text: string): LineIndex {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 13 && text.charCodeAt(i + 1) === 10) {
      i++;
    }
    if (code === 10 || code === 13) {
      starts.push(i + 1);
    }
  }

  return {
    positionAt(offset: number): Position {
      let low = 0;
      let high = starts.length - 1;
      while (low < high) {
        const middle = Math.ceil((low + high) / 2);
        if ((starts[middle] ?? 0) <= offset) {
          low = middle;
        } else {
          high = middle - 1;
        }
      }
      return { line: low, character: offset - (starts[low] ?? 0) };
    },
    lineStart(line: number): number {
      return starts[line] ?? text.length;
    },
  };
}
