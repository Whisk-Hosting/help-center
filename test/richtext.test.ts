import assert from "node:assert/strict";
import { test } from "node:test";
import { render } from "../src/markdown.js";
import { toMarkdown, type Mark, type Node } from "../src/richtext.js";

const t = (text: string, ...marks: Mark[]): Node => ({ type: "text", text, marks });
const p = (...content: Node[]): Node => ({ type: "paragraph", content });
const doc = (...content: Node[]): Node => ({ type: "doc", content });
const bold: Mark = { type: "bold" };
const italic: Mark = { type: "italic" };
const code: Mark = { type: "code" };
const link = (href: string): Mark => ({ type: "link", attrs: { href } });
const cell = (type: "tableHeader" | "tableCell", ...content: Node[]): Node => ({ type, content: [p(...content)] });

test("each kind of block becomes the Markdown the article renderer reads", () => {
  const cases: Array<[string, Node, string]> = [
    ["paragraph", doc(p(t("Hello"))), "Hello\n"],
    ["empty document", doc(p()), ""],
    ["heading", doc({ type: "heading", attrs: { level: 3 }, content: [t("Steps")] }), "### Steps\n"],
    ["a level 1 heading is written as level 2", doc({ type: "heading", attrs: { level: 1 }, content: [t("Top")] }), "## Top\n"],
    ["bullets", doc({ type: "bulletList", content: [{ type: "listItem", content: [p(t("One"))] }, { type: "listItem", content: [p(t("Two"))] }] }), "- One\n- Two\n"],
    ["numbered from 3", doc({ type: "orderedList", attrs: { start: 3 }, content: [{ type: "listItem", content: [p(t("A"))] }, { type: "listItem", content: [p(t("B"))] }] }), "3. A\n4. B\n"],
    [
      "nested list",
      doc({ type: "bulletList", content: [{ type: "listItem", content: [p(t("Outer")), { type: "orderedList", content: [{ type: "listItem", content: [p(t("Inner"))] }] }] }] }),
      "- Outer\n\n  1. Inner\n",
    ],
    ["quote", doc({ type: "blockquote", content: [p(t("Said")), p(t("Twice"))] }), "> Said\n>\n> Twice\n"],
    ["callout", doc({ type: "callout", attrs: { kind: "warning" }, content: [p(t("Hot water"))] }), "> [!WARNING]\n> Hot water\n"],
    ["unknown callout kind is a tip", doc({ type: "callout", attrs: { kind: "x" }, content: [p(t("Hi"))] }), "> [!TIP]\n> Hi\n"],
    ["code block", doc({ type: "codeBlock", attrs: { language: "sh" }, content: [t("npm i")] }), "```sh\nnpm i\n```\n"],
    ["rule", doc(p(t("A")), { type: "horizontalRule" }, p(t("B"))), "A\n\n---\n\nB\n"],
    ["image", doc({ type: "image", attrs: { src: "/.whisk/img/abc?w=1200", alt: "Tap [new]" } }), "![Tap new](/.whisk/img/abc?w=1200)\n"],
    [
      "table",
      doc({
        type: "table",
        content: [
          { type: "tableRow", content: [cell("tableHeader", t("Region")), cell("tableHeader", t("Days"))] },
          { type: "tableRow", content: [cell("tableCell", t("West | Coast")), cell("tableCell", t("3", bold))] },
        ],
      }),
      "| Region | Days |\n|---|---|\n| West \\| Coast | **3** |\n",
    ],
  ];
  cases.forEach(([name, input, want]) => assert.equal(toMarkdown(input), want, name));
});

test("formatting is opened and closed so it stays valid", () => {
  const cases: Array<[string, Node[], string]> = [
    ["bold", [t("Hi "), t("there", bold)], "Hi **there**"],
    ["spaces stay outside the markers", [t("a"), t(" b ", bold), t("c")], "a **b** c"],
    ["bold around italic", [t("bold ", bold), t("both", bold, italic), t(" bold", bold)], "**bold _both_ bold**"],
    ["italic then bold", [t("one", italic), t("two", bold)], "_one_**two**"],
    ["link with bold inside", [t("See ", link("/a/x")), t("this", link("/a/x"), bold)], "[See **this**](/a/x)"],
    ["two links side by side", [t("a", link("/a")), t("b", link("/b"))], "[a](/a)[b](/b)"],
    ["code is not escaped", [t("a*b", code)], "`a*b`"],
    ["code with a backtick", [t("a`b", code)], "`` a`b ``"],
    ["formatting characters are escaped", [t("2*3 = 6 [sic] _x_ ~y~")], "2\\*3 = 6 \\[sic\\] \\_x\\_ \\~y\\~"],
    ["hard break", [t("Line one"), { type: "hardBreak" }, t("line two")], "Line one\\\nline two"],
    ["an address shown as itself stays bare", [t("Email "), t("a@b.com", link("mailto:a@b.com"), bold)], "Email **a@b.com**"],
    ["a link's address keeps its brackets out", [t("x", link("https://e.com/a b(c)"))], "[x](https://e.com/a%20b%28c%29)"],
  ];
  cases.forEach(([name, input, want]) => assert.equal(toMarkdown(doc(p(...input))).trimEnd(), want, name));
});

test("text that looks like Markdown stays a paragraph", () => {
  const cases: Array<[string, string]> = [
    ["# not a heading", "\\# not a heading"],
    ["> not a quote", "\\> not a quote"],
    ["- not a list", "\\- not a list"],
    ["1. not a list", "1\\. not a list"],
    ["---", "\\---"],
    ["#hashtag", "#hashtag"],
  ];
  cases.forEach(([text, want]) => {
    assert.equal(toMarkdown(doc(p(t(text)))).trimEnd(), want, text);
    assert.ok(render(want).html.startsWith("<p>"), `${text} renders as a paragraph: ${render(want).html}`);
  });
});

test("what the editor writes renders to the same article", () => {
  const d = doc(
    { type: "heading", attrs: { level: 2 }, content: [t("Before you start")] },
    p(t("Turn off the "), t("water", bold), t(" first. See "), t("the guide", link("/a/water-pressure-guide")), t(".")),
    { type: "orderedList", content: [{ type: "listItem", content: [p(t("Fit the hoses"))] }, { type: "listItem", content: [p(t("Seat the faucet"))] }] },
    { type: "callout", attrs: { kind: "tip" }, content: [p(t("Use a "), t("wrench", italic), t("."))] },
  );
  const { html } = render(toMarkdown(d));
  assert.match(html, /<h2 id="before-you-start">/);
  assert.match(html, /Turn off the <strong>water<\/strong> first\. See <a href="\/a\/water-pressure-guide">the guide<\/a>\./);
  assert.match(html, /<ol>\s*<li>Fit the hoses<\/li>\s*<li>Seat the faucet<\/li>\s*<\/ol>/);
  assert.match(html, /<aside class="callout tip"><p class="callout-title">Tip<\/p><p>Use a <em>wrench<\/em>\.<\/p>/);
});
