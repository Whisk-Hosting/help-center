import assert from "node:assert/strict";
import { test } from "node:test";
import { contactEmail } from "../src/emails.js";
import { render } from "../src/markdown.js";

test("raw HTML is shown as text", () => {
  const { html } = render('<script>alert(1)</script>\n\nHi <img src=x onerror="alert(1)">');
  assert.ok(!html.includes("<script"), html);
  assert.ok(!html.includes("<img src=x"), html);
  assert.ok(html.includes("&lt;script&gt;"), html);
});

test("links only go to safe places", () => {
  const cases: Array<[string, string]> = [
    ["[x](javascript:alert(1))", 'href="#"'],
    ["[x](data:text/html,hi)", 'href="#"'],
    ["[x](/a/return-an-item)", 'href="/a/return-an-item"'],
    ["[x](https://example.com)", 'href="https://example.com" rel="noopener" target="_blank"'],
    ["[x](mailto:a@b.co)", 'href="mailto:a@b.co"'],
  ];
  for (const [md, want] of cases) assert.ok(render(md).html.includes(want), `${md} → ${render(md).html}`);
});

test("headings get unique ids and a table of contents", () => {
  const r = render("# Top\n\n## Before you start\n\n### Tools\n\n## Before you start\n\n#### Deep");
  assert.deepEqual(r.toc, [
    { id: "top", text: "Top", level: 2 },
    { id: "before-you-start", text: "Before you start", level: 2 },
    { id: "tools", text: "Tools", level: 3 },
    { id: "before-you-start-2", text: "Before you start", level: 2 },
  ]);
});

test("callouts", () => {
  const { html } = render("> [!TIP]\n> Order **again**.\n\n> A plain quote");
  assert.ok(html.includes('<aside class="callout tip"><p class="callout-title">Tip</p><p>Order <strong>again</strong>.</p>'), html);
  assert.ok(html.includes("<blockquote>"), html);
});

test("Whisk images get sizes; tables scroll", () => {
  const { html } = render("![Faucet](/.whisk/img/up123?w=1200)\n\n| a | b |\n|---|---|\n| 1 | 2 |");
  assert.ok(html.includes('srcset="/.whisk/img/up123?w=600 600w'), html);
  assert.ok(html.includes('<div class="table"><table>'), html);
});

test("plain text for search reads naturally", () => {
  const { text } = render("## Track it\n\n- **Dispatched**: with the courier.\n\n| Region | Days |\n|---|---|\n| Boston | 1 |");
  assert.equal(text, "Track it · Dispatched: with the courier. · Region Days · Boston 1");
});

test("the contact email escapes what visitors type", () => {
  const m = contactEmail({ name: "<b>Eve</b>", email: "eve@example.com", subject: "Hi <script>", body: "a & b", article_title: null }, { site_name: "Help", accent: "#0f7b6c" });
  assert.ok(!m.html.includes("<b>Eve"), m.html);
  assert.ok(m.html.includes("&lt;b&gt;Eve&lt;/b&gt;"));
  assert.ok(m.html.includes("a &amp; b"));
  assert.ok(m.text.includes("a & b"));
});
