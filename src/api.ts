// /api/v1: the team's side of the help center for scripts and AI agents. Write and publish
// articles, keep the categories, work through contact messages, and read feedback and what people
// search for. Each call carries a key made under Team > Settings > API keys, as
// Authorization: Bearer help_…; errors are {"error": {"code", "message", "fix"}}.
// The rules live in apirules.ts and model.ts; this file reads requests and calls the store.
import { Hono, type Context } from "hono";
import {
  articleChange, articleFilterFrom, articleJson, bodyFrom, categoryChange, categoryJson, daysFrom, fail, feedbackFilterFrom, feedbackJson, keyFrom, matchesFilter, pageFrom,
  pageOf, pageOfFetched, requestJson, requestStatusFrom, sinceDay, slugFor, type ApiFailure, type Result,
} from "./apirules.js";
import { render as markdown } from "./markdown.js";
import { dailySeries, dayIn, type Article, type Viewer } from "./model.js";
import * as store from "./store.js";
import { categoryIcons } from "./views/icons.js";
import { origin, timeZone } from "./web.js";

type Env = { Variables: { key: store.ApiKey } };
export const api = new Hono<Env>();

const send = (c: Context, e: ApiFailure) => c.json({ error: { code: e.code, message: e.message, fix: e.fix } }, e.status);

// Runs `then` with a result's value, or answers with its error.
const using = <T>(c: Context, r: Result<T>, then: (v: T) => Response | Promise<Response>) => (r.ok ? then(r.value) : send(c, r.error));

const body = async (c: Context): Promise<Result<Readonly<Record<string, unknown>>>> => {
  const text = await c.req.text();
  if (!text.trim()) return { ok: true, value: {} };
  try {
    return bodyFrom(JSON.parse(text));
  } catch {
    return fail(400, "BODY_INVALID", "The body is not valid JSON.", 'Send Content-Type: application/json and a body like {"title": "…"}.');
  }
};

const id = (c: Context, name = "id") => {
  const n = Number(c.req.param(name));
  return Number.isInteger(n) && n > 0 && n < 2 ** 31 ? n : 0;
};

// Who the API acts as: an editor named after the key, so articles show who changed them.
const actor = (c: Context<Env>): Viewer => ({ team: true, editor: true, name: `API key "${c.get("key").label}"` });

const endpoints = [
  "GET    /api/v1/articles?status=draft|published&visibility=public|team&category_id=&q=&limit=&offset=",
  "POST   /api/v1/articles {title, body?, summary?, slug?, category_id?, visibility?: public|team, status?: draft|published (or draft: true|false)}",
  "GET    /api/v1/articles/:id (an id or a slug)",
  "PATCH  /api/v1/articles/:id {any of the fields above}",
  "POST   /api/v1/articles/:id/publish",
  "POST   /api/v1/articles/:id/unpublish",
  "DELETE /api/v1/articles/:id",
  "GET    /api/v1/categories?limit=&offset=",
  "POST   /api/v1/categories {name, description?, icon?, slug?}",
  "GET    /api/v1/categories/:id",
  "PATCH  /api/v1/categories/:id {name?, description?, icon?, slug?}",
  "DELETE /api/v1/categories/:id (its articles stay, with no category)",
  "GET    /api/v1/requests?status=open|done&limit=&offset=",
  "GET    /api/v1/requests/:id",
  "PATCH  /api/v1/requests/:id {status: done|open}",
  "GET    /api/v1/feedback?article_id=&helpful=true|false&comments=true&limit=&offset=",
  "GET    /api/v1/insights?days=30",
];

// The list is open to anyone, so an agent can find its way before it has a key.
api.get("/", (c) =>
  c.json({
    endpoints,
    auth: "Authorization: Bearer <key> (or Basic with the key as the user name, X-Api-Key, or ?token=). An editor makes keys under Team > Settings > API keys.",
    paging: "Lists take ?limit= (1 to 200, default 50) and ?offset=, and answer next_offset, null on the last page.",
    errors: '{"error": {"code", "message", "fix"}}',
    public: ["GET /api/search?q=", "GET /api/articles"],
  }),
);

api.use("*", async (c, next) => {
  c.header("Cache-Control", "no-store");
  const raw = keyFrom({ authorization: c.req.header("authorization"), xApiKey: c.req.header("x-api-key"), token: c.req.query("token") });
  const key = raw ? await store.keyFor(raw) : undefined;
  if (!key)
    return send(c, {
      status: 401,
      code: raw ? "API_KEY_INVALID" : "API_KEY_REQUIRED",
      message: raw ? "That API key is not one this help center knows, or it was turned off." : "This needs an API key.",
      fix: "An editor makes a key under Team > Settings > API keys. Send it as Authorization: Bearer <key>.",
    });
  c.set("key", key);
  await next();
});

// ----- Articles -----

const articleNotFound: ApiFailure = { status: 404, code: "ARTICLE_NOT_FOUND", message: "There is no article with that id or slug.", fix: "GET /api/v1/articles lists them." };

// An article by its id or its address (old addresses too).
const findArticle = async (ref: string): Promise<Article | undefined> => {
  if (/^\d+$/.test(ref)) return Number(ref) < 2 ** 31 ? store.articleById(Number(ref)) : undefined;
  const found = await store.articleBySlug(ref);
  const final = found && "redirect" in found ? await store.articleBySlug(found.redirect) : found;
  return final && !("redirect" in final) ? final : undefined;
};

// Reads as an editor: drafts and team-only articles included.
const editorView: Viewer = { team: true, editor: true, name: "API" };

const categoryName = async (categoryId: number | null) =>
  categoryId === null ? null : ((await store.categories(editorView)).find((x) => x.id === categoryId)?.name ?? null);

const oneArticle = async (c: Context, articleId: number, status: 200 | 201 = 200) => {
  const a = (await store.articleById(articleId))!;
  return c.json({ article: articleJson(a, origin(c), await categoryName(a.category_id)) }, status);
};

api.get("/articles", (c) =>
  using(c, pageFrom(c.req.query()), (p) =>
    using(c, articleFilterFrom(c.req.query()), async (f) => {
      const all = (await store.teamArticles()).filter(matchesFilter(f));
      const page = pageOf(all, p);
      return c.json({ articles: page.items.map((a) => articleJson(a, origin(c), a.category)), count: all.length, next_offset: page.next_offset });
    }),
  ),
);

api.post("/articles", async (c) =>
  using(c, await body(c), async (b) =>
    using(c, articleChange(b, undefined, await store.categoryIds()), async ({ value, slugGiven }) =>
      using(c, slugFor(value.slug, slugGiven, await store.takenSlugs(0), "article"), async (slug) => {
        const a = { ...value, slug };
        const newId = await store.createArticle(a, markdown(a.body).text, actor(c));
        return oneArticle(c, newId, 201);
      }),
    ),
  ),
);

api.get("/articles/:id", async (c) => {
  const a = await findArticle(c.req.param("id"));
  return a ? c.json({ article: articleJson(a, origin(c), await categoryName(a.category_id)) }) : send(c, articleNotFound);
});

// Saves an article with the editor's rules: the old address keeps working (store.updateArticle).
const save = async (c: Context<Env>, ref: string, change: (b: Readonly<Record<string, unknown>>) => Readonly<Record<string, unknown>>) => {
  const a = await findArticle(ref);
  if (!a) return send(c, articleNotFound);
  return using(c, await body(c), async (b) =>
    using(c, articleChange(change(b), a, await store.categoryIds()), async ({ value, slugGiven }) =>
      using(c, slugFor(value.slug, slugGiven && value.slug !== a.slug, await store.takenSlugs(a.id), "article"), async (slug) => {
        const next = { ...value, slug };
        await store.updateArticle(a.id, next, markdown(next.body).text, actor(c));
        return oneArticle(c, a.id);
      }),
    ),
  );
};

api.patch("/articles/:id", (c) => save(c, c.req.param("id"), (b) => b));
api.post("/articles/:id/publish", (c) => save(c, c.req.param("id"), () => ({ status: "published" })));
api.post("/articles/:id/unpublish", (c) => save(c, c.req.param("id"), () => ({ status: "draft" })));

api.delete("/articles/:id", async (c) => {
  const a = await findArticle(c.req.param("id"));
  if (!a) return send(c, articleNotFound);
  await store.deleteArticle(a.id);
  return c.body(null, 204);
});

// ----- Categories -----

const categoryNotFound: ApiFailure = { status: 404, code: "CATEGORY_NOT_FOUND", message: "There is no category with that id.", fix: "GET /api/v1/categories lists them." };

const findCategory = async (categoryId: number) => (await store.categories(editorView)).find((x) => x.id === categoryId);

const oneCategory = async (c: Context, categoryId: number, status: 200 | 201 = 200) => c.json({ category: categoryJson((await findCategory(categoryId))!, origin(c)) }, status);

api.get("/categories", (c) =>
  using(c, pageFrom(c.req.query()), async (p) => {
    const all = await store.categories(editorView);
    const page = pageOf(all, p);
    return c.json({ categories: page.items.map((x) => categoryJson(x, origin(c))), count: all.length, next_offset: page.next_offset });
  }),
);

api.post("/categories", async (c) =>
  using(c, await body(c), (b) =>
    using(c, categoryChange(b, undefined, categoryIcons), async ({ value, slugGiven }) =>
      using(c, slugFor(value.slug, slugGiven, await store.categorySlugs(0), "category"), async (slug) => oneCategory(c, await store.createCategory({ ...value, slug }), 201)),
    ),
  ),
);

api.get("/categories/:id", async (c) => {
  const cat = await findCategory(id(c));
  return cat ? c.json({ category: categoryJson(cat, origin(c)) }) : send(c, categoryNotFound);
});

api.patch("/categories/:id", async (c) => {
  const cat = await findCategory(id(c));
  if (!cat) return send(c, categoryNotFound);
  return using(c, await body(c), (b) =>
    using(c, categoryChange(b, cat, categoryIcons), async ({ value, slugGiven }) =>
      using(c, slugFor(value.slug, slugGiven && value.slug !== cat.slug, await store.categorySlugs(cat.id), "category"), async (slug) => {
        await store.updateCategory(cat.id, { ...value, slug });
        return oneCategory(c, cat.id);
      }),
    ),
  );
});

api.delete("/categories/:id", async (c) => {
  const cat = await findCategory(id(c));
  if (!cat) return send(c, categoryNotFound);
  await store.deleteCategory(cat.id);
  return c.body(null, 204);
});

// ----- Contact requests -----

const requestNotFound: ApiFailure = { status: 404, code: "REQUEST_NOT_FOUND", message: "There is no contact request with that id.", fix: "GET /api/v1/requests lists them." };

api.get("/requests", (c) =>
  using(c, pageFrom(c.req.query()), (p) =>
    using(c, requestStatusFrom(c.req.query("status"), "query"), async (status) => {
      const page = pageOfFetched(await store.messagesPage(status, p.limit, p.offset), p);
      return c.json({ requests: page.items.map(requestJson), open: await store.openMessages(), next_offset: page.next_offset });
    }),
  ),
);

api.get("/requests/:id", async (c) => {
  const m = await store.message(id(c));
  return m ? c.json({ request: requestJson(m) }) : send(c, requestNotFound);
});

api.patch("/requests/:id", async (c) => {
  const m = await store.message(id(c));
  if (!m) return send(c, requestNotFound);
  return using(c, await body(c), (b) =>
    using(c, requestStatusFrom(b.status, "body"), async (status) => {
      await store.setMessageStatus(m.id, status!);
      return c.json({ request: requestJson((await store.message(m.id))!) });
    }),
  );
});

// ----- Feedback and insights -----

api.get("/feedback", (c) =>
  using(c, pageFrom(c.req.query()), (p) =>
    using(c, feedbackFilterFrom(c.req.query()), async (f) => {
      const page = pageOfFetched(await store.feedbackPage(f, p.limit, p.offset), p);
      return c.json({ feedback: page.items.map(feedbackJson), next_offset: page.next_offset });
    }),
  ),
);

api.get("/insights", (c) =>
  using(c, daysFrom(c.req.query("days")), async (days) => {
    const today = dayIn(new Date(), timeZone);
    const i = await store.insights(days, sinceDay(today, days));
    return c.json({
      days,
      searches: i.searches,
      top_searches: i.top.map((s) => ({ query: s.query, count: s.n, results: s.results })),
      no_result_searches: i.empty.map((s) => ({ query: s.query, count: s.n })),
      votes: i.votes,
      top_articles: i.articles.map((a) => ({ id: a.id, slug: a.slug, title: a.title, views: a.views, helpful_yes: a.yes, helpful_no: a.no })),
      views: dailySeries(i.views, days, today).map((d) => ({ date: d.day, views: d.n })),
    });
  }),
);

api.notFound((c) => send(c, { status: 404, code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints." }));
