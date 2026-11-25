import assert from "node:assert/strict";
import { test } from "node:test";
import {
  articleChange, articleFilterFrom, articleJson, bodyFrom, categoryChange, daysFrom, feedbackFilterFrom, hashKey, isKeyShape, keyFrom, keyFromBytes, keyLabel,
  matchesFilter, pageFrom, pageOf, pageOfFetched, requestJson, requestStatusFrom, shownPrefix, sinceDay, slugFor, type Result,
} from "../src/apirules.js";
import type { ArticleInput } from "../src/model.js";

const code = <T>(r: Result<T>) => (r.ok ? "ok" : `${r.error.status} ${r.error.code}`);

test("keys look like help_ and 32 base64url characters", () => {
  const key = keyFromBytes(new Uint8Array(24).fill(251));
  assert.equal(key.length, 37);
  assert.ok(isKeyShape(key));
  assert.equal(shownPrefix(key), key.slice(0, 10));
  assert.equal(hashKey(key), hashKey(key));
  assert.notEqual(hashKey(key), hashKey(keyFromBytes(new Uint8Array(24))));
  const shapes: Array<[string, boolean]> = [
    [key, true],
    ["help_" + "a".repeat(31), false],
    ["help_" + "a".repeat(33), false],
    ["sp_" + "a".repeat(32), false],
    ["help_" + "a".repeat(31) + "=", false],
    ["", false],
  ];
  for (const [s, want] of shapes) assert.equal(isKeyShape(s), want, s);
});

test("where a request carries its key", () => {
  const k = "help_abc";
  const b64 = (s: string) => Buffer.from(s).toString("base64");
  const cases: Array<[string, Parameters<typeof keyFrom>[0], string | undefined]> = [
    ["bearer", { authorization: `Bearer ${k}` }, k],
    ["bearer any case", { authorization: `bearer  ${k} ` }, k],
    ["basic user name", { authorization: `Basic ${b64(`${k}:`)}` }, k],
    ["basic with a password", { authorization: `Basic ${b64(`${k}:x`)}` }, k],
    ["x-api-key", { xApiKey: k }, k],
    ["token query", { token: k }, k],
    ["header wins over query", { authorization: `Bearer ${k}`, token: "other" }, k],
    ["empty bearer falls through", { authorization: "Bearer ", xApiKey: k }, k],
    ["nothing", {}, undefined],
    ["other scheme", { authorization: "Token abc" }, undefined],
  ];
  for (const [name, h, want] of cases) assert.equal(keyFrom(h), want, name);
});

test("key names", () => {
  const cases: Array<[unknown, string]> = [
    ["  Support   bot ", "Support bot"],
    ["", ""],
    [undefined, ""],
    [42, ""],
    ["x".repeat(100), "x".repeat(80)],
  ];
  for (const [v, want] of cases) assert.equal(keyLabel(v), want);
});

test("paging", () => {
  const cases: Array<[Record<string, string>, string, number?, number?]> = [
    [{}, "ok", 50, 0],
    [{ limit: "10", offset: "20" }, "ok", 10, 20],
    [{ limit: "" }, "ok", 50, 0],
    [{ limit: "200" }, "ok", 200, 0],
    [{ limit: "201" }, "400 LIMIT_INVALID"],
    [{ limit: "0" }, "400 LIMIT_INVALID"],
    [{ limit: "-1" }, "400 LIMIT_INVALID"],
    [{ limit: "1.5" }, "400 LIMIT_INVALID"],
    [{ limit: "ten" }, "400 LIMIT_INVALID"],
    [{ offset: "-3" }, "400 OFFSET_INVALID"],
  ];
  for (const [q, want, limit, offset] of cases) {
    const r = pageFrom(q);
    assert.equal(code(r), want, JSON.stringify(q));
    if (r.ok) assert.deepEqual(r.value, { limit, offset });
  }
  const xs = [1, 2, 3, 4, 5];
  assert.deepEqual(pageOf(xs, { limit: 2, offset: 0 }), { items: [1, 2], next_offset: 2 });
  assert.deepEqual(pageOf(xs, { limit: 2, offset: 4 }), { items: [5], next_offset: null });
  assert.deepEqual(pageOf(xs, { limit: 5, offset: 0 }), { items: xs, next_offset: null });
  assert.deepEqual(pageOf(xs, { limit: 2, offset: 9 }), { items: [], next_offset: null });
  assert.deepEqual(pageOfFetched([1, 2, 3], { limit: 2, offset: 4 }), { items: [1, 2], next_offset: 6 });
  assert.deepEqual(pageOfFetched([1, 2], { limit: 2, offset: 4 }), { items: [1, 2], next_offset: null });
});

test("bodies must be JSON objects", () => {
  const cases: Array<[unknown, string]> = [
    [{}, "ok"],
    [{ title: "x" }, "ok"],
    [[], "400 BODY_INVALID"],
    ["text", "400 BODY_INVALID"],
    [null, "400 BODY_INVALID"],
  ];
  for (const [v, want] of cases) assert.equal(code(bodyFrom(v)), want, JSON.stringify(v));
});

test("article changes", () => {
  const ids = new Set([1, 2]);
  const current: ArticleInput = { title: "Returns", slug: "returns", summary: "S", body: "B", category_id: 1, visibility: "public", status: "published" };
  const cases: Array<[string, Record<string, unknown>, ArticleInput | undefined, string, Partial<ArticleInput>?, boolean?]> = [
    ["create minimal", { title: "How to pay" }, undefined, "ok", { slug: "how-to-pay", status: "draft", visibility: "public", category_id: null }, false],
    ["create published", { title: "A", status: "published", category_id: 2 }, undefined, "ok", { status: "published", category_id: 2 }],
    ["draft false publishes", { title: "A", draft: false }, undefined, "ok", { status: "published" }],
    ["status beats draft", { title: "A", draft: false, status: "draft" }, undefined, "ok", { status: "draft" }],
    ["slug given", { title: "A", slug: "Pay Now!" }, undefined, "ok", { slug: "pay-now" }, true],
    ["no title", {}, undefined, "422 TITLE_REQUIRED"],
    ["blank title", { title: "   " }, undefined, "422 TITLE_REQUIRED"],
    ["title not text", { title: 5 }, undefined, "400 FIELD_INVALID"],
    ["bad status", { title: "A", status: "live" }, undefined, "400 STATUS_INVALID"],
    ["bad draft", { title: "A", draft: "no" }, undefined, "400 DRAFT_INVALID"],
    ["bad visibility", { title: "A", visibility: "private" }, undefined, "400 VISIBILITY_INVALID"],
    ["category not a number", { title: "A", category_id: "2" }, undefined, "400 CATEGORY_INVALID"],
    ["unknown category", { title: "A", category_id: 9 }, undefined, "422 CATEGORY_NOT_FOUND"],
    ["update keeps the rest", { summary: "New" }, current, "ok", { ...current, summary: "New" }, false],
    ["update title keeps slug", { title: "Refunds" }, current, "ok", { title: "Refunds", slug: "returns" }, false],
    ["clear category", { category_id: null }, current, "ok", { category_id: null }],
    ["unpublish", { status: "draft" }, current, "ok", { status: "draft" }],
    ["team only", { visibility: "team" }, current, "ok", { visibility: "team" }],
    ["clear title", { title: "" }, current, "422 TITLE_REQUIRED"],
  ];
  for (const [name, b, cur, want, value, slugGiven] of cases) {
    const r = articleChange(b, cur, ids);
    assert.equal(code(r), want, name);
    if (r.ok && value) for (const [k, v] of Object.entries(value)) assert.equal(r.value.value[k as keyof ArticleInput], v, `${name}: ${k}`);
    if (r.ok && slugGiven !== undefined) assert.equal(r.value.slugGiven, slugGiven, `${name}: slugGiven`);
  }
});

test("addresses: a chosen one must be free, a made one is made free", () => {
  const taken = new Set(["returns", "returns-2"]);
  const cases: Array<[string, boolean, string]> = [
    ["refunds", true, "ok refunds"],
    ["returns", true, "409 SLUG_TAKEN"],
    ["returns", false, "ok returns-3"],
    ["refunds", false, "ok refunds"],
  ];
  for (const [slug, given, want] of cases) {
    const r = slugFor(slug, given, taken, "article");
    assert.equal(r.ok ? `ok ${r.value}` : `${r.error.status} ${r.error.code}`, want, `${slug} ${given}`);
  }
});

test("category changes", () => {
  const icons = ["book", "truck"];
  const cases: Array<[string, Record<string, unknown>, Parameters<typeof categoryChange>[1], string, string?]> = [
    ["create", { name: "Shipping" }, undefined, "ok", "book"],
    ["create with icon", { name: "Shipping", icon: "truck" }, undefined, "ok", "truck"],
    ["unknown icon", { name: "Shipping", icon: "boat" }, undefined, "422 ICON_INVALID"],
    ["no name", {}, undefined, "422 NAME_REQUIRED"],
    ["name not text", { name: 1 }, undefined, "400 FIELD_INVALID"],
    ["update keeps icon", { description: "All about it" }, { name: "Shipping", slug: "shipping", description: "", icon: "truck" }, "ok", "truck"],
  ];
  for (const [name, b, cur, want, icon] of cases) {
    const r = categoryChange(b, cur, icons);
    assert.equal(code(r), want, name);
    if (r.ok && icon) assert.equal(r.value.value.icon, icon, name);
  }
  const r = categoryChange({ name: "Orders & Billing" }, undefined, icons);
  assert.ok(r.ok && r.value.value.slug === "orders-and-billing" && !r.value.slugGiven);
});

test("article list filters", () => {
  const cases: Array<[Record<string, string>, string]> = [
    [{}, "ok"],
    [{ status: "draft", visibility: "team", category_id: "3", q: "Pay" }, "ok"],
    [{ status: "live" }, "400 STATUS_INVALID"],
    [{ visibility: "all" }, "400 VISIBILITY_INVALID"],
    [{ category_id: "x" }, "400 CATEGORY_INVALID"],
  ];
  for (const [q, want] of cases) assert.equal(code(articleFilterFrom(q)), want, JSON.stringify(q));
  const rows = [
    { status: "draft", visibility: "public", category_id: 1, title: "Paying by card", category: "Billing" },
    { status: "published", visibility: "team", category_id: 2, title: "Refund policy", category: "Returns" },
    { status: "published", visibility: "public", category_id: null, title: "Welcome", category: null },
  ] as const;
  const titles = (q: Record<string, string>) => {
    const f = articleFilterFrom(q);
    return f.ok ? rows.filter(matchesFilter(f.value)).map((r) => r.title) : [];
  };
  assert.deepEqual(titles({}), ["Paying by card", "Refund policy", "Welcome"]);
  assert.deepEqual(titles({ status: "draft" }), ["Paying by card"]);
  assert.deepEqual(titles({ visibility: "team" }), ["Refund policy"]);
  assert.deepEqual(titles({ category_id: "2" }), ["Refund policy"]);
  assert.deepEqual(titles({ q: "billing" }), ["Paying by card"]);
});

test("contact request status", () => {
  const cases: Array<[unknown, "query" | "body", string, string?]> = [
    [undefined, "query", "ok", undefined],
    ["", "query", "ok", undefined],
    ["open", "query", "ok", "open"],
    ["done", "body", "ok", "done"],
    ["closed", "query", "400 STATUS_INVALID"],
    ["solved", "body", "400 STATUS_INVALID"],
    [undefined, "body", "422 STATUS_REQUIRED"],
  ];
  for (const [v, where, want, value] of cases) {
    const r = requestStatusFrom(v, where);
    assert.equal(code(r), want, `${String(v)} ${where}`);
    if (r.ok) assert.equal(r.value, value);
  }
});

test("feedback filters and insight days", () => {
  const cases: Array<[Record<string, string>, string, unknown?]> = [
    [{}, "ok", { article_id: undefined, helpful: undefined, comments: false }],
    [{ article_id: "4", helpful: "false", comments: "true" }, "ok", { article_id: 4, helpful: false, comments: true }],
    [{ helpful: "yes" }, "ok", { article_id: undefined, helpful: true, comments: false }],
    [{ helpful: "maybe" }, "400 HELPFUL_INVALID"],
    [{ article_id: "0" }, "400 ARTICLE_INVALID"],
  ];
  for (const [q, want, value] of cases) {
    const r = feedbackFilterFrom(q);
    assert.equal(code(r), want, JSON.stringify(q));
    if (r.ok) assert.deepEqual(r.value, value);
  }
  const days: Array<[string | undefined, string]> = [
    [undefined, "ok"],
    ["7", "ok"],
    ["365", "ok"],
    ["0", "400 DAYS_INVALID"],
    ["366", "400 DAYS_INVALID"],
    ["week", "400 DAYS_INVALID"],
  ];
  for (const [v, want] of days) assert.equal(code(daysFrom(v)), want, String(v));
  assert.equal(sinceDay("2026-03-01", 1), "2026-03-01");
  assert.equal(sinceDay("2026-03-01", 30), "2026-01-31");
});

test("JSON shapes", () => {
  const d = new Date("2026-01-02T03:04:05Z");
  const a = articleJson(
    { id: 3, slug: "pay", title: "Pay", summary: "", status: "draft", visibility: "public", category_id: 1, position: 0, author_name: "Ana", views: 9, helpful_yes: 5, helpful_no: 2, updated_at: d, published_at: null },
    "https://help.example.com",
    "Billing",
  );
  assert.equal(a.draft, true);
  assert.equal(a.vote_sum, 3);
  assert.equal(a.vote_count, 7);
  assert.equal(a.html_url, "https://help.example.com/a/pay");
  assert.ok(!("body" in a));
  const m = requestJson({ id: 1, name: "Jo", email: "jo@example.com", subject: "Hi", body: "Help", article_id: null, article_title: null, article_slug: null, status: "open", emailed_at: null, created_at: d });
  assert.deepEqual(m.requester, { name: "Jo", email: "jo@example.com" });
  assert.equal(m.description, "Help");
  assert.equal(m.article, null);
});
