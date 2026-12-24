import { Lexer, type Token, type Tokens } from "marked";

const escapeHtml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (text: string) => escapeHtml(text).replace(/"/g, "&quot;");
const LINKABLE = /^(https?:|tg:|mailto:)/i;

function inline(tokens: Token[] | undefined): string {
  return (tokens ?? []).map((token) => {
    switch (token.type) {
      case "strong":
        return `<b>${inline((token as Tokens.Strong).tokens)}</b>`;
      case "em":
        return `<i>${inline((token as Tokens.Em).tokens)}</i>`;
      case "del":
        return `<s>${inline((token as Tokens.Del).tokens)}</s>`;
      case "codespan":
        return `<code>${escapeHtml((token as Tokens.Codespan).text)}</code>`;
      case "br":
        return "\n";
      case "link": {
        const link = token as Tokens.Link;
        const text = inline(link.tokens);
        return LINKABLE.test(link.href) ? `<a href="${escapeAttribute(link.href)}">${text}</a>` : text;
      }
      case "image": {
        const image = token as Tokens.Image;
        return LINKABLE.test(image.href) ? `<a href="${escapeAttribute(image.href)}">${escapeHtml(image.text || image.href)}</a>` : escapeHtml(image.text);
      }
      case "text": {
        const text = token as Tokens.Text;
        return text.tokens ? inline(text.tokens) : escapeHtml(text.text);
      }
      case "escape":
        return escapeHtml((token as Tokens.Escape).text);
      default:
        return escapeHtml("raw" in token ? String(token.raw) : "");
    }
  }).join("");
}

function block(token: Token): string {
  switch (token.type) {
    case "space":
      return "";
    case "paragraph":
      return inline((token as Tokens.Paragraph).tokens);
    case "heading":
      return `<b>${inline((token as Tokens.Heading).tokens)}</b>`;
    case "code": {
      const code = token as Tokens.Code;
      const lang = code.lang?.trim().split(/\s/)[0];
      return lang && /^[\w+#.-]+$/.test(lang)
        ? `<pre><code class="language-${lang}">${escapeHtml(code.text)}</code></pre>`
        : `<pre>${escapeHtml(code.text)}</pre>`;
    }
    case "blockquote":
      return `<blockquote>${blocks((token as Tokens.Blockquote).tokens)}</blockquote>`;
    case "list": {
      const list = token as Tokens.List;
      const start = typeof list.start === "number" ? list.start : 1;
      return list.items.map((item, index) => {
        const marker = item.task ? (item.checked ? "☑" : "☐") : list.ordered ? `${start + index}.` : "•";
        return `${marker} ${blocks(item.tokens, "\n").replace(/\n/g, "\n  ")}`;
      }).join("\n");
    }
    case "table":
    case "html":
      return `<pre>${escapeHtml(String(token.raw).trim())}</pre>`;
    case "hr":
      return "———";
    case "text": {
      const text = token as Tokens.Text;
      return text.tokens ? inline(text.tokens) : escapeHtml(text.text);
    }
    default:
      return escapeHtml("raw" in token ? String(token.raw) : "");
  }
}

function blocks(tokens: Token[], separator = "\n\n"): string {
  return tokens.map(block).filter((part) => part.trim()).join(separator);
}

export function telegramHtml(markdown: string): string {
  return blocks(Lexer.lex(markdown, { gfm: true })).trim();
}
