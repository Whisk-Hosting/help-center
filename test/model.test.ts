import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkArticle, checkMessage, checkSettings, dailySeries, helpfulPercent, highlight, isEmail, mayRead, move, normalizeQuery, related,
  searchTerms, segmentsOf, slugify, tsQuery, uniqueSlug, viewerOf, type Settings,
} from "../src/model.js";
import type { Identity } from "../src/whisk.js";

const person = (over: Partial<Identity>): Identity => ({ audience: "team", groups: [], roles: [], requestId: "", ...over });

test("who may edit and read", () => {
  const cases: Array<[string, Identity, boolean, boolean]> = [
    ["owner edits", person({ roles: ["owner"] }), true, true],
    ["developer edits", person({ roles: ["developer"] }), true, true],
    ["help-editors group edits", person({ roles: ["member"], groups: ["help-editors"] }), true, true],
    ["member reads private, can't edit", person({ roles: ["member"] }), true, false],
    ["visitor", person({ audience: "anonymous" }), false, false],
    ["customer never team", person({ audience: "customer", roles: ["owner"] }), false, false],
  ];
  for (const [name, id, team, editor] of cases) assert.deepEqual([viewerOf(id).team, viewerOf(id).editor], [team, editor], name);

  const reads: Array<[string, "draft" | "published", "public" | "team", boolean, boolean, boolean]> = [
    // status, visibility, visitor, member, editor
    ["live public", "published", "public", true, true, true],
    ["live team", "published", "team", false, true, true],
    ["draft public", "draft", "public", false, false, true],
    ["draft team", "draft", "team", false, false, true],
  ];
  const visitor = viewerOf(person({ audience: "anonymous" }));
  const member = viewerOf(person({ roles: ["member"] }));
  const editor = viewerOf(person({ roles: ["admin"] }));
  for (const [name, status, visibility, v, m, e] of reads)
    assert.deepEqual([mayRead({ status, visibility }, visitor), mayRead({ status, visibility }, member), mayRead({ status, visibility }, editor)], [v, m, e], name);
});

test("slugify", () => {
  const cases: Array<[string, string]> = [
    ["Return an item", "return-an-item"],
    ["  Returns & warranty  ", "returns-and-warranty"],
    ["Café crème!", "cafe-creme"],
    ["Naïve délivery", "naive-delivery"],
    ["???", "article"],
    ["a".repeat(120), "a".repeat(80)],
  ];
  for (const [input, want] of cases) assert.equal(slugify(input), want, input);
});

test("uniqueSlug", () => {
  assert.equal(uniqueSlug("faq", new Set()), "faq");
  assert.equal(uniqueSlug("faq", new Set(["faq"])), "faq-2");
  assert.equal(uniqueSlug("faq", new Set(["faq", "faq-2", "faq-3"])), "faq-4");
});

test("emails", () => {
  const cases: Array<[string, boolean]> = [["a@b.co", true], ["first.last+tag@mail.example.com", true], ["nope", false], ["a@b", false], ["a b@c.com", false], ["<x>@y.com", false]];
  for (const [e, ok] of cases) assert.equal(isEmail(e), ok, e);
});

test("checkMessage", () => {
  const ok = checkMessage({ name: " Ana ", email: "ANA@Example.com", body: "Hello", article: "Return an item" });
  assert.equal(ok.ok, true);
  assert.equal(ok.value.email, "ana@example.com");
  assert.equal(ok.value.article, "return-an-item");
  const bad = checkMessage({ name: "", email: "x", body: "" });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.ok ? {} : bad.errors).sort(), ["body", "email", "name"]);
  assert.equal(checkMessage({ name: "A", email: "a@b.co", body: "x".repeat(9000) }).value.body.length, 5000);
});

test("checkArticle", () => {
  const cats = new Set([1, 2]);
  const a = checkArticle({ title: "Track your delivery", body: "x", category_id: "2", status: "published", visibility: "team" }, cats);
  assert.equal(a.ok, true);
  assert.deepEqual([a.value.slug, a.value.category_id, a.value.status, a.value.visibility], ["track-your-delivery", 2, "published", "team"]);
  const b = checkArticle({ title: "X", slug: "My Slug", category_id: "99", status: "weird", visibility: "weird" }, cats);
  assert.deepEqual([b.value.slug, b.value.category_id, b.value.status, b.value.visibility], ["my-slug", null, "draft", "public"]);
  assert.equal(checkArticle({ title: "  " }, cats).ok, false);
});

test("checkSettings keeps what's invalid as it was", () => {
  const current: Settings = { site_name: "Help", greeting: "Hi", accent: "#0f7b6c", logo_id: "up1", contact_email: "", contact_on: true };
  const s = checkSettings({ site_name: "", accent: "red", contact_email: "Help@Acme.co" }, current);
  assert.equal(s.ok, true);
  assert.deepEqual([s.value.site_name, s.value.accent, s.value.contact_email, s.value.logo_id, s.value.contact_on], ["Help", "#0f7b6c", "help@acme.co", "up1", false]);
  assert.equal(checkSettings({ contact_email: "nope" }, current).ok, false);
  assert.equal(checkSettings({ logo_id: "" }, current).value.logo_id, null);
});

test("search terms and queries", () => {
  assert.deepEqual(searchTerms("  Deliv-ery, TIMES!! "), ["deliv", "ery", "times"]);
  assert.deepEqual(searchTerms("'); drop table articles; --"), ["drop", "table", "articles"]);
  assert.deepEqual(searchTerms("a b c d e f g h i j"), ["a", "b", "c", "d", "e", "f", "g", "h"]);
  assert.equal(tsQuery(["faucet", "inst"]), "faucet:* & inst:*");
  assert.equal(tsQuery(["faucet", "inst"], "any"), "faucet:* | inst:*");
  assert.equal(tsQuery([]), "");
  assert.equal(normalizeQuery("  Faucet   INSTALL "), "faucet install");
});

test("highlights", () => {
  assert.deepEqual(segmentsOf("plain"), [["plain", false]]);
  assert.deepEqual(segmentsOf("a \u0001hit\u0002 b \u0001two\u0002"), [["a ", false], ["hit", true], [" b ", false], ["two", true]]);
  assert.deepEqual(highlight("Track your delivery", ["deliv"]), [["Track your ", false], ["delivery", true]]);
  assert.deepEqual(highlight("Install a faucet", ["faucet", "inst"]), [["Install", true], [" a ", false], ["faucet", true]]);
});

test("move", () => {
  assert.deepEqual(move([1, 2, 3], 2, "up"), [2, 1, 3]);
  assert.deepEqual(move([1, 2, 3], 2, "down"), [1, 3, 2]);
  assert.deepEqual(move([1, 2, 3], 1, "up"), [1, 2, 3]);
  assert.deepEqual(move([1, 2, 3], 3, "down"), [1, 2, 3]);
  assert.deepEqual(move([1, 2, 3], 9, "up"), [1, 2, 3]);
});

test("related prefers the same category, then the most read", () => {
  const a = (id: number, category_id: number, position: number, views: number) => ({ id, category_id, position, views });
  const all = [a(1, 1, 0, 5), a(2, 1, 2, 1), a(3, 1, 1, 9), a(4, 2, 0, 50), a(5, 2, 1, 80)];
  assert.deepEqual(related(all[0], all).map((x) => x.id), [3, 2, 5]);
  assert.deepEqual(related(all[3], all, 2).map((x) => x.id), [5, 3]);
});

test("dailySeries fills quiet days", () => {
  const s = dailySeries([{ day: "2026-10-08", n: 4 }, { day: "2026-10-06", n: 1 }], 4, "2026-10-09");
  assert.deepEqual(s, [{ day: "2026-10-06", n: 1 }, { day: "2026-10-07", n: 0 }, { day: "2026-10-08", n: 4 }, { day: "2026-10-09", n: 0 }]);
});

test("helpfulPercent", () => {
  assert.equal(helpfulPercent(0, 0), null);
  assert.equal(helpfulPercent(3, 1), 75);
  assert.equal(helpfulPercent(2, 1), 67);
});
