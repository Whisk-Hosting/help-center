// The team's side, under /team: only editors get past the check at the top. The platform keeps
// /team private (whisk.yaml); the check here decides which of the team may edit.
import type { Context, Hono } from "hono";
import { html } from "hono/html";
import { keyLabel } from "../apirules.js";
import * as demo from "../demo.js";
import { render as markdown } from "../markdown.js";
import { checkArticle, checkCategory, checkSettings, dailySeries, dayIn, move, uniqueSlug, type ArticleInput } from "../model.js";
import * as store from "../store.js";
import { categoryIcons } from "../views/icons.js";
import type { Html } from "../views/layout.js";
import { message } from "../views/public.js";
import * as views from "../views/team.js";
import { log, whiskApi } from "../whisk.js";
import { assets, form, idParam, notFound, origin, render, showDate, timeZone, viewer } from "../web.js";

// Messages shown after a redirect, by key, so no text travels in the address.
const flashes: Readonly<Record<string, string>> = {
  saved: "Saved",
  published: "Published",
  created: "Created",
  deleted: "Deleted",
  key_off: "Key turned off",
  done: "Marked done",
  reopened: "Reopened",
};
const flash = (c: Context) => flashes[c.req.query("ok") ?? ""];

const page = async (c: Context, section: views.Section, title: string, body: Html, status?: 200 | 400) =>
  render(c, title, html`${views.teamNav(section, await store.openMessages())}${body}`, { noindex: true, status });

const relative = (d: Date) => {
  const mins = Math.round((Date.now() - new Date(d).getTime()) / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  if (mins < 60 * 24) return `${Math.round(mins / 60)} h ago`;
  if (mins < 60 * 24 * 7) return `${Math.round(mins / 1440)} d ago`;
  return showDate(d);
};

export const teamRoutes = (app: Hono) => {
  app.use("/team", gate);
  app.use("/team/*", gate);

  app.get("/team", (c) => c.redirect("/team/articles"));

  // ----- Articles -----

  app.get("/team/articles", async (c) => {
    const all = await store.teamArticles();
    const filter = (["all", "published", "draft", "team"] as const).find((f) => f === c.req.query("filter")) ?? "all";
    const q = (c.req.query("q") ?? "").trim().toLowerCase();
    const pass: Record<views.Filter, (a: store.TeamArticle) => boolean> = {
      all: () => true,
      published: (a) => a.status === "published",
      draft: (a) => a.status === "draft",
      team: (a) => a.visibility === "team",
    };
    const counts = { all: all.length, published: all.filter(pass.published).length, draft: all.filter(pass.draft).length, team: all.filter(pass.team).length };
    const list = all.filter(pass[filter]).filter((a) => !q || a.title.toLowerCase().includes(q) || (a.category ?? "").toLowerCase().includes(q));
    return page(c, "articles", "Articles", views.articles({ list, filter, q, counts, ok: flash(c), when: relative }));
  });

  app.get("/team/articles/new", async (c) => {
    const title = (c.req.query("title") ?? "").slice(0, 160);
    const cats = await store.categories(viewer(c));
    return page(
      c,
      "articles",
      "New article",
      views.editor({ v: { title, slug: "", summary: "", body: "", category_id: cats[0]?.id ?? null, visibility: "public", status: "draft" }, cats, errors: {}, uploads: demo.mayUpload(), editorJs: assets.editor }),
    );
  });

  app.post("/team/articles", async (c) => {
    const [f, ids, cats] = await Promise.all([form(c), store.categoryIds(), store.categories(viewer(c))]);
    const checked = checkArticle(f, ids);
    if (!checked.ok) return page(c, "articles", "New article", views.editor({ v: checked.value, cats, errors: checked.errors, uploads: demo.mayUpload(), editorJs: assets.editor }), 400);
    const a = { ...checked.value, slug: uniqueSlug(checked.value.slug, await store.takenSlugs(0)) };
    const id = await store.createArticle(a, markdown(a.body).text, viewer(c));
    return c.redirect(`/team/articles/${id}?ok=${a.status === "published" ? "published" : "created"}`, 303);
  });

  app.get("/team/articles/:id", async (c) => {
    const [a, cats] = await Promise.all([store.articleById(idParam(c)), store.categories(viewer(c))]);
    if (!a) return notFound(c);
    return page(c, "articles", a.title, views.editor({ a, v: a, cats, errors: {}, ok: flash(c), uploads: demo.mayUpload(), editorJs: assets.editor }));
  });

  app.post("/team/articles/:id", async (c) => {
    const id = idParam(c);
    const [a, f, ids, cats] = await Promise.all([store.articleById(id), form(c), store.categoryIds(), store.categories(viewer(c))]);
    if (!a) return notFound(c);
    const checked = checkArticle(f, ids);
    if (!checked.ok) return page(c, "articles", a.title, views.editor({ a, v: checked.value, cats, errors: checked.errors, uploads: demo.mayUpload(), editorJs: assets.editor }), 400);
    const next: ArticleInput = { ...checked.value, slug: uniqueSlug(checked.value.slug, await store.takenSlugs(id)) };
    await store.updateArticle(id, next, markdown(next.body).text, viewer(c));
    const ok = next.status === "published" && a.status !== "published" ? "published" : "saved";
    return c.redirect(`/team/articles/${id}?ok=${ok}`, 303);
  });

  app.post("/team/articles/:id/delete", async (c) => {
    await store.deleteArticle(idParam(c));
    return c.redirect("/team/articles?ok=deleted", 303);
  });

  // Images for articles and the logo: the browser sends the file straight to Whisk storage.
  app.post("/team/uploads", async (c) => {
    if (!demo.mayUpload()) return c.json({ error: { code: "DEMO_NO_UPLOADS", message: "The demo doesn't take uploads.", fix: "Deploy your own copy to add images." } }, 403);
    const f = await form(c);
    const type = typeof f.content_type === "string" ? f.content_type : "";
    if (!/^image\/(png|jpeg|webp|gif|avif|heic|svg\+xml)$/.test(type))
      return c.json({ error: { code: "NOT_AN_IMAGE", message: "Only images can be added here.", fix: "Choose a PNG, JPEG, WebP, GIF or SVG file." } }, 400);
    const filename = (typeof f.filename === "string" ? f.filename : "image").replace(/[^\w.\- ]/g, "").slice(0, 100) || "image";
    try {
      const up = await whiskApi<{ id: string; url: string; fields: Record<string, string> }>("/uploads", { filename, content_type: type, max_bytes: 20 * 1024 * 1024, visibility: "public" });
      return c.json({ id: up.id, url: up.url, fields: up.fields });
    } catch (err) {
      log.error({ err: String(err) }, "upload not authorized");
      return c.json({ error: { code: "UPLOAD_FAILED", message: "The upload couldn't start.", fix: "Try again in a moment." } }, 502);
    }
  });

  // ----- Categories -----

  const categoriesPage = async (c: Context, extra: { errors?: Record<string, string>; status?: 200 | 400; editing?: number } = {}) =>
    page(c, "categories", "Categories", views.categories({ cats: await store.categories(viewer(c)), errors: extra.errors ?? {}, ok: flash(c), editing: extra.editing }), extra.status);

  app.get("/team/categories", (c) => categoriesPage(c));

  app.post("/team/categories", async (c) => {
    const checked = checkCategory(await form(c), categoryIcons);
    if (!checked.ok) return categoriesPage(c, { errors: checked.errors, status: 400 });
    await store.createCategory({ ...checked.value, slug: uniqueSlug(checked.value.slug, await store.categorySlugs(0)) });
    return c.redirect("/team/categories?ok=created", 303);
  });

  app.post("/team/categories/:id", async (c) => {
    const id = idParam(c);
    const checked = checkCategory(await form(c), categoryIcons);
    if (!checked.ok) return categoriesPage(c, { errors: checked.errors, status: 400, editing: id });
    await store.updateCategory(id, { ...checked.value, slug: uniqueSlug(checked.value.slug, await store.categorySlugs(id)) });
    return c.redirect("/team/categories?ok=saved", 303);
  });

  app.post("/team/categories/:id/move", async (c) => {
    const f = await form(c);
    const ids = (await store.categories(viewer(c))).map((x) => x.id);
    await store.reorderCategories(move(ids, idParam(c), f.dir === "down" ? "down" : "up"));
    return c.redirect("/team/categories", 303);
  });

  app.post("/team/categories/:id/delete", async (c) => {
    await store.deleteCategory(idParam(c));
    return c.redirect("/team/categories?ok=deleted", 303);
  });

  // ----- Messages -----

  app.get("/team/messages", async (c) => {
    const status = c.req.query("status") === "done" ? "done" : "open";
    const [list, open] = await Promise.all([store.messages(status), store.openMessages()]);
    return page(c, "messages", "Messages", views.messages({ list, status, open, when: relative }));
  });

  app.get("/team/messages/:id", async (c) => {
    const m = await store.message(idParam(c));
    if (!m) return notFound(c);
    return page(c, "messages", m.subject || m.name, views.messageView(m, relative));
  });

  app.post("/team/messages/:id/status", async (c) => {
    const f = await form(c);
    const status = f.status === "open" ? "open" : "done";
    await store.setMessageStatus(idParam(c), status);
    return c.redirect(status === "done" ? "/team/messages?ok=done" : `/team/messages/${idParam(c)}`, 303);
  });

  // ----- Insights -----

  app.get("/team/insights", async (c) => {
    const days = 30;
    const today = dayIn(new Date(), timeZone);
    const since = new Date(Date.parse(`${today}T00:00:00Z`) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
    const [i, open] = await Promise.all([store.insights(days, since), store.openMessages()]);
    const dayLabel = (d: string) => new Intl.DateTimeFormat("en-US", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${d}T00:00:00Z`));
    return page(c, "insights", "Insights", views.insights({ i: { ...i, views: dailySeries(i.views, days, today) }, open, when: dayLabel, ago: relative }));
  });

  // ----- Settings -----

  // The API keys panel: the list, or an error in its place if it can't be read.
  const keysPanel = async (c: Context, extra: { created?: string; error?: string } = {}): Promise<views.KeysPanel> => {
    const list = await store.apiKeys().catch((err) => {
      log.error({ err: String(err) }, "api keys not read");
      return undefined;
    });
    return { list, base: origin(c), created: extra.created, error: extra.error, when: relative };
  };

  const settingsPage = async (c: Context, keys: views.KeysPanel, status?: 200 | 400) =>
    page(c, "settings", "Settings", views.settings({ s: await store.settings(), errors: {}, ok: flash(c), uploads: demo.mayUpload(), keys }), status);

  app.get("/team/settings", async (c) => settingsPage(c, await keysPanel(c)));

  // A new key is shown on this response only; the database keeps its hash.
  app.post("/team/settings/keys", async (c) => {
    const label = keyLabel((await form(c)).label);
    if (!label) return settingsPage(c, await keysPanel(c, { error: "Give the key a name, like the script or tool that will use it." }), 400);
    const key = await store.createKey(label, viewer(c).name);
    log.info({ key: label, by: viewer(c).name }, "api key made");
    return settingsPage(c, await keysPanel(c, { created: key }));
  });

  app.post("/team/settings/keys/:id/revoke", async (c) => {
    const label = await store.revokeKey(idParam(c));
    if (label) log.info({ key: label, by: viewer(c).name }, "api key turned off");
    return c.redirect("/team/settings?ok=key_off#api", 303);
  });

  app.post("/team/settings", async (c) => {
    const current = await store.settings();
    const checked = checkSettings(await form(c), current);
    if (!checked.ok) return page(c, "settings", "Settings", views.settings({ s: checked.value, errors: checked.errors, uploads: demo.mayUpload(), keys: await keysPanel(c) }), 400);
    // The demo keeps its contact address empty, so nothing is ever emailed from it.
    await store.saveSettings(demo.on() ? { ...checked.value, contact_email: "", logo_id: current.logo_id } : checked.value);
    return c.redirect("/team/settings?ok=saved", 303);
  });
};

// Editors only. In the demo, a visitor who hasn't pressed Look around sees the landing card.
const gate = async (c: Context, next: () => Promise<void>) => {
  const v = viewer(c);
  if (v.editor) return next();
  if (demo.on()) return render(c, "Look around", demo.landing(), { noindex: true });
  if (!v.team) return c.redirect(`/.whisk/login?return=${encodeURIComponent(c.req.path)}`);
  return render(c, "Not allowed", message("Editing is for the help-editors group"), { status: 403, noindex: true });
};
