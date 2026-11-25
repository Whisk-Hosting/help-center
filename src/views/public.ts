// The pages visitors see: home, a category, an article, search results and the contact form.
import { html, raw } from "hono/html";
import type { TocEntry } from "../markdown.js";
import { helpfulPercent, plural, readingMinutes, type Article, type ArticleCard, type Category, type Errors, type MessageInput, type Segments, type Settings, type Viewer } from "../model.js";
import type { CategoryWithCount } from "../store.js";
import { icon } from "./icons.js";
import { marks, searchBox } from "./layout.js";

const lockBadge = (a: Pick<ArticleCard, "visibility" | "status">) => html`
  ${a.visibility === "team" ? html`<span class="badge" title="Team only">${icon("lock", 12)} Team</span>` : ""}
  ${a.status === "draft" ? html`<span class="badge draft">Draft</span>` : ""}`;

// ----- Home -----

export const home = (p: Readonly<{ s: Settings; cats: readonly CategoryWithCount[]; byCat: ReadonlyMap<number, readonly ArticleCard[]>; popular: readonly ArticleCard[] }>) => html`
<section class="hero">
  <div class="hero-art" aria-hidden="true"></div>
  <div class="wrap narrow">
    <h1>${p.s.greeting}</h1>
    ${searchBox({ size: "hero" })}
    ${p.popular.length
      ? html`<p class="popular-line"><span class="muted">Popular</span>${p.popular.slice(0, 3).map((a) => html`<a class="chip" href="/a/${a.slug}">${a.title}</a>`)}</p>`
      : ""}
  </div>
</section>
<section class="wrap">
  ${p.cats.length === 0
    ? html`<div class="empty">${icon("book", 28)}<h2>No articles yet</h2></div>`
    : html`<div class="cat-grid">
      ${p.cats
        .filter((c) => c.articles > 0)
        .map(
          (c) => html`
        <a class="cat-card" href="/c/${c.slug}">
          <span class="cat-icon">${icon(c.icon, 22)}</span>
          <h2>${c.name}</h2>
          ${c.description ? html`<p>${c.description}</p>` : ""}
          <ul class="cat-peek">
            ${(p.byCat.get(c.id) ?? []).slice(0, 3).map((a) => html`<li>${a.title}</li>`)}
          </ul>
          <span class="cat-foot">${plural(c.articles, "article")} ${icon("arrow", 16)}</span>
        </a>`,
        )}
    </div>`}
</section>
${p.popular.length
  ? html`<section class="wrap popular">
  <h2 class="section-title">Popular articles</h2>
  <ol class="pop-list">
    ${p.popular.map((a, i) => html`<li><a href="/a/${a.slug}"><span class="pop-n">${String(i + 1).padStart(2, "0")}</span><span class="pop-t"><b>${a.title}</b>${a.summary ? html`<span class="muted">${a.summary}</span>` : ""}</span>${icon("chevron", 18)}</a></li>`)}
  </ol>
</section>`
  : ""}
${p.s.contact_on ? stillNeedHelp() : ""}`;

export const stillNeedHelp = (article?: string) => html`
<section class="wrap">
  <div class="help-card">
    <span class="help-icon">${icon("chat", 24)}</span>
    <div><h2>Still need help?</h2><p class="muted">Send us a message.</p></div>
    <a class="btn primary" href="/contact${article ? `?article=${encodeURIComponent(article)}` : ""}">${icon("mail")} Contact us</a>
  </div>
</section>`;

// ----- A category -----

export const category = (c: Category, articles: readonly ArticleCard[], others: readonly CategoryWithCount[]) => html`
<div class="wrap">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${icon("chevron", 14)}<span aria-current="page">${c.name}</span></nav>
  <header class="cat-head">
    <span class="cat-icon big">${icon(c.icon, 28)}</span>
    <div><h1>${c.name}</h1>${c.description ? html`<p class="lead">${c.description}</p>` : ""}</div>
  </header>
  <div class="cat-layout">
    <ol class="article-list">
      ${articles.length === 0
        ? html`<li class="empty small">No articles yet</li>`
        : articles.map(
            (a) => html`<li><a href="/a/${a.slug}">${icon("file", 20)}<span><b>${a.title}</b> ${lockBadge(a)}${a.summary ? html`<span class="muted">${a.summary}</span>` : ""}</span>${icon("chevron", 18)}</a></li>`,
          )}
    </ol>
    <aside class="other-cats">
      <h2 class="eyebrow">Other topics</h2>
      ${others
        .filter((o) => o.id !== c.id && o.articles > 0)
        .map((o) => html`<a href="/c/${o.slug}">${icon(o.icon, 18)}<span>${o.name}</span><span class="count">${o.articles}</span></a>`)}
    </aside>
  </div>
</div>`;

// ----- An article -----

export type ArticlePage = Readonly<{
  a: Article;
  html: string;
  toc: readonly TocEntry[];
  text: string;
  cat?: Category;
  siblings: readonly ArticleCard[];
  related: readonly ArticleCard[];
  s: Settings;
  v: Viewer;
  updated: string;
}>;

// The category's articles as a thread: a line with a dot per article, and the one you are
// reading pops out of it (the same motif as the Whisk training portal).
const thread = (p: ArticlePage) => html`
<nav class="side" aria-label="${p.cat?.name ?? "Articles"}">
  <details class="side-fold" open>
    <summary>${p.cat ? html`${icon(p.cat.icon, 16)} ${p.cat.name}` : "Articles"}</summary>
    <ol class="thread">
      ${p.siblings.map((x) => (x.id === p.a.id ? html`<li class="on"><span class="dot"></span><span aria-current="page">${x.title}</span></li>` : html`<li><span class="dot"></span><a href="/a/${x.slug}">${x.title}</a></li>`))}
    </ol>
  </details>
</nav>`;

const toc = (entries: readonly TocEntry[]) =>
  entries.length < 2
    ? html`<aside class="toc"></aside>`
    : html`<aside class="toc" aria-label="On this page">
  <p class="eyebrow">On this page</p>
  <ol>${entries.map((e) => html`<li class="l${e.level}"><a href="#${e.id}">${e.text}</a></li>`)}</ol>
</aside>`;

export const article = (p: ArticlePage) => html`
<div class="wrap article-layout">
  ${thread(p)}
  <article class="article" data-article="${p.a.id}">
    <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${p.cat ? html`${icon("chevron", 14)}<a href="/c/${p.cat.slug}">${p.cat.name}</a>` : ""}</nav>
    <header>
      <h1>${p.a.title}</h1>
      ${p.a.summary ? html`<p class="lead">${p.a.summary}</p>` : ""}
      <p class="meta">
        <span>${icon("clock", 15)} ${readingMinutes(p.text)} min read</span>
        <span>Updated ${p.updated}</span>
        ${lockBadge(p.a)}
        ${p.v.editor ? html`<a class="edit-link" href="/team/articles/${p.a.id}">${icon("edit", 15)} Edit</a>` : ""}
      </p>
    </header>
    <div class="prose">${raw(p.html)}</div>
    <section class="vote" data-vote="${p.a.id}">
      <div class="vote-ask">
        <h2>Was this helpful?</h2>
        <div class="vote-buttons">
          <button class="btn vote-btn" type="button" data-helpful="yes">${icon("yes")} Yes</button>
          <button class="btn vote-btn" type="button" data-helpful="no">${icon("no")} No</button>
        </div>
      </div>
      <form class="vote-more" hidden>
        <label for="vote-comment">What was missing?</label>
        <textarea id="vote-comment" name="comment" rows="3" maxlength="1000"></textarea>
        <div class="row"><button class="btn primary" type="submit">Send</button><button class="btn ghost" type="button" data-skip>Skip</button></div>
      </form>
      <p class="vote-done" hidden>${icon("check")} Thanks</p>
    </section>
    ${p.related.length
      ? html`<section class="related">
      <h2 class="eyebrow">Related</h2>
      <div class="related-grid">${p.related.map((r) => html`<a href="/a/${r.slug}"><b>${r.title}</b>${r.summary ? html`<span class="muted">${r.summary}</span>` : ""}</a>`)}</div>
    </section>`
      : ""}
  </article>
  ${toc(p.toc)}
</div>
${p.s.contact_on ? stillNeedHelp(p.a.slug) : ""}`;

// ----- Search -----

export type ShownHit = Readonly<{ slug: string; title: Segments; snippet: Segments; category: string | null }>;

export const results = (q: string, hits: readonly ShownHit[], s: Settings) => html`
<div class="wrap narrow search-page">
  <h1 class="sr">Search</h1>
  ${searchBox({ size: "hero", q })}
  ${q
    ? html`<p class="muted count-line">${plural(hits.length, "result")} for “${q}”</p>
    ${hits.length
      ? html`<ol class="hits">${hits.map(
          (h) => html`<li><a href="/a/${h.slug}">${h.category ? html`<span class="eyebrow">${h.category}</span>` : ""}<b>${marks(h.title)}</b><span class="snippet">${marks(h.snippet)}</span></a></li>`,
        )}</ol>`
      : html`<div class="empty">${icon("search", 28)}<h2>Nothing found</h2>${s.contact_on ? html`<a class="btn primary" href="/contact?q=${encodeURIComponent(q)}">${icon("mail")} Ask us</a>` : ""}</div>`}`
    : ""}
</div>`;

// ----- Contact -----

const fieldError = (e: Errors, k: string) => (e[k] ? html`<span class="error">${e[k]}</span>` : "");

export const contact = (p: Readonly<{ v: MessageInput; errors: Errors; about?: Pick<ArticleCard, "title" | "slug"> }>) => html`
<div class="wrap narrow contact">
  <nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a>${icon("chevron", 14)}<span aria-current="page">Contact</span></nav>
  <h1>Contact us</h1>
  <form class="card form" method="post" action="/contact" data-post>
    ${p.about ? html`<p class="about">${icon("file", 16)} <a href="/a/${p.about.slug}">${p.about.title}</a></p><input type="hidden" name="article" value="${p.about.slug}">` : ""}
    <div class="two">
      <label>Name <input name="name" value="${p.v.name}" required maxlength="120" autocomplete="name">${fieldError(p.errors, "name")}</label>
      <label>Email <input name="email" type="email" value="${p.v.email}" required maxlength="200" autocomplete="email">${fieldError(p.errors, "email")}</label>
    </div>
    <label>Subject <input name="subject" value="${p.v.subject}" maxlength="160"></label>
    <label>Message <textarea name="body" rows="7" required maxlength="5000">${p.v.body}</textarea>${fieldError(p.errors, "body")}</label>
    <div class="row end"><button class="btn primary" type="submit">${icon("mail")} Send</button></div>
  </form>
</div>`;

export const sent = () => html`
<div class="wrap narrow done-page">
  <span class="done-mark">${icon("check", 30)}</span>
  <h1>Message sent</h1>
  <p class="lead">We'll reply by email.</p>
  <a class="btn" href="/">${icon("back")} Back to help</a>
</div>`;

export const message = (title: string, link?: Readonly<{ href: string; label: string }>) => html`
<div class="wrap narrow done-page">
  <h1>${title}</h1>
  ${link ? html`<a class="btn" href="${link.href}">${icon("back")} ${link.label}</a>` : ""}
</div>`;

export const helpfulLabel = (a: Pick<ArticleCard, "helpful_yes" | "helpful_no">) => {
  const p = helpfulPercent(a.helpful_yes, a.helpful_no);
  return p === null ? "–" : `${p}%`;
};
