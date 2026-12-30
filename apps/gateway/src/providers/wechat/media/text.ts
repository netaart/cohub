import { Lexer, type Token } from "marked";

const MAX_BLANK_LINES = 2;

function stripMarkdownImages(text: string) {
  return text.replace(/!\[[^\]]*]\([^)]*\)/g, "");
}

function simplifyMarkdownLine(line: string) {
  if (/^\s*https?:\/\/\S+\s*$/i.test(line)) return line.trim();

  const urls: string[] = [];
  function render(tokens: Token[] = []): string {
    return tokens.map((token) => {
      switch (token.type) {
        case "strong":
        case "em":
        case "del":
          return render(token.tokens);
        case "codespan":
          return token.text;
        case "link": {
          if (!token.raw.startsWith("[") || !/^https?:\/\//i.test(token.href)) return token.raw;
          const label = render(token.tokens).trim();
          urls.push(token.href);
          return label === token.href ? "" : label;
        }
        default:
          return token.raw;
      }
    }).join("");
  }

  const content = line.replace(/^#{1,6}\s+/, "").replace(/^>\s?/, "");
  const text = render(Lexer.lexInline(content)).trimEnd();
  if (urls.length && /^\s*(?:[-+*]|\d+[.)])$/.test(text)) return urls.join("\n");
  return [text, ...urls].filter(Boolean).join("\n");
}

export function renderWeChatText(value: string) {
  const text = stripMarkdownImages(value).replace(/\r\n/g, "\n");
  const lines = text.split("\n");
  const output: string[] = [];
  let inFence = false;
  let blankCount = 0;

  for (const rawLine of lines) {
    const fence = rawLine.trimStart().startsWith("```");
    if (fence) {
      inFence = !inFence;
      output.push(rawLine.trimEnd());
      blankCount = 0;
      continue;
    }

    const line = inFence ? rawLine.trimEnd() : simplifyMarkdownLine(rawLine);
    if (!line.trim()) {
      blankCount += 1;
      if (blankCount <= MAX_BLANK_LINES) output.push("");
      continue;
    }

    blankCount = 0;
    output.push(line);
  }

  return output.join("\n").trim();
}
