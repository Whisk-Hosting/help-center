// Articles are Markdown written by editors. This turns one into safe HTML, its table of contents
// and its plain text (for search). Raw HTML is shown as text and links may only go to http(s),
// mailto or a path, so an article can never run script in a reader's browser. Pure: the same
// function renders the page on the server and the live preview in the editor.
import { Marked, type Tokens } from "marked";

export const escape = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const safeHref = (href: string) => (/^(https?:|mailto:|tel:|\/|#)/i.test(href.trim()) ? href.trim() : "#");

const headingId = (text: string) =>
  text
    .toLowerCase()
    .replace(/<[^>]*>/g, "")
    .replace(/&[a-z#0-9]+;/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "") || "section";

// GitHub's alert syntax: "> [!TIP]" starts a tip callout.
const calloutKinds = { note: "Note", tip: "Tip", important: "Important", warning: "Warning", caution: "Caution" } as const;
const calloutRe = /^\s*\[!(note|tip|important|warning|caution)\]\s*/i;

// An image uploaded to Whisk storage is resized by the platform; give browsers a few sizes.
const whiskImage = /^\/\.whisk\/img\/([A-Za-z0-9_-]+)/;

export type TocEntry = Readonly<{ id: string; text: string; level: 2 | 3 }>;
export type Rendered = Readonly<{ html: string; toc: readonly TocEntry[]; text: string }>;

const plainText = (html: string) =>
  html
    .replace(/<a class="anchor"[^>]*>#<\/a>/g, "")
    .replace(/<\/(tr|li|h\d)>/g, " · ")
    .replace(/<\/(p|td|th|blockquote|aside|div|ul|ol|table|thead|tbody|pre)>|<br\s*\/?>/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .replace(/( · )+/g, " · ")
    .replace(/^ · | · $/g, "")
    .trim();

export const render = (src: string): Rendered => {
  // Each render has its own instance, so heading ids are unique within one article.
  const used = new Map<string, number>();
  const toc: TocEntry[] = [];
  const md: Marked = new Marked({
    gfm: true,
    breaks: false,
    renderer: {
      html(token: Tokens.HTML | Tokens.Tag) {
        return escape(token.text);
      },
      heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Heading) {
        const inner = this.parser.parseInline(token.tokens);
        const level = Math.min(4, Math.max(2, token.depth + (token.depth === 1 ? 1 : 0)));
        const base = headingId(inner);
        const n = used.get(base) ?? 0;
        used.set(base, n + 1);
        const id = n === 0 ? base : `${base}-${n + 1}`;
        if (level === 2 || level === 3) toc.push({ id, text: plainText(inner), level });
        return `<h${level} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true" tabindex="-1">#</a>${inner}</h${level}>\n`;
      },
      link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Link) {
        const href = safeHref(token.href);
        const external = /^https?:/i.test(href);
        const title = token.title ? ` title="${escape(token.title)}"` : "";
        return `<a href="${escape(href)}"${title}${external ? ' rel="noopener" target="_blank"' : ""}>${this.parser.parseInline(token.tokens)}</a>`;
      },
      image(token: Tokens.Image) {
        const src = safeHref(token.href);
        const w = whiskImage.exec(src);
        const alt = escape(token.text);
        if (!w) return `<img src="${escape(src)}" alt="${alt}" loading="lazy">`;
        const at = (px: number) => `/.whisk/img/${w[1]}?w=${px}`;
        return `<img src="${at(1200)}" srcset="${at(600)} 600w, ${at(1200)} 1200w, ${at(1800)} 1800w" sizes="(max-width: 760px) 100vw, 720px" alt="${alt}" loading="lazy">`;
      },
      blockquote(this: { parser: { parse: (t: Tokens.Generic[]) => string } }, token: Tokens.Blockquote) {
        const m = calloutRe.exec(token.text);
        if (!m) return `<blockquote>${this.parser.parse(token.tokens)}</blockquote>\n`;
        const kind = m[1].toLowerCase() as keyof typeof calloutKinds;
        const inner = this.parser.parse(md.lexer(token.text.slice(m[0].length)) as unknown as Tokens.Generic[]);
        return `<aside class="callout ${kind}"><p class="callout-title">${calloutKinds[kind]}</p>${inner}</aside>\n`;
      },
      table(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, token: Tokens.Table) {
        const cell = (c: Tokens.TableCell, tag: "th" | "td") =>
          `<${tag}${c.align ? ` style="text-align:${c.align}"` : ""}>${this.parser.parseInline(c.tokens)}</${tag}>`;
        const head = `<tr>${token.header.map((c) => cell(c, "th")).join("")}</tr>`;
        const rows = token.rows.map((r) => `<tr>${r.map((c) => cell(c, "td")).join("")}</tr>`).join("");
        return `<div class="table"><table><thead>${head}</thead><tbody>${rows}</tbody></table></div>\n`;
      },
    },
  });
  const html = md.parse(src, { async: false }) as string;
  return { html, toc, text: plainText(html) };
};
