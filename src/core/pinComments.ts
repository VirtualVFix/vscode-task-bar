// Finds `// @tasks.pin` comments and decides which task each one belongs to.
import { createScanner, SyntaxKind, type Node } from 'jsonc-parser';
import type { ParseWarning, PinComment } from '../model';
import type { LineIndex } from './text';

/** Matches a whole line comment that is a pin comment. `@tasks.pinned` and `@tasks.pin foo` don't match. */
const LINE_PIN = /^\/\/\s*@tasks\.pin(?:\s*=\s*(.*))?\s*$/;
/** A block comment that mentions the pin tag as a word. */
const BLOCK_PIN = /@tasks\.pin(?=$|[\s=*])/;

/** The pin comments found in a file. */
export interface PinScan {
  /** Pin comments by the index of the task element right below them. */
  pins: Map<number, PinComment>;
  warnings: ParseWarning[];
}

/** A comment token and where it starts in the source. */
interface Comment {
  offset: number;
  text: string;
  block: boolean;
}

/** Every line and block comment of `text`, in file order. */
function scanComments(text: string): Comment[] {
  const scanner = createScanner(text, false);
  const comments: Comment[] = [];
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    if (kind === SyntaxKind.LineCommentTrivia || kind === SyntaxKind.BlockCommentTrivia) {
      // getTokenValue() returns the wrong text for comments in jsonc-parser 3.3, so slice the source.
      const offset = scanner.getTokenOffset();
      comments.push({ offset, text: text.slice(offset, offset + scanner.getTokenLength()), block: kind === SyntaxKind.BlockCommentTrivia });
    }
  }
  return comments;
}

/**
 * Attaches each valid pin comment to the element of `tasksArray` that starts on the next line.
 * Every other pin comment is dropped with a warning that says why.
 */
export function scanPinComments(text: string, lines: LineIndex, tasksArray: Node | undefined): PinScan {
  const pins = new Map<number, PinComment>();
  const warnings: ParseWarning[] = [];
  const elements = tasksArray?.type === 'array' ? (tasksArray.children ?? []) : [];

  for (const comment of scanComments(text)) {
    const position = lines.positionAt(comment.offset);
    if (comment.block) {
      if (BLOCK_PIN.test(comment.text)) {
        warnings.push({ message: 'Pin comments must be line comments (// @tasks.pin). This block comment is ignored.', position });
      }
      continue;
    }
    const match = LINE_PIN.exec(comment.text);
    if (!match) {
      continue;
    }

    const placement = placePin(text, lines, tasksArray, elements, comment.offset);
    if (placement.reason !== undefined) {
      warnings.push({ message: `Pin comment ignored: ${placement.reason}.`, position });
      continue;
    }
    const name = match[1]?.trim();
    pins.set(placement.elementIndex, { ...(name && { name }), position });
  }
  return { pins, warnings };
}

/** Either why a pin comment is ignored, or the index of the task it pins. */
type Placement = { reason: string; elementIndex?: undefined } | { reason?: undefined; elementIndex: number };

/** Checks the placement rules in order and returns the first one the comment breaks, or the element it pins. */
function placePin(text: string, lines: LineIndex, tasksArray: Node | undefined, elements: readonly Node[], offset: number): Placement {
  const line = lines.positionAt(offset).line;
  if (text.slice(lines.lineStart(line), offset).trim() !== '') {
    return { reason: 'it comes after other text on its line' };
  }
  if (!tasksArray || offset <= tasksArray.offset || offset >= tasksArray.offset + tasksArray.length) {
    return { reason: 'it is outside the tasks array' };
  }
  if (elements.some((element) => offset >= element.offset && offset < element.offset + element.length)) {
    return { reason: 'it is inside a task' };
  }
  const elementIndex = elements.findIndex((element) => lines.positionAt(element.offset).line === line + 1);
  if (elementIndex < 0) {
    return { reason: 'it must be on the line directly above a task' };
  }
  return { elementIndex };
}
