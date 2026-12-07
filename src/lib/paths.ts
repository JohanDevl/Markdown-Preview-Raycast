import { Lexer, type Token } from "marked";
import { isAbsolute, resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Inline links and images: [text](url "title") and ![alt](url "title").
const INLINE_LINK = /(!?\[[^\]]*\]\(\s*<?)([^)\s>]+)(>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\))/g;
// Reference definitions: [id]: url "title"
const REFERENCE_DEFINITION = /^(\s{0,3}\[[^\]]+\]:\s*<?)([^\s>]+)/gm;
const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:/i;

function toFileUrl(url: string, folder: string): string {
  if (HAS_SCHEME.test(url) || url.startsWith("#") || url.startsWith("//")) return url;
  const [path, fragment] = url.split("#", 2);
  let decoded = path;
  try {
    decoded = decodeURI(path);
  } catch {
    // Keep a URL that is not valid percent-encoding as it is.
  }
  const absolute = isAbsolute(decoded) ? decoded : resolve(folder, decoded);
  const fileUrl = pathToFileURL(absolute).href;
  return fragment === undefined ? fileUrl : `${fileUrl}#${fragment}`;
}

type TokenWithChildren = Token & {
  tokens?: Token[];
  items?: Token[];
  header?: { tokens: Token[] }[];
  rows?: { tokens: Token[] }[][];
};

/** The source text of every code span and code block (fenced or indented), in document order. */
function codeSnippets(markdown: string): string[] {
  const snippets: string[] = [];
  const visit = (tokens: Token[]) => {
    for (const token of tokens as TokenWithChildren[]) {
      if (token.type === "code" || token.type === "codespan") {
        // Without trailing line breaks, so the line after a code block still starts on its own line.
        snippets.push(token.raw.replace(/\s+$/, ""));
        continue;
      }
      if (token.tokens) visit(token.tokens);
      if (token.items) visit(token.items);
      if (token.header) for (const cell of token.header) visit(cell.tokens);
      if (token.rows) for (const row of token.rows) for (const cell of row) visit(cell.tokens);
    }
  };
  visit(new Lexer({ gfm: true }).lex(markdown));
  return snippets;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Where a code snippet sits in the source, at or after `from`. */
function findSnippet(markdown: string, snippet: string, from: number): { index: number; length: number } | undefined {
  const index = markdown.indexOf(snippet, from);
  if (index !== -1) return { index, length: snippet.length };
  // Code nested in a blockquote or list loses its "> " markers and indentation in raw: allow them at each line start.
  const pattern = new RegExp(snippet.split("\n").map(escapeRegExp).join("\\n[ \\t>]*"), "g");
  pattern.lastIndex = from;
  const match = pattern.exec(markdown);
  return match ? { index: match.index, length: match[0].length } : undefined;
}

/**
 * Points the relative links and images of a Markdown file at the file's own folder, so they keep working
 * in the preview and in exported HTML pages. Code spans and code blocks are left untouched.
 */
export function resolveRelativeUrls(markdown: string, folder: string): string {
  // Swap code for placeholders, rewrite the links of the remaining text, then put the code back.
  const hidden: string[] = [];
  let masked = "";
  let cursor = 0;
  for (const snippet of codeSnippets(markdown)) {
    const found = findSnippet(markdown, snippet, cursor);
    if (!found) continue;
    const end = found.index + found.length;
    masked += markdown.slice(cursor, found.index) + `\uE000${hidden.length}\uE001`;
    hidden.push(markdown.slice(found.index, end));
    cursor = end;
  }
  masked += markdown.slice(cursor);

  return masked
    .replace(INLINE_LINK, (_match, start: string, url: string, end: string) => start + toFileUrl(url, folder) + end)
    .replace(REFERENCE_DEFINITION, (_match, start: string, url: string) => start + toFileUrl(url, folder))
    .replace(/\uE000(\d+)\uE001/g, (_match, index: string) => hidden[Number(index)]);
}
