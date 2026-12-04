// Finds `// @tasks.pin`, `// @tasks.icon` and `// @tasks.detail` comments and decides which task each one belongs to.
import { createScanner, SyntaxKind, type Node } from 'jsonc-parser';
import { ICON_ID_PATTERN, type ParseWarning, type PinComment, type Position, type TaskIcon } from '../model';
import type { LineIndex } from './text';

/**
 * Matches a line comment that starts with `@tasks.<name>`. Group 2 is the rest of the line: empty, `=<value>`,
 * or anything else, which is a value written without `=`. Every such line is a tag line, so a typo warns
 * at its own line and doesn't break the stack.
 */
const TAG_LINE = /^\/\/\s*@tasks\.(\w+)(.*)$/;
/** The rest of a tag line that holds a value: `=` and the value. */
const VALUE_PART = /^\s*=(.*)$/;
const KNOWN_TAGS = ['pin', 'icon', 'detail'] as const;
/** The known tags as the unknown-tag warning lists them. */
const KNOWN_TAG_LIST = KNOWN_TAGS.map((tag) => `@tasks.${tag}`).join(', ');

/** A block comment that mentions a known tag as a word. */
const BLOCK_TAG = new RegExp(`@tasks\\.(?:${KNOWN_TAGS.join('|')})(?=$|[\\s=*])`);
/** A whole codicon id, by the rule the UI uses to draw `$(id)`. */
const ICON_ID = new RegExp(`^${ICON_ID_PATTERN}$`);
/** An icon id wrapped like `$(tools)`. */
const ICON_WRAPPER = /^\$\((.*)\)$/;

/** The example each tag's missing-`=` warning shows. */
const MISSING_EQUALS_EXAMPLE: Readonly<Record<KnownTag, string>> = {
  pin: 'build',
  icon: 'tools',
  detail: 'Builds the app',
};

/** The name of a tag this extension reads. */
type KnownTag = (typeof KNOWN_TAGS)[number];

/** What the tag lines above one task set. The icon has no color: it takes the color of the icon it replaces. */
export interface CommentTags {
  pin?: PinComment;
  icon?: TaskIcon;
  detail?: string;
}

/** The comment tags found in a file. */
export interface CommentTagScan {
  /** Tags by the index of the task element they stand above. */
  tags: Map<number, CommentTags>;
  warnings: ParseWarning[];
}

/** A comment token and where it starts in the source. */
interface Comment {
  offset: number;
  text: string;
  block: boolean;
}

/** A line comment of the form `// @tasks.<name>` or `// @tasks.<name>=<value>`. */
interface TagLine {
  name: string;
  /** The text after `=`, trimmed. Undefined when there is no `=`. */
  value: string | undefined;
  /** True for `// @tasks.icon tools` or `// @tasks.icon:tools`: a value written without `=`. */
  missingEquals: boolean;
  offset: number;
  /** Where the comment starts. Warnings and pins point here. */
  position: Position;
  /** True when only whitespace comes before the `//` on its line. Only such lines can form a stack. */
  startsLine: boolean;
}

/** What the placement checks need to know about the file. */
interface FileLayout {
  /** Where the tasks array starts and ends, or undefined when the file has none. */
  arrayRange: { start: number; end: number } | undefined;
  /** Start offsets of the elements, in file order. Read once so placing a tag never touches the nodes again. */
  elementStarts: readonly number[];
  /** End offsets of the elements, in the same order. */
  elementEnds: readonly number[];
  /** The element each stack line belongs to, or undefined for a line that is not directly above a task. */
  targetByLine: ReadonlyMap<number, number | undefined>;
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

/** The tag line a line comment is, or undefined when it is a plain comment. */
function readTagLine(comment: Comment, text: string, lines: LineIndex): TagLine | undefined {
  const match = TAG_LINE.exec(comment.text);
  if (!match?.[1]) {
    return undefined;
  }
  const rest = match[2] ?? '';
  const value = VALUE_PART.exec(rest)?.[1]?.trim();
  const position = lines.positionAt(comment.offset);
  return {
    name: match[1],
    value,
    missingEquals: value === undefined && rest.trim() !== '',
    offset: comment.offset,
    position,
    startsLine: text.slice(lines.lineStart(position.line), comment.offset).trim() === '',
  };
}

/** Whether `name` is one of the tags this extension reads. */
function isKnownTag(name: string): name is KnownTag {
  return (KNOWN_TAGS as readonly string[]).includes(name);
}

/**
 * Attaches each valid tag line to the element of `tasksArray` below its stack: the element that starts on the next
 * line, or the one the next tag line points to. Every other tag line is dropped with a warning that says why.
 */
export function scanCommentTags(text: string, lines: LineIndex, tasksArray: Node | undefined): CommentTagScan {
  const tags = new Map<number, CommentTags>();
  const warnings: ParseWarning[] = [];
  const tagLines = collectTagLines(text, lines, warnings);
  const layout = describeLayout(lines, tasksArray, tagLines);

  for (const tagLine of tagLines) {
    const { position } = tagLine;
    if (!isKnownTag(tagLine.name)) {
      warnings.push({ message: `Unknown comment tag @tasks.${tagLine.name} ignored. Known tags: ${KNOWN_TAG_LIST}.`, position });
      continue;
    }

    const placement = placeTag(layout, tagLine);
    if (placement.reason !== undefined) {
      warnings.push({ message: `@tasks.${tagLine.name} ignored: ${placement.reason}.`, position });
      continue;
    }
    if (tagLine.missingEquals) {
      const example = MISSING_EQUALS_EXAMPLE[tagLine.name];
      warnings.push({ message: `@tasks.${tagLine.name} ignored: write it with =, like // @tasks.${tagLine.name}=${example}.`, position });
      continue;
    }
    const read = readValue(tagLine.name, tagLine.value, position);
    if (read.problem !== undefined) {
      warnings.push({ message: read.problem, position });
      continue;
    }
    // Checked after the value, so a corrected line below a broken one still applies. The first valid line wins.
    const found = tags.get(placement.elementIndex);
    if (found?.[tagLine.name] !== undefined) {
      warnings.push({ message: `Duplicate @tasks.${tagLine.name} ignored. The first valid one in the stack is used.`, position });
      continue;
    }
    tags.set(placement.elementIndex, { ...found, ...read.found });
  }
  return { tags, warnings };
}

/** The tag lines of `text` in file order. Block comments that mention a tag get a warning in `warnings` instead. */
function collectTagLines(text: string, lines: LineIndex, warnings: ParseWarning[]): TagLine[] {
  const tagLines: TagLine[] = [];
  for (const comment of scanComments(text)) {
    if (comment.block) {
      if (BLOCK_TAG.test(comment.text)) {
        warnings.push({ message: 'Comment tags must be line comments, like // @tasks.pin. This block comment is ignored.', position: lines.positionAt(comment.offset) });
      }
      continue;
    }
    const tagLine = readTagLine(comment, text, lines);
    if (tagLine) {
      tagLines.push(tagLine);
    }
  }
  return tagLines;
}

/** Where the tasks, and the tag lines that can stack above them, sit in the file. Reads the nodes once. */
function describeLayout(lines: LineIndex, tasksArray: Node | undefined, tagLines: readonly TagLine[]): FileLayout {
  const elements = tasksArray?.type === 'array' ? (tasksArray.children ?? []) : [];
  const elementStarts: number[] = [];
  const elementEnds: number[] = [];
  const elementAtLine = new Map<number, number>();
  elements.forEach((element, index) => {
    elementStarts.push(element.offset);
    elementEnds.push(element.offset + element.length);
    const line = lines.positionAt(element.offset).line;
    // With two tasks on one line, a stack above it belongs to the first.
    if (!elementAtLine.has(line)) {
      elementAtLine.set(line, index);
    }
  });
  const stackLines = tagLines.filter((tagLine) => tagLine.startsLine).map((tagLine) => tagLine.position.line);
  return {
    arrayRange: tasksArray && { start: tasksArray.offset, end: tasksArray.offset + tasksArray.length },
    elementStarts,
    elementEnds,
    targetByLine: findTargets(stackLines, elementAtLine),
  };
}

/**
 * The element each stack line belongs to: the one that starts on the next line, or the one the next stack line points
 * to. `stackLines` are in file order, so walking them backwards finds each target from the one below it.
 */
function findTargets(stackLines: readonly number[], elementAtLine: ReadonlyMap<number, number>): Map<number, number | undefined> {
  const targets = new Map<number, number | undefined>();
  const isStackLine = new Set(stackLines);
  for (const line of [...stackLines].reverse()) {
    const next = line + 1;
    const startsHere = elementAtLine.get(next);
    targets.set(line, startsHere ?? (isStackLine.has(next) ? targets.get(next) : undefined));
  }
  return targets;
}

/** Either why a tag line is ignored, or the index of the task it belongs to. */
type Placement = { reason: string; elementIndex?: undefined } | { reason?: undefined; elementIndex: number };

/** Checks the placement rules in order and returns the first one the tag line breaks, or the element it belongs to. */
function placeTag(layout: FileLayout, tagLine: TagLine): Placement {
  const { arrayRange } = layout;
  if (!tagLine.startsLine) {
    return { reason: 'it comes after other text on its line' };
  }
  if (!arrayRange || tagLine.offset <= arrayRange.start || tagLine.offset >= arrayRange.end) {
    return { reason: 'it is outside the tasks array' };
  }
  if (isInsideElement(layout, tagLine.offset)) {
    return { reason: 'it is inside a task' };
  }
  const elementIndex = layout.targetByLine.get(tagLine.position.line);
  if (elementIndex === undefined) {
    return { reason: 'it must be on the line directly above a task' };
  }
  return { elementIndex };
}

/** Whether `offset` falls inside one of the elements. Binary search: the elements don't overlap and are in file order. */
function isInsideElement(layout: FileLayout, offset: number): boolean {
  const { elementStarts, elementEnds } = layout;
  let low = 0;
  let high = elementStarts.length - 1;
  let last = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if ((elementStarts[middle] ?? Infinity) <= offset) {
      last = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return last >= 0 && offset < (elementEnds[last] ?? -Infinity);
}

/** Either why a tag value is ignored, or what the tag sets. */
type Read = { problem: string; found?: undefined } | { problem?: undefined; found: CommentTags };

/** Reads the value of a tag line that is in the right place. `value` is undefined when the line has no `=`. */
function readValue(tag: KnownTag, value: string | undefined, position: Position): Read {
  switch (tag) {
    case 'pin':
      return { found: { pin: { ...(value && { name: value }), position } } };
    case 'icon':
      return readIcon(value);
    case 'detail':
      return value ? { found: { detail: value } } : { problem: '@tasks.detail ignored: the detail text is empty.' };
  }
}

/** Reads an icon id like `tools`, `$(tools)` or `sync~spin`. It is not checked against a list of codicons. */
function readIcon(value: string | undefined): Read {
  if (!value) {
    return { problem: '@tasks.icon ignored: the icon id is empty.' };
  }
  const id = ICON_WRAPPER.exec(value)?.[1] ?? value;
  if (!ICON_ID.test(id)) {
    return { problem: `@tasks.icon ignored: "${value}" is not a codicon id. Write an id like tools, $(tools) or sync~spin.` };
  }
  return { found: { icon: { id } } };
}
