import { serve as nodeServe } from "@hono/node-server";
import { Hono } from "hono";
import { serve as inngestServe } from "inngest/hono";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { api } from "./api.js";
import { sql } from "./db.js";
import * as demo from "./demo.js";
import { functions } from "./functions.js";
import { publicRoutes } from "./routes/public.js";
import { teamRoutes } from "./routes/team.js";
import { files, notFound, who } from "./web.js";
import { devStub, env, inngest, log } from "./whisk.js";

if (process.env.SENTRY_DSN) {
  const Sentry = await import("@sentry/node");
  Sentry.init({ dsn: process.env.SENTRY_DSN, environment: process.env.WHISK_ENV });
}

const app = new Hono();

// Every request: one JSON log line with the request id.
app.use("*", async (c, next) => {
  const started = Date.now();
  await next();
  const id = who(c);
  log.info({ request_id: id.requestId, method: c.req.method, path: c.req.path, status: c.res.status, audience: id.audience, ms: Date.now() - started }, "request");
});

app.get("/health", async (c) => {
  try {
    await sql`select 1`;
    return c.json({ ok: true });
  } catch (err) {
    log.warn({ err: String(err) }, "health: database unreachable");
    return c.json({ ok: false, error: String(err) }, 503);
  }
});

// The stylesheet, script and fonts. Their addresses carry a hash of the content, so they can be
// kept for a year.
const types: Readonly<Record<string, string>> = { css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8", woff2: "font/woff2" };
app.get("/assets/*", (c) => {
  const f = files[c.req.path.slice("/assets/".length)];
  if (!f) return c.notFound();
  c.header("Cache-Control", "public, max-age=31536000, immutable");
  return c.body(new Uint8Array(f.body), 200, { "content-type": types[c.req.path.split(".").pop() ?? ""] ?? "application/octet-stream" });
});

// Function runs arrive here from the platform with the service identity (queue.endpoint).
const inngestHandler = inngestServe({ client: inngest, functions });
app.on(["GET", "POST", "PUT"], "/.whisk/inngest", (c) => inngestHandler(c));

// On a laptop without Whisk, uploads land here (see devApi in whisk.ts).
if (devStub()) {
  const dir = "/tmp/help-centre-dev-storage";
  await mkdir(dir, { recursive: true });
  const name = (id: string) => `${dir}/${id.replace(/[^A-Za-z0-9_-]/g, "")}`;
  app.post("/.dev/storage/:id", async (c) => {
    const file = (await c.req.parseBody()).file;
    if (!(file instanceof File)) return c.text("no file", 400);
    await writeFile(name(c.req.param("id")), new Uint8Array(await file.arrayBuffer()));
    return c.body(null, 204);
  });
  app.get("/.whisk/img/:id", async (c) => {
    const data = await readFile(name(c.req.param("id"))).catch(() => undefined);
    return data ? c.body(new Uint8Array(data), 200) : c.notFound();
  });
}

demo.routes(app);
// The team's API, with its own keys (src/api.ts). /api/search and /api/articles stay public.
app.route("/api/v1", api);
publicRoutes(app);
teamRoutes(app);

app.notFound((c) =>
  c.req.path.startsWith("/api/")
    ? c.json({ error: { code: "NOT_FOUND", message: "There is no such API endpoint.", fix: "GET /api/v1 lists the endpoints; /llms.txt says what this site offers." } }, 404)
    : notFound(c),
);

app.onError(async (err, c) => {
  log.error({ request_id: who(c).requestId, err: err.message, stack: err.stack }, "unhandled error");
  if (process.env.SENTRY_DSN) (await import("@sentry/node")).captureException(err);
  const ref = who(c).requestId.replace(/[^A-Za-z0-9_-]/g, "") || "none";
  if (c.req.path.startsWith("/api/") || c.req.header("accept")?.includes("application/json"))
    return c.json({ error: { code: "INTERNAL", message: "Something went wrong.", fix: `Try again. If it keeps happening, quote ${ref}.` } }, 500);
  return c.html(
    `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>Something went wrong</title><body style="font-family:system-ui;max-width:36rem;margin:4rem auto;padding:0 1rem"><h1>Something went wrong</h1><p>Try again in a moment. Reference: ${ref}</p><p><a href="/">Back to help</a></p></body>`,
    500,
  );
});

const server = nodeServe({ fetch: app.fetch, port: Number(env("PORT", "8080")), hostname: "0.0.0.0" }, (info) => log.info({ port: info.port }, "listening"));

// SIGTERM: stop accepting, finish in-flight requests, close the pool, exit within the grace period.
const shutdown = () => {
  log.info("shutting down");
  server.close(async () => {
    await sql.end({ timeout: 5 });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), (Number(process.env.WHISK_STOP_GRACE ?? 28) - 2) * 1000).unref();
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
