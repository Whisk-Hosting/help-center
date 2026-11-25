// What anyone can open: the help center itself, search, the contact form, and the plain-text and
// JSON copies of articles for search engines and AI agents.
import type { Hono } from "hono";
import { render as markdown } from "../markdown.js";
import { checkMessage, dayIn, highlight, mayRead, normalizeQuery, related, searchTerms, segmentsOf, tsQuery, type ArticleCard, type Viewer } from "../model.js";
import * as store from "../store.js";
import * as views from "../views/public.js";
import { enqueue, log, queueAvailable } from "../whisk.js";
import { sendMessage } from "../functions.js";
import { form, idParam, notFound, origin, render, showDate, timeZone, viewer, who } from "../web.js";

const groupBy = (cards: readonly ArticleCard[]): ReadonlyMap<number, readonly ArticleCard[]> =>
  cards.reduce((m, a) => (a.category_id === null ? m : new Map(m).set(a.category_id, [...(m.get(a.category_id) ?? []), a])), new Map<number, readonly ArticleCard[]>());

const searchFor = async (v: Viewer, q: string, limit = 8) => {
  const terms = searchTerms(q);
  const hits = await store.search(v, tsQuery(terms, "all"), tsQuery(terms, "any"), terms.join(" "), limit);
  return hits.map((h) => ({ slug: h.slug, title: highlight(h.title, terms), snippet: segmentsOf(h.snippet), category: h.category }));
};

const markdownCopy = (a: { title: string; summary: string; body: string }, url: string) =>
  `# ${a.title}\n\n${a.summary ? `> ${a.summary}\n\n` : ""}${a.body}\n\nSource: ${url}\n`;

export const publicRoutes = (app: Hono) => {
  app.get("/", async (c) => {
    const v = viewer(c);
    const [s, cats, cards, popular] = await Promise.all([store.settings(), store.categories(v), store.cards(v), store.popular(v, 6)]);
    return render(c, s.site_name, views.home({ s, cats, byCat: groupBy(cards), popular }), { description: s.greeting, canonical: `${origin(c)}/` });
  });

  app.get("/c/:slug", async (c) => {
    const v = viewer(c);
    const cats = await store.categories(v);
    const cat = cats.find((x) => x.slug === c.req.param("slug"));
    if (!cat || cat.articles === 0) return notFound(c);
    const cards = (await store.cards(v)).filter((a) => a.category_id === cat.id);
    return render(c, cat.name, views.category(cat, cards, cats), { search: true, description: cat.description, canonical: `${origin(c)}/c/${cat.slug}` });
  });

  app.get("/a/:slug", async (c) => {
    const v = viewer(c);
    const raw = c.req.param("slug");
    const asMarkdown = raw.endsWith(".md");
    const slug = asMarkdown ? raw.slice(0, -3) : raw;
    const found = await store.articleBySlug(slug);
    if (!found) return notFound(c);
    if ("redirect" in found) return c.redirect(`/a/${found.redirect}${asMarkdown ? ".md" : ""}`, 301);
    if (!mayRead(found, v)) return found.visibility === "team" && !v.team ? c.redirect(`/.whisk/login?return=${encodeURIComponent(c.req.path)}`) : notFound(c);
    const url = `${origin(c)}/a/${found.slug}`;
    if (asMarkdown) {
      c.header("Cache-Control", v.team ? "private, no-store" : "public, max-age=300");
      return c.text(markdownCopy(found, url), 200, { "content-type": "text/markdown; charset=utf-8" });
    }
    const [cats, cards, s] = await Promise.all([store.categories(v), store.cards(v), store.settings()]);
    const r = markdown(found.body);
    const cat = cats.find((x) => x.id === found.category_id);
    const siblings = cards.filter((x) => x.category_id === found.category_id);
    const page = views.article({
      a: found,
      ...r,
      cat,
      siblings,
      related: related(found, cards.filter((x) => x.status === "published")),
      s,
      v,
      updated: showDate(found.updated_at),
    });
    return render(c, found.title, page, { search: true, description: found.summary, canonical: url, noindex: found.status !== "published" || found.visibility !== "public" });
  });

  // Counts a read. The page asks for this once it has loaded, so pages can be cached at the edge
  // and still be counted.
  app.get("/seen/:id", async (c) => {
    const id = idParam(c);
    if (id) await store.recordView(id, dayIn(new Date(), timeZone)).catch((err) => log.warn({ err: String(err) }, "view not counted"));
    c.header("Cache-Control", "no-store");
    return c.body(null, 204);
  });

  app.get("/search", async (c) => {
    const v = viewer(c);
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const hits = q ? await searchFor(v, q, 30) : [];
    const query = normalizeQuery(q);
    if (query) await store.logSearch(query, hits.length);
    return render(c, q ? `“${q}”` : "Search", views.results(q, hits, await store.settings()), { noindex: true });
  });

  // The live results under the search box. The page asks with log=1 once the person stops
  // typing, so the insights see what they meant rather than every keystroke.
  app.get("/api/search", async (c) => {
    const v = viewer(c);
    const q = (c.req.query("q") ?? "").trim().slice(0, 200);
    const hits = q ? await searchFor(v, q) : [];
    const query = normalizeQuery(q);
    if (query && c.req.query("log") === "1") await store.logSearch(query, hits.length);
    c.header("Cache-Control", v.team ? "private, no-store" : "public, max-age=60");
    return c.json({ query: q, results: hits.map((h) => ({ ...h, url: `${origin(c)}/a/${h.slug}` })) });
  });

  app.get("/api/articles", async (c) => {
    const v = viewer(c);
    const [cats, cards] = await Promise.all([store.categories(v), store.cards(v)]);
    const name = new Map(cats.map((x) => [x.id, x.name]));
    c.header("Cache-Control", v.team ? "private, no-store" : "public, max-age=300");
    return c.json({
      articles: cards
        .filter((a) => a.status === "published")
        .map((a) => ({ slug: a.slug, title: a.title, summary: a.summary, category: a.category_id ? name.get(a.category_id) : null, updated_at: a.updated_at, url: `${origin(c)}/a/${a.slug}`, markdown: `${origin(c)}/a/${a.slug}.md` })),
    });
  });

  app.post("/feedback", async (c) => {
    const f = await form(c);
    const id = Number(f.article);
    const a = Number.isInteger(id) && id > 0 ? await store.articleById(id) : undefined;
    if (!a || !mayRead(a, viewer(c))) return c.json({ error: { code: "NOT_FOUND", message: "No such article.", fix: "Vote from an article page." } }, 404);
    const comment = typeof f.comment === "string" ? f.comment.trim().slice(0, 1000) : "";
    await store.vote(a.id, f.helpful === "yes" || f.helpful === true, comment);
    return c.json({ ok: true });
  });

  app.get("/contact", async (c) => {
    const s = await store.settings();
    if (!s.contact_on) return notFound(c);
    const slug = c.req.query("article") ?? "";
    const about = slug ? await store.articleBySlug(slug) : undefined;
    const q = c.req.query("q") ?? "";
    return render(
      c,
      "Contact us",
      views.contact({
        v: { name: who(c).name ?? "", email: who(c).email ?? "", subject: q ? `About “${q.slice(0, 100)}”` : "", body: "", article: slug },
        errors: {},
        about: about && !("redirect" in about) && mayRead(about, viewer(c)) ? about : undefined,
      }),
      { search: true },
    );
  });

  app.post("/contact", async (c) => {
    const s = await store.settings();
    if (!s.contact_on) return notFound(c);
    const checked = checkMessage(await form(c));
    if (!checked.ok) return render(c, "Contact us", views.contact({ v: checked.value, errors: checked.errors }), { status: 400, search: true });
    const id = await store.addMessage(checked.value);
    await deliver(id);
    return c.redirect("/contact/sent", 303);
  });

  app.get("/contact/sent", (c) => render(c, "Message sent", views.sent(), { noindex: true }));

  app.get("/robots.txt", (c) => c.text(`User-agent: *\nAllow: /\nDisallow: /team\n\nSitemap: ${origin(c)}/sitemap.xml\n`));

  app.get("/sitemap.xml", async (c) => {
    const anyone: Viewer = { team: false, editor: false, name: "" };
    const [cats, articles] = await Promise.all([store.categories(anyone), store.fullArticles(anyone)]);
    const o = origin(c);
    const urls = [
      `<url><loc>${o}/</loc></url>`,
      ...cats.filter((x) => x.articles > 0).map((x) => `<url><loc>${o}/c/${x.slug}</loc></url>`),
      ...articles.map((a) => `<url><loc>${o}/a/${a.slug}</loc><lastmod>${new Date(a.updated_at).toISOString().slice(0, 10)}</lastmod></url>`),
    ];
    c.header("Cache-Control", "public, max-age=3600");
    return c.body(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`, 200, {
      "content-type": "application/xml; charset=utf-8",
    });
  });

  // llms.txt (llmstxt.org): an index an AI agent reads to answer from this help center.
  app.get("/llms.txt", async (c) => {
    const anyone: Viewer = { team: false, editor: false, name: "" };
    const [s, cats, articles] = await Promise.all([store.settings(), store.categories(anyone), store.fullArticles(anyone)]);
    const o = origin(c);
    const sections = cats
      .filter((x) => x.articles > 0)
      .map((x) => [`## ${x.name}`, "", ...articles.filter((a) => a.category_id === x.id).map((a) => `- [${a.title}](${o}/a/${a.slug}.md)${a.summary ? `: ${a.summary}` : ""}`)].join("\n"));
    c.header("Cache-Control", "public, max-age=3600");
    return c.text([`# ${s.site_name}`, "", `> Help articles. Every article is also at /a/<slug>.md as Markdown, all of them at ${o}/llms-full.txt, and search at ${o}/api/search?q=…`, "", ...sections, ""].join("\n"));
  });

  app.get("/llms-full.txt", async (c) => {
    const anyone: Viewer = { team: false, editor: false, name: "" };
    const [s, articles] = await Promise.all([store.settings(), store.fullArticles(anyone)]);
    c.header("Cache-Control", "public, max-age=3600");
    return c.text([`# ${s.site_name}`, "", ...articles.map((a) => markdownCopy(a, `${origin(c)}/a/${a.slug}`))].join("\n---\n\n"));
  });
};

// Hands a new message to the queue, which emails the team with retries. Where there is no queue
// (a local run, a preview), it is emailed now; if that fails, the message is still kept.
const deliver = async (id: number) => {
  try {
    if (queueAvailable()) await enqueue("message.received", { message_id: id }, `message-${id}`);
    else await sendMessage(id);
  } catch (err) {
    log.error({ err: String(err), message_id: id }, "message kept but not emailed");
  }
};

