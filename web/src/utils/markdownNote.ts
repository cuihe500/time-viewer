export type MarkdownInlineToken =
  | { type: "text"; text: string }
  | { type: "strong"; text: string }
  | { type: "em"; text: string }
  | { type: "code"; text: string }
  | { type: "link"; label: string; url: string };

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3; tokens: MarkdownInlineToken[] }
  | { type: "paragraph"; tokens: MarkdownInlineToken[] }
  | { type: "blockquote"; tokens: MarkdownInlineToken[] }
  | { type: "ul"; items: MarkdownInlineToken[][] }
  | { type: "ol"; items: MarkdownInlineToken[][] }
  | { type: "checklist"; items: { lineIndex: number; done: boolean; tokens: MarkdownInlineToken[] }[] }
  | { type: "code"; lang: string; code: string };

export type MarkdownSnippetKind =
  | "h1"
  | "h2"
  | "h3"
  | "bold"
  | "italic"
  | "strike"
  | "highlight"
  | "inlineCode"
  | "quote"
  | "ul"
  | "ol"
  | "check"
  | "code"
  | "table"
  | "hr"
  | "link";

export interface MarkdownHeadingItem {
  index: number;
  level: 1 | 2 | 3 | 4;
  text: string;
  lineIndex: number;
}

export interface NoteContentStats {
  chars: number;
  words: number;
  lines: number;
  tasksTotal: number;
  tasksDone: number;
}

const TRAILING_PUNCT_RE = /[.,;:!?，。；：！？）】》」』"']+$/;

function trimUrlTrailing(rawUrl: string): { url: string; trailing: string } {
  let url = rawUrl;
  let trailing = "";
  while (url.length > 0) {
    const match = url.match(TRAILING_PUNCT_RE);
    if (!match) break;
    const ch = match[0].slice(-1);
    if (ch === ")" && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) {
      break;
    }
    trailing = ch + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

export function parseInlineMarkdown(raw: string): MarkdownInlineToken[] {
  const tokens: MarkdownInlineToken[] = [];
  const pattern =
    /(`[^`\n]+`)|(\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\))|(\*\*([^*\n]+)\*\*)|(\*([^*\n]+)\*)|(https?:\/\/[^\s<>\u3000-\u303F\uFF00-\uFFEF\u4E00-\u9FFF]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", text: raw.slice(lastIndex, match.index) });
    }
    if (match[1]) {
      tokens.push({ type: "code", text: match[1].slice(1, -1) });
    } else if (match[2]) {
      tokens.push({ type: "link", label: match[3], url: match[4] });
    } else if (match[5]) {
      tokens.push({ type: "strong", text: match[6] });
    } else if (match[7]) {
      tokens.push({ type: "em", text: match[8] });
    } else if (match[9]) {
      const { url, trailing } = trimUrlTrailing(match[9]);
      if (url.length > 8) {
        tokens.push({ type: "link", label: url, url });
        if (trailing) tokens.push({ type: "text", text: trailing });
      } else {
        tokens.push({ type: "text", text: match[9] });
      }
    }
    lastIndex = pattern.lastIndex;
  }

  if (lastIndex < raw.length) {
    tokens.push({ type: "text", text: raw.slice(lastIndex) });
  }
  return tokens;
}

export function parseMarkdownBlocks(raw: string): MarkdownBlock[] {
  const normalized = (raw ?? "").replace(/\r\n/g, "\n");
  if (!normalized.trim()) return [];

  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let inCode = false;
  let codeLang = "";
  let codeLines: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      if (!inCode) {
        inCode = true;
        codeLang = trimmed.slice(3).trim();
        codeLines = [];
      } else {
        blocks.push({ type: "code", lang: codeLang || "text", code: codeLines.join("\n") });
        inCode = false;
        codeLang = "";
        codeLines = [];
      }
      continue;
    }

    if (inCode) {
      codeLines.push(line);
      continue;
    }

    if (!trimmed) continue;

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      blocks.push({
        type: "heading",
        level: headingMatch[1].length as 1 | 2 | 3,
        tokens: parseInlineMarkdown(headingMatch[2]),
      });
      continue;
    }

    const quoteMatch = line.match(/^>\s?(.*)$/);
    if (quoteMatch) {
      blocks.push({
        type: "blockquote",
        tokens: parseInlineMarkdown(quoteMatch[1]),
      });
      continue;
    }

    const checkMatch = line.match(/^[-*]\s+\[([ xX])\]\s+(.*)$/);
    if (checkMatch) {
      const item = {
        lineIndex: i,
        done: checkMatch[1].toLowerCase() === "x",
        tokens: parseInlineMarkdown(checkMatch[2]),
      };
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === "checklist") {
        prev.items.push(item);
      } else {
        blocks.push({ type: "checklist", items: [item] });
      }
      continue;
    }

    const ulMatch = line.match(/^[-*]\s+(.+)$/);
    if (ulMatch) {
      const tokens = parseInlineMarkdown(ulMatch[1]);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === "ul") {
        prev.items.push(tokens);
      } else {
        blocks.push({ type: "ul", items: [tokens] });
      }
      continue;
    }

    const olMatch = line.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      const tokens = parseInlineMarkdown(olMatch[1]);
      const prev = blocks[blocks.length - 1];
      if (prev && prev.type === "ol") {
        prev.items.push(tokens);
      } else {
        blocks.push({ type: "ol", items: [tokens] });
      }
      continue;
    }

    blocks.push({
      type: "paragraph",
      tokens: parseInlineMarkdown(line),
    });
  }

  if (inCode) {
    blocks.push({ type: "code", lang: codeLang || "text", code: codeLines.join("\n") });
  }

  return blocks;
}

export function toggleMarkdownChecklistLine(content: string, lineIndex: number): string {
  const hasCrlf = content.includes("\r\n");
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  if (lineIndex < 0 || lineIndex >= lines.length) return content;
  lines[lineIndex] = lines[lineIndex].replace(/^([-*]\s+\[)([ xX])(\]\s+)/, (_, p1, mark, p3) => {
    return `${p1}${mark.toLowerCase() === "x" ? " " : "x"}${p3}`;
  });
  return lines.join(hasCrlf ? "\r\n" : "\n");
}

export function applyMarkdownSnippet(
  value: string,
  start: number,
  end: number,
  kind: MarkdownSnippetKind,
): { value: string; selectionStart: number; selectionEnd: number } {
  const sel = value.slice(start, end);
  const needsLeadingNewline = start > 0 && value[start - 1] !== "\n";
  const lead = needsLeadingNewline ? "\n" : "";

  let insert = "";
  let caretStart = start;
  let caretEnd = start;

  if (kind === "h1") {
    const inner = sel || "一级标题";
    insert = `${lead}# ${inner}`;
    caretStart = start + lead.length + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "h2") {
    const inner = sel || "小节标题";
    insert = `${lead}## ${inner}`;
    caretStart = start + lead.length + 3;
    caretEnd = caretStart + inner.length;
  } else if (kind === "h3") {
    const inner = sel || "子标题";
    insert = `${lead}### ${inner}`;
    caretStart = start + lead.length + 4;
    caretEnd = caretStart + inner.length;
  } else if (kind === "bold") {
    const inner = sel || "重点内容";
    insert = `**${inner}**`;
    caretStart = start + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "italic") {
    const inner = sel || "斜体内容";
    insert = `*${inner}*`;
    caretStart = start + 1;
    caretEnd = caretStart + inner.length;
  } else if (kind === "strike") {
    const inner = sel || "删除内容";
    insert = `~~${inner}~~`;
    caretStart = start + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "highlight") {
    const inner = sel || "高亮内容";
    insert = `==${inner}==`;
    caretStart = start + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "inlineCode") {
    const inner = sel || "code";
    insert = `\`${inner}\``;
    caretStart = start + 1;
    caretEnd = caretStart + inner.length;
  } else if (kind === "quote") {
    const inner = sel || "引用内容";
    insert = `${lead}> ${inner}`;
    caretStart = start + lead.length + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "ul") {
    const inner = sel || "列表项";
    insert = `${lead}- ${inner}`;
    caretStart = start + lead.length + 2;
    caretEnd = caretStart + inner.length;
  } else if (kind === "ol") {
    const inner = sel || "列表项";
    insert = `${lead}1. ${inner}`;
    caretStart = start + lead.length + 3;
    caretEnd = caretStart + inner.length;
  } else if (kind === "check") {
    const inner = sel || "待办事项";
    insert = `${lead}- [ ] ${inner}`;
    caretStart = start + lead.length + 6;
    caretEnd = caretStart + inner.length;
  } else if (kind === "code") {
    const inner = sel || "代码或命令";
    insert = `${lead}\`\`\`\n${inner}\n\`\`\``;
    caretStart = start + lead.length + 4;
    caretEnd = caretStart + inner.length;
  } else if (kind === "table") {
    const tableBlock = "| 列 1 | 列 2 | 列 3 |\n| --- | --- | --- |\n| 内容 | 内容 | 内容 |";
    insert = `${lead}${tableBlock}`;
    caretStart = start + lead.length + 2;
    caretEnd = caretStart + 3;
  } else if (kind === "hr") {
    insert = `${lead}\n---\n`;
    caretStart = start + insert.length;
    caretEnd = caretStart;
  } else if (kind === "link") {
    const label = sel || "参考链接";
    insert = `[${label}](https://)`;
    caretStart = start + label.length + 3;
    caretEnd = caretStart + 8;
  }

  return {
    value: value.slice(0, start) + insert + value.slice(end),
    selectionStart: caretStart,
    selectionEnd: caretEnd,
  };
}

interface PlainTextMarkdownOptions {
  multiline?: boolean;
  stripOrderedListMarkers?: boolean;
}

const REFERENCE_LINK_DEF_RE =
  /^\s*\[([^\]\n]+)\]:\s*(?:<[^>\n]+>|\S+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?\s*$/;

function isTableSeparatorLine(line: string): boolean {
  const t = line.trim();
  if (!t.includes("-") || !t.includes("|")) return false;
  return (
    /^\|(?:\s*:?-{1,}:?\s*\|)+$/.test(t) ||
    /^\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?$/.test(t)
  );
}

function isHorizontalRuleLine(line: string): boolean {
  return /^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function isLikelyMarkdownLinkDestination(dest: string, angleBracketed: boolean): boolean {
  const trimmed = dest.trim();
  if (!trimmed) return false;
  if (angleBracketed) return true;
  return (
    /^(?:https?:\/\/|mailto:|tel:|ftp:\/\/|file:\/\/|\/\/|\/|\.\.?\/|#|www\.)/i.test(trimmed) ||
    /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ||
    /^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}(?:[/?#].*)?$/.test(trimmed) ||
    /^(?:[^\s/]+\/)+[^\s/]+\.[a-zA-Z0-9]{1,8}(?:[?#].*)?$/.test(trimmed)
  );
}

function parseMarkdownLinkLabel(
  input: string,
  openBracket: number,
): { label: string; closeBracket: number } | null {
  let depth = 0;
  for (let i = openBracket; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (ch === "\n") return null;
    if (ch === "[") {
      depth += 1;
    } else if (ch === "]") {
      depth -= 1;
      if (depth === 0) {
        return { label: input.slice(openBracket + 1, i), closeBracket: i };
      }
    }
  }
  return null;
}

function parseMarkdownLinkDestination(
  input: string,
  openParen: number,
): { dest: string; angleBracketed: boolean; closeParen: number } | null {
  let i = openParen + 1;
  while (i < input.length && (input[i] === " " || input[i] === "\t")) i += 1;
  if (i >= input.length) return null;

  if (input[i] === ")") {
    return { dest: "", angleBracketed: false, closeParen: i };
  }

  let dest = "";
  let angleBracketed = false;

  if (input[i] === "<") {
    angleBracketed = true;
    const start = i + 1;
    i = start;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "\n" || ch === "<") return null;
      if (ch === ">") {
        dest = input.slice(start, i);
        i += 1;
        break;
      }
      i += 1;
    }
    if (i > input.length || input[i - 1] !== ">") return null;
  } else {
    const start = i;
    let parenDepth = 0;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "\n" || ch === " " || ch === "\t") break;
      if (ch === "(") {
        parenDepth += 1;
      } else if (ch === ")") {
        if (parenDepth === 0) break;
        parenDepth -= 1;
      }
      i += 1;
    }
    if (i === start || parenDepth !== 0) return null;
    dest = input.slice(start, i);
  }

  const beforeWs = i;
  while (i < input.length && (input[i] === " " || input[i] === "\t")) i += 1;
  if (i < input.length && input[i] === ")") {
    return { dest, angleBracketed, closeParen: i };
  }

  if (i > beforeWs && i < input.length && (input[i] === '"' || input[i] === "'" || input[i] === "(")) {
    const closeQuote = input[i] === "(" ? ")" : input[i];
    i += 1;
    let closedTitle = false;
    while (i < input.length) {
      const ch = input[i];
      if (ch === "\\") {
        i += 2;
        continue;
      }
      if (ch === "\n") return null;
      if (ch === closeQuote) {
        i += 1;
        closedTitle = true;
        break;
      }
      i += 1;
    }
    if (!closedTitle) return null;
    while (i < input.length && (input[i] === " " || input[i] === "\t")) i += 1;
    if (i < input.length && input[i] === ")") {
      return { dest, angleBracketed, closeParen: i };
    }
  }

  return null;
}

function extractInlineCodeSpans(line: string, store: (text: string) => string): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\\" && i + 1 < line.length) {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (line[i] === "`") {
      let tickLen = 1;
      while (i + tickLen < line.length && line[i + tickLen] === "`") tickLen += 1;
      const openTicks = "`".repeat(tickLen);
      let searchFrom = i + tickLen;
      let closeIdx = -1;
      while (searchFrom < line.length) {
        const found = line.indexOf(openTicks, searchFrom);
        if (found === -1) break;
        const beforeOk = found === 0 || line[found - 1] !== "`";
        const afterOk = found + tickLen >= line.length || line[found + tickLen] !== "`";
        if (beforeOk && afterOk) {
          closeIdx = found;
          break;
        }
        searchFrom = found + 1;
      }
      if (closeIdx !== -1) {
        let inner = line.slice(i + tickLen, closeIdx);
        if (inner.length >= 2 && inner.startsWith(" ") && inner.endsWith(" ") && inner.trim().length > 0) {
          inner = inner.slice(1, -1);
        }
        out += store(inner);
        i = closeIdx + tickLen;
        continue;
      }
      out += openTicks;
      i += tickLen;
      continue;
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function stripMarkdownLinksAndImages(line: string, refDefs: Set<string>): string {
  let out = "";
  let i = 0;
  while (i < line.length) {
    if (line[i] === "\\" && i + 1 < line.length) {
      out += line.slice(i, i + 2);
      i += 2;
      continue;
    }
    const isImage = line[i] === "!" && line[i + 1] === "[";
    const openBracket = isImage ? i + 1 : line[i] === "[" ? i : -1;
    if (openBracket !== -1) {
      const parsedLabel = parseMarkdownLinkLabel(line, openBracket);
      if (parsedLabel) {
        const nextIdx = parsedLabel.closeBracket + 1;
        if (line[nextIdx] === "(") {
          const parsedDest = parseMarkdownLinkDestination(line, nextIdx);
          if (
            parsedDest &&
            (isImage || isLikelyMarkdownLinkDestination(parsedDest.dest, parsedDest.angleBracketed))
          ) {
            const inner = stripMarkdownLinksAndImages(parsedLabel.label, refDefs);
            out += isImage ? inner.trim() || "[图片]" : inner;
            i = parsedDest.closeParen + 1;
            continue;
          }
        } else if (line[nextIdx] === "[" && refDefs.size > 0) {
          const parsedRef = parseMarkdownLinkLabel(line, nextIdx);
          if (parsedRef) {
            const refKey = (parsedRef.label.trim() || parsedLabel.label.trim()).toLowerCase();
            if (refDefs.has(refKey)) {
              const inner = stripMarkdownLinksAndImages(parsedLabel.label, refDefs);
              out += isImage ? inner.trim() || "[图片]" : inner;
              i = parsedRef.closeBracket + 1;
              continue;
            }
          }
        }
      }
    }
    out += line[i];
    i += 1;
  }
  return out;
}

function stripInlineMarkdown(
  rawLine: string,
  refDefs: Set<string>,
  multiline: boolean,
): string {
  if (!rawLine) return "";

  let sentinel = "\uE000";
  while (rawLine.includes(sentinel)) sentinel += "\uE000";
  const saved: string[] = [];
  const store = (text: string): string => {
    const idx = saved.length;
    saved.push(text);
    return `${sentinel}${idx}\uE001`;
  };

  let line = extractInlineCodeSpans(rawLine, store);
  line = stripMarkdownLinksAndImages(line, refDefs);
  line = line.replace(/<(https?:\/\/[^<>\s]+)>/gi, "$1");
  line = line.replace(/<mailto:([^<>\s]+)>/gi, "$1");

  // Protect bare URLs so underscores, tildes, asterisks, or query params (==) are never altered.
  line = line.replace(
    /https?:\/\/[^\s<>\u3000-\u303F\uFF00-\uFFEF\u4E00-\u9FFF]+/gi,
    (match) => store(match),
  );

  // Protect CommonMark punctuation escapes before emphasis/formatting rules run (e.g. `1\.`, `\*`, `\_`, `\[`).
  line = line.replace(/\\([\\`*_{}[\]()#+\-.!~|>])/g, (_, ch: string) => store(ch));

  // Strip safe inline HTML tags that may appear in Markdown notes without touching generics like List<User>.
  line = line
    .replace(/<br\s*\/?>/gi, multiline ? "\n" : " ")
    .replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, "$1")
    .replace(/<\/?(?:mark|strong|b|em|i|u|s|del|ins|sup|sub|span|small)\b[^>]*>/gi, "");

  for (let pass = 0; pass < 2; pass += 1) {
    const prev = line;
    line = line
      .replace(/\*\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*\*/g, "$1")
      .replace(/\*\*([^\s*](?:[^*\n]*[^\s*])?)\*\*/g, "$1")
      .replace(/~~([^\s~](?:[^~\n]*[^\s~])?)~~/g, "$1")
      .replace(/==([^\s=](?:[^=\n]*[^\s=])?)==/g, "$1")
      .replace(/(?<![A-Za-z0-9_])___([^\s_](?:[^_\n]*[^\s_])?)___(?![A-Za-z0-9_])/g, "$1")
      .replace(/(?<![A-Za-z0-9_])__([^\s_](?:[^_\n]*[^\s_])?)__(?![A-Za-z0-9_])/g, "$1")
      .replace(/\*([^\s*](?:[^*\n]*[^\s*])?)\*/g, "$1")
      .replace(/(?<![A-Za-z0-9_])_([^\s_](?:[^_\n]*[^\s_])?)_(?![A-Za-z0-9_])/g, "$1");
    if (line === prev) break;
  }

  if (saved.length > 0) {
    const tokenRe = new RegExp(`${sentinel}(\\d+)\uE001`, "g");
    line = line.replace(tokenRe, (_, rawIdx: string) => saved[Number(rawIdx)] ?? "");
  }

  return line;
}

function cleanTableRow(line: string): string {
  const trimmed = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return trimmed.replace(/(?<!\\)\|/g, " ").replace(/[ \t]{2,}/g, " ").trim();
}

function splitLinesWithEol(raw: string): { text: string; eol: string }[] {
  const result: { text: string; eol: string }[] = [];
  const re = /\r\n|\n/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = re.exec(raw)) !== null) {
    result.push({ text: raw.slice(lastIndex, match.index), eol: match[0] });
    lastIndex = re.lastIndex;
  }
  result.push({ text: raw.slice(lastIndex), eol: "" });
  return result;
}

function markdownToPlainText(content: string, options: PlainTextMarkdownOptions = {}): string {
  const raw = content ?? "";
  if (!raw.trim()) return "";

  const multiline = options.multiline ?? false;
  const stripOrderedListMarkers = options.stripOrderedListMarkers ?? false;
  const lines = splitLinesWithEol(raw);

  // Pre-scan reference-style link definitions outside fenced code blocks.
  const refDefs = new Set<string>();
  const refDefLineIndices = new Set<number>();
  {
    let fenceChar = "";
    let fenceLen = 0;
    let fenceInQuote = false;
    for (let i = 0; i < lines.length; i += 1) {
      const rawLine = lines[i].text;
      const quoteStripped = rawLine.replace(/^(?:\s*>\s?)+/, "");
      const hasQuote = quoteStripped !== rawLine;
      const trimmedForFence = (fenceChar ? (fenceInQuote ? quoteStripped : rawLine) : quoteStripped).trim();
      const fenceMatch = trimmedForFence.match(/^(`{3,}|~{3,})(.*)$/);
      if (fenceChar) {
        if (
          fenceMatch &&
          fenceMatch[1][0] === fenceChar &&
          fenceMatch[1].length >= fenceLen &&
          !fenceMatch[2].trim()
        ) {
          fenceChar = "";
          fenceLen = 0;
          fenceInQuote = false;
        }
        continue;
      }
      if (fenceMatch) {
        fenceChar = fenceMatch[1][0];
        fenceLen = fenceMatch[1].length;
        fenceInQuote = hasQuote;
        continue;
      }
      const refMatch = rawLine.match(REFERENCE_LINK_DEF_RE);
      if (refMatch) {
        refDefs.add(refMatch[1].trim().toLowerCase());
        refDefLineIndices.add(i);
      }
    }
  }

  const kept: { text: string; eol: string }[] = [];
  let fenceChar = "";
  let fenceLen = 0;
  let fenceLang = "";
  let fenceEol = "";
  let fenceInQuote = false;
  let inTable = false;

  for (let i = 0; i < lines.length; i += 1) {
    const { text: rawLine, eol } = lines[i];
    const trimmed = rawLine.trim();
    const quoteStripped = rawLine.replace(/^(?:\s*>\s?)+/, "");
    const hasQuote = quoteStripped !== rawLine;
    const trimmedForFence = (fenceChar ? (fenceInQuote ? quoteStripped : rawLine) : quoteStripped).trim();
    const fenceMatch = trimmedForFence.match(/^(`{3,}|~{3,})(.*)$/);
    if (fenceChar) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fenceChar &&
        fenceMatch[1].length >= fenceLen &&
        !fenceMatch[2].trim()
      ) {
        kept.push({
          text: isMermaidLanguage(fenceLang) ? "[Mermaid 图表]" : "[代码片段]",
          eol: eol || fenceEol,
        });
        fenceChar = "";
        fenceLen = 0;
        fenceLang = "";
        fenceEol = "";
        fenceInQuote = false;
      }
      continue;
    }

    if (fenceMatch) {
      inTable = false;
      fenceChar = fenceMatch[1][0];
      fenceLen = fenceMatch[1].length;
      fenceLang = fenceMatch[2].trim().split(/\s+/)[0] ?? "";
      fenceEol = eol;
      fenceInQuote = hasQuote;
      continue;
    }

    if (!trimmed) {
      inTable = false;
      continue;
    }

    if (refDefLineIndices.has(i)) {
      inTable = false;
      continue;
    }

    if (isTableSeparatorLine(rawLine)) {
      inTable = true;
      continue;
    }

    if (isHorizontalRuleLine(rawLine)) {
      inTable = false;
      continue;
    }

    if (/^\s*=+\s*$/.test(rawLine) && kept.length > 0) {
      inTable = false;
      continue;
    }

    const nextIsTableSep = i + 1 < lines.length && isTableSeparatorLine(lines[i + 1].text);
    const isOuterPipedRow = trimmed.startsWith("|") && trimmed.endsWith("|") && trimmed.length > 1;
    let line = rawLine;
    if (nextIsTableSep || isOuterPipedRow || (inTable && trimmed.includes("|"))) {
      line = cleanTableRow(line);
      inTable = nextIsTableSep || inTable || isOuterPipedRow;
    } else {
      inTable = false;
      // Strip block prefixes: blockquotes -> headings -> checklists -> bullet lists -> ordered lists.
      line = line.replace(/^(?:\s*>\s?)+/, "");
      const headingMatch = line.match(/^\s*#{1,6}\s+(.*?)\s*#*\s*$/);
      if (headingMatch) {
        line = headingMatch[1];
      } else if (/^\s*#{1,6}\s*$/.test(line)) {
        line = "";
      } else {
        line = line
          .replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "")
          .replace(/^\s*[-*+]\s+\[[ xX]\]\s*$/, "")
          .replace(/^\s*[-*+]\s+/, "");
        if (stripOrderedListMarkers) {
          line = line.replace(/^\s*\d+\.\s+/, "");
        } else {
          line = line.replace(/^\s*(\d+\.)\s+/, "$1 ");
        }
      }
    }

    const stripped = stripInlineMarkdown(line, refDefs, multiline);
    if (multiline) {
      const subLines = stripped.split("\n");
      for (let s = 0; s < subLines.length; s += 1) {
        const cleanedSub = subLines[s].trim();
        if (!cleanedSub) continue;
        kept.push({
          text: cleanedSub,
          eol: s < subLines.length - 1 ? "\n" : eol,
        });
      }
    } else {
      const cleaned = stripped.replace(/\s+/g, " ").trim();
      if (cleaned) {
        kept.push({ text: cleaned, eol: " " });
      }
    }
  }

  if (fenceChar) {
    kept.push({
      text: isMermaidLanguage(fenceLang) ? "[Mermaid 图表]" : "[代码片段]",
      eol: "",
    });
  }

  if (kept.length === 0) return "";
  if (!multiline) {
    return kept
      .map((entry) => entry.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
  }

  let out = "";
  for (let i = 0; i < kept.length; i += 1) {
    out += kept[i].text;
    if (i < kept.length - 1) {
      out += kept[i].eol || "\n";
    }
  }
  return out;
}

export function formatTaskNotePreview(content: string | null | undefined): string {
  return markdownToPlainText(content ?? "", {
    multiline: false,
    stripOrderedListMarkers: false,
  });
}

export function formatTaskNoteMultilinePreview(content: string | null | undefined): string {
  return markdownToPlainText(content ?? "", {
    multiline: true,
    stripOrderedListMarkers: false,
  });
}

export function getNoteDisplayTitle(note: { title: string; content: string }): string {
  const title = note.title.trim();
  if (title) return title;
  const firstLine = markdownToPlainText(note.content, {
    multiline: true,
    stripOrderedListMarkers: true,
  })
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  return firstLine || "未命名便签";
}

export function getNoteExcerpt(content: string): string {
  return (
    markdownToPlainText(content, {
      multiline: false,
      stripOrderedListMarkers: true,
    }) || "暂无内容"
  );
}

export function extractMarkdownHeadings(content: string): MarkdownHeadingItem[] {
  const lines = (content ?? "").replace(/\r\n/g, "\n").split("\n");
  const headings: MarkdownHeadingItem[] = [];
  let inFence = false;
  let headingIdx = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = lines[i].match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (!match) continue;
    const text = match[2]
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, "$1")
      .replace(/(\*\*|~~|==|\*|`)([^`*~=\n]+)\1/g, "$2")
      .trim();
    if (!text) continue;
    headings.push({
      index: headingIdx,
      level: match[1].length as 1 | 2 | 3 | 4,
      text,
      lineIndex: i,
    });
    headingIdx += 1;
  }

  return headings;
}

export function getNoteContentStats(content: string): NoteContentStats {
  const normalized = (content ?? "").replace(/\r\n/g, "\n");
  const trimmed = normalized.trim();
  if (!trimmed) {
    return { chars: 0, words: 0, lines: 0, tasksTotal: 0, tasksDone: 0 };
  }

  const lines = normalized.split("\n");
  let inFence = false;
  let tasksTotal = 0;
  let tasksDone = 0;
  for (const line of lines) {
    const t = line.trim();
    if (t.startsWith("```") || t.startsWith("~~~")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const check = line.match(/^\s*[-*]\s+\[([ xX])\]\s+/);
    if (check) {
      tasksTotal += 1;
      if (check[1].toLowerCase() === "x") tasksDone += 1;
    }
  }

  const plain = normalized
    .replace(/```[^\n]*\n?/g, "")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*]\s+\[[ xX]\]\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+\.\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/[*_~`=#|>]/g, "");

  const chars = plain.replace(/\s+/g, "").length;
  const cjkCount = (plain.match(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g) ?? []).length;
  const latinWords = plain
    .replace(/[\u4E00-\u9FFF\u3400-\u4DBF\uF900-\uFAFF]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

  return {
    chars,
    words: cjkCount + latinWords,
    lines: lines.length,
    tasksTotal,
    tasksDone,
  };
}

export function continueMarkdownListOnEnter(
  value: string,
  start: number,
  end: number,
): { value: string; selectionStart: number; selectionEnd: number } | null {
  if (start !== end) return null;
  const lineStart = value.lastIndexOf("\n", start - 1) + 1;
  const lineEndIdx = value.indexOf("\n", start);
  const lineEnd = lineEndIdx === -1 ? value.length : lineEndIdx;
  const currentLine = value.slice(lineStart, lineEnd);
  const beforeCaret = value.slice(lineStart, start);

  // Checklist: - [ ] item or - [x] item
  const checkMatch = currentLine.match(/^(\s*[-*]\s+\[[ xX]\]\s+)(.*)$/);
  if (checkMatch) {
    if (!checkMatch[2].trim() && start === lineEnd) {
      const next = value.slice(0, lineStart) + value.slice(lineEnd);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    if (beforeCaret.length >= checkMatch[1].length) {
      const prefix = checkMatch[1].replace(/\[[xX]\]/, "[ ]");
      const insert = `\n${prefix}`;
      return {
        value: value.slice(0, start) + insert + value.slice(end),
        selectionStart: start + insert.length,
        selectionEnd: start + insert.length,
      };
    }
  }

  // Unordered list: - item or * item
  const ulMatch = currentLine.match(/^(\s*[-*]\s+)(.*)$/);
  if (ulMatch) {
    if (!ulMatch[2].trim() && start === lineEnd) {
      const next = value.slice(0, lineStart) + value.slice(lineEnd);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    if (beforeCaret.length >= ulMatch[1].length) {
      const insert = `\n${ulMatch[1]}`;
      return {
        value: value.slice(0, start) + insert + value.slice(end),
        selectionStart: start + insert.length,
        selectionEnd: start + insert.length,
      };
    }
  }

  // Ordered list: 1. item
  const olMatch = currentLine.match(/^(\s*)(\d+)(\.\s+)(.*)$/);
  if (olMatch) {
    const fullPrefixLen = olMatch[1].length + olMatch[2].length + olMatch[3].length;
    if (!olMatch[4].trim() && start === lineEnd) {
      const next = value.slice(0, lineStart) + value.slice(lineEnd);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    if (beforeCaret.length >= fullPrefixLen) {
      const nextNum = Number.parseInt(olMatch[2], 10) + 1;
      const insert = `\n${olMatch[1]}${nextNum}${olMatch[3]}`;
      return {
        value: value.slice(0, start) + insert + value.slice(end),
        selectionStart: start + insert.length,
        selectionEnd: start + insert.length,
      };
    }
  }

  // Blockquote: > text
  const quoteMatch = currentLine.match(/^(\s*>\s+)(.*)$/);
  if (quoteMatch) {
    if (!quoteMatch[2].trim() && start === lineEnd) {
      const next = value.slice(0, lineStart) + value.slice(lineEnd);
      return { value: next, selectionStart: lineStart, selectionEnd: lineStart };
    }
    if (beforeCaret.length >= quoteMatch[1].length) {
      const insert = `\n${quoteMatch[1]}`;
      return {
        value: value.slice(0, start) + insert + value.slice(end),
        selectionStart: start + insert.length,
        selectionEnd: start + insert.length,
      };
    }
  }

  return null;
}

export function indentMarkdownLines(
  value: string,
  start: number,
  end: number,
  outdent: boolean,
): { value: string; selectionStart: number; selectionEnd: number } {
  const blockStart = value.lastIndexOf("\n", start - 1) + 1;
  const afterEnd = value.indexOf("\n", end);
  const blockEnd = afterEnd === -1 ? value.length : afterEnd;

  if (!outdent && start === end && start === blockStart) {
    const insert = "  ";
    return {
      value: value.slice(0, start) + insert + value.slice(end),
      selectionStart: start + 2,
      selectionEnd: start + 2,
    };
  }

  const lines = value.slice(blockStart, blockEnd).split("\n");
  let firstDelta = 0;
  let totalDelta = 0;

  const updated = lines.map((line, idx) => {
    if (!outdent) {
      if (idx === 0) firstDelta = 2;
      totalDelta += 2;
      return `  ${line}`;
    }
    if (line.startsWith("  ")) {
      if (idx === 0) firstDelta = -2;
      totalDelta -= 2;
      return line.slice(2);
    }
    if (line.startsWith("\t") || line.startsWith(" ")) {
      if (idx === 0) firstDelta = -1;
      totalDelta -= 1;
      return line.slice(1);
    }
    return line;
  });

  const nextValue = value.slice(0, blockStart) + updated.join("\n") + value.slice(blockEnd);
  return {
    value: nextValue,
    selectionStart: Math.max(blockStart, start + firstDelta),
    selectionEnd: Math.max(blockStart, end + totalDelta),
  };
}

export function looksLikeMarkdownPaste(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return (
    /^#{1,6}\s+\S/m.test(trimmed) ||
    /^\s*[-*+]\s+\[[ xX]\]\s+/m.test(trimmed) ||
    /^\s*[-*+]\s+\S/m.test(trimmed) ||
    /^\s*\d+\.\s+\S/m.test(trimmed) ||
    /^\s*>\s+\S/m.test(trimmed) ||
    /^```/m.test(trimmed) ||
    /^\|.+\|\s*\n\|[\s:|-]+\|/m.test(trimmed) ||
    /\[[^\]\n]+\]\((?:https?:\/\/|mailto:)(?:[^\s()]|\([^\s()]*\))+(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/.test(trimmed) ||
    /(\*\*[^*\n]+\*\*|~~[^~\n]+~~|==[^=\n]+==|`[^`\n]+`)/.test(trimmed)
  );
}

function decodeBasicHtmlEntities(raw: string): string {
  return raw
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ");
}

function stripUrlSchemeAndTrailingSlash(url: string): string {
  return url.replace(/^(?:https?:\/\/|mailto:)/i, "").replace(/\/+$/, "");
}

function isAutoLinkedAnchor(href: string, innerHtml: string): boolean {
  const cleanHref = decodeBasicHtmlEntities(href).trim();
  const cleanLabel = decodeBasicHtmlEntities(innerHtml.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
  if (!cleanHref || !cleanLabel) return true;
  if (
    cleanHref === cleanLabel ||
    stripUrlSchemeAndTrailingSlash(cleanHref) === stripUrlSchemeAndTrailingSlash(cleanLabel)
  ) {
    return true;
  }
  try {
    if (
      stripUrlSchemeAndTrailingSlash(decodeURI(cleanHref)) ===
      stripUrlSchemeAndTrailingSlash(decodeURI(cleanLabel))
    ) {
      return true;
    }
  } catch {
    // Ignore malformed percent-encoding
  }
  return false;
}

const RICH_HTML_SEMANTIC_TAG_RE =
  /<(?:h[1-6]|ul|ol|li|table|thead|tbody|tfoot|tr|td|th|blockquote|pre|code|hr|img|strong|b|em|i|s|del|strike|mark|u|sub|sup)\b/i;

export function hasRichHtmlFormatting(html: string): boolean {
  const trimmed = (html ?? "").trim();
  if (!trimmed) return false;
  if (/data-pm-slice=/i.test(trimmed)) return true;

  const cleaned = trimmed
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<head\b[\s\S]*?<\/head>/gi, "")
    .replace(/<style\b[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[\s\S]*?<\/script>/gi, "")
    .replace(/<meta\b[^>]*>/gi, "");

  if (RICH_HTML_SEMANTIC_TAG_RE.test(cleaned)) return true;

  const anchorOpenCount = (cleaned.match(/<a\b/gi) ?? []).length;
  if (anchorOpenCount === 0) return false;

  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let matchedAnchors = 0;
  let match: RegExpExecArray | null;
  while ((match = anchorRe.exec(cleaned)) !== null) {
    matchedAnchors += 1;
    const attrs = match[1] ?? "";
    const innerHtml = match[2] ?? "";
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = hrefMatch ? (hrefMatch[1] ?? hrefMatch[2] ?? hrefMatch[3] ?? "") : "";
    if (!isAutoLinkedAnchor(href, innerHtml)) {
      return true;
    }
  }

  return matchedAnchors !== anchorOpenCount;
}

export function shouldTreatPasteAsMarkdown(plain: string, html?: string | null): boolean {
  if (!plain || !looksLikeMarkdownPaste(plain)) return false;
  if (!html || !html.trim()) return true;
  return !hasRichHtmlFormatting(html);
}

export interface CodeLanguageOption {
  value: string;
  label: string;
  aliases: readonly string[];
  desc: string;
  icon: string;
}

export const DEFAULT_MERMAID_TEMPLATE = [
  "flowchart LR",
  "  A[开始] --> B[处理]",
  "  B --> C[完成]",
].join("\n");

export const CODE_LANGUAGE_OPTIONS: readonly CodeLanguageOption[] = [
  {
    value: "mermaid",
    label: "Mermaid 图表",
    aliases: ["mermaid", "mmd", "diagram", "flowchart", "sequence", "chart", "图表", "流程图", "时序图"],
    desc: "流程图、时序图、状态图等",
    icon: "◇",
  },
  {
    value: "js",
    label: "JavaScript",
    aliases: ["js", "javascript", "jsx", "mjs", "cjs", "node"],
    desc: "JavaScript / JSX",
    icon: "JS",
  },
  {
    value: "ts",
    label: "TypeScript",
    aliases: ["ts", "typescript", "tsx"],
    desc: "TypeScript / TSX",
    icon: "TS",
  },
  {
    value: "json",
    label: "JSON",
    aliases: ["json", "jsonc"],
    desc: "JSON 数据结构",
    icon: "{}",
  },
  {
    value: "java",
    label: "Java",
    aliases: ["java"],
    desc: "Java 源码",
    icon: "Jv",
  },
  {
    value: "python",
    label: "Python",
    aliases: ["python", "py", "py3"],
    desc: "Python 脚本",
    icon: "Py",
  },
  {
    value: "bash",
    label: "Bash / Shell",
    aliases: ["bash", "sh", "shell", "zsh", "powershell", "ps1"],
    desc: "终端命令与脚本",
    icon: "$_",
  },
  {
    value: "sql",
    label: "SQL",
    aliases: ["sql", "mysql", "postgres", "postgresql", "sqlite"],
    desc: "数据库查询语句",
    icon: "DB",
  },
  {
    value: "rust",
    label: "Rust",
    aliases: ["rust", "rs"],
    desc: "Rust 源码",
    icon: "Rs",
  },
  {
    value: "go",
    label: "Go",
    aliases: ["go", "golang"],
    desc: "Go 源码",
    icon: "Go",
  },
  {
    value: "cpp",
    label: "C / C++",
    aliases: ["cpp", "c++", "c", "cxx", "h"],
    desc: "C / C++ 源码",
    icon: "C+",
  },
  {
    value: "csharp",
    label: "C#",
    aliases: ["csharp", "cs", "c#", "dotnet"],
    desc: "C# 源码",
    icon: "C#",
  },
  {
    value: "yaml",
    label: "YAML",
    aliases: ["yaml", "yml"],
    desc: "YAML 配置",
    icon: "YM",
  },
  {
    value: "html",
    label: "HTML / XML",
    aliases: ["html", "htm", "xml", "svg"],
    desc: "HTML / XML 标记",
    icon: "<>",
  },
  {
    value: "css",
    label: "CSS",
    aliases: ["css", "scss", "less"],
    desc: "样式表",
    icon: "#",
  },
  {
    value: "markdown",
    label: "Markdown",
    aliases: ["markdown", "md"],
    desc: "Markdown 文档",
    icon: "MD",
  },
  {
    value: "",
    label: "纯文本",
    aliases: ["plain", "text", "txt", "纯文本", "文本"],
    desc: "无语言标记代码块",
    icon: "Tx",
  },
];

const CODE_LANGUAGE_ALIAS_MAP: Record<string, string> = {
  mmd: "mermaid",
  javascript: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  typescript: "ts",
  tsx: "ts",
  py: "python",
  py3: "python",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  rs: "rust",
  golang: "go",
  "c++": "cpp",
  cxx: "cpp",
  cs: "csharp",
  "c#": "csharp",
  yml: "yaml",
  htm: "html",
  md: "markdown",
  plain: "",
  text: "",
  txt: "",
};

export function normalizeCodeLanguage(raw: string | null | undefined): string {
  const clean = (raw ?? "").trim().toLowerCase();
  if (!clean) return "";
  return Object.prototype.hasOwnProperty.call(CODE_LANGUAGE_ALIAS_MAP, clean)
    ? CODE_LANGUAGE_ALIAS_MAP[clean]
    : clean;
}

export function isMermaidLanguage(language: string | null | undefined): boolean {
  return normalizeCodeLanguage(language) === "mermaid";
}

export function filterCodeLanguages(query: string): CodeLanguageOption[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...CODE_LANGUAGE_OPTIONS];

  const scored: { option: CodeLanguageOption; score: number; order: number }[] = [];
  CODE_LANGUAGE_OPTIONS.forEach((option, order) => {
    const val = option.value.toLowerCase();
    const label = option.label.toLowerCase();
    const desc = option.desc.toLowerCase();
    const aliases = option.aliases.map((a) => a.toLowerCase());

    let score = -1;
    if (val === q || aliases.includes(q)) {
      score = 0;
    } else if ((val && val.startsWith(q)) || aliases.some((a) => a.startsWith(q))) {
      score = 1;
    } else if (label.startsWith(q)) {
      score = 2;
    } else if (
      (val && val.includes(q)) ||
      aliases.some((a) => a.includes(q)) ||
      label.includes(q) ||
      desc.includes(q)
    ) {
      score = 3;
    }

    if (score >= 0) {
      scored.push({ option, score, order });
    }
  });

  scored.sort((a, b) => a.score - b.score || a.order - b.order);
  return scored.map((item) => item.option);
}

export function matchCodeFenceTrigger(textBeforeCaret: string): { token: string; query: string } | null {
  const match = textBeforeCaret.match(/^(```([a-zA-Z0-9_+#\u4e00-\u9fff-]+))$/);
  if (!match) return null;
  return {
    token: match[1],
    query: match[2],
  };
}
