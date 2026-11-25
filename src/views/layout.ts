// The page shell every screen shares: head, header, footer, and the search box.
import { html, raw } from "hono/html";
import type { HtmlEscapedString } from "hono/utils/html";
import { isColor, type Settings, type Viewer } from "../model.js";
import { icon } from "./icons.js";

export type Html = HtmlEscapedString | Promise<HtmlEscapedString>;

export type Page = Readonly<{
  s: Settings;
  v: Viewer;
  title: string;
  body: Html;
  here: string;
  // Asset addresses carry a hash of their content, so browsers keep them for a year.
  assets: Readonly<{ css: string; js: string }>;
  description?: string;
  canonical?: string;
  wide?: boolean;
  // Shown above the header: the demo's "Look around" bar.
  banner?: Html | string;
  search?: boolean;
  noindex?: boolean;
}>;

export const logo = (s: Settings, size = 30) =>
  s.logo_id
    ? html`<img class="logo" src="/.whisk/img/${s.logo_id}?h=${size * 2}" height="${size}" alt="">`
    : html`<span class="brand-mark" aria-hidden="true">${icon("sparkle", 16)}</span>`;

export const searchBox = (opts: Readonly<{ size: "hero" | "compact"; q?: string; autofocus?: boolean }>) => html`
<form class="search ${opts.size === "hero" ? "big" : "compact hide-sm"}" action="/search" method="get" role="search" data-search>
  <label class="sr" for="q-${opts.size}">Search</label>
  ${icon("search", opts.size === "hero" ? 22 : 18, "icon lead")}
  <input id="q-${opts.size}" name="q" type="search" value="${opts.q ?? ""}" placeholder="Search" autocomplete="off" spellcheck="false"
    ${opts.autofocus ? raw("autofocus") : ""} aria-controls="results-${opts.size}" aria-expanded="false" aria-autocomplete="list" role="combobox">
  <kbd class="hint" aria-hidden="true">/</kbd>
  <div class="results" id="results-${opts.size}" role="listbox" hidden></div>
</form>`;

export const layout = (p: Page) => {
  const accent = isColor(p.s.accent) ? p.s.accent : "#0f7b6c";
  const title = p.title === p.s.site_name ? p.title : `${p.title} · ${p.s.site_name}`;
  return html`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
${p.description ? html`<meta name="description" content="${p.description}">` : ""}
${p.canonical ? html`<link rel="canonical" href="${p.canonical}">` : ""}
${p.noindex ? html`<meta name="robots" content="noindex">` : ""}
<meta property="og:title" content="${title}">
${p.description ? html`<meta property="og:description" content="${p.description}">` : ""}
<meta name="theme-color" content="${accent}">
<link rel="preload" href="/assets/fonts/figtree-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${p.assets.css}">
<style>:root { --accent: ${raw(accent)}; }</style>
<link rel="icon" href="data:image/svg+xml,${raw(encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" rx="4" fill="${accent}"/><circle cx="7.2" cy="7.2" r="3.2" fill="none" stroke="white" stroke-width="1.8"/><path d="m9.6 9.6 2.6 2.6" stroke="white" stroke-width="1.8" stroke-linecap="round"/></svg>`))}">
<link rel="alternate" type="text/plain" href="/llms.txt" title="llms.txt">
<script src="${p.assets.js}" defer></script>
</head>
<body>
${p.banner ?? ""}
<header class="top">
  <div class="wrap">
    <a class="brand" href="/">${logo(p.s)}<span>${p.s.site_name}</span></a>
    ${p.search ? searchBox({ size: "compact" }) : ""}
    <nav class="nav" aria-label="Main">
      ${p.search ? html`<a href="/search" class="show-sm" title="Search">${icon("search")}<span class="sr">Search</span></a>` : ""}
      ${p.s.contact_on ? html`<a href="/contact">${icon("mail")}<span class="label">Contact</span></a>` : ""}
      ${p.v.editor ? html`<a href="/team" class="team-link">${icon("edit")}<span class="label">Team</span></a>` : ""}
      ${p.v.team
        ? html`<a href="/.whisk/logout?return=/" title="Sign out">${icon("out")}<span class="sr">Sign out</span></a>`
        : html`<a href="/.whisk/login?return=${encodeURIComponent(p.here)}" class="quiet" title="Sign in">${icon("user")}<span class="label">Sign in</span></a>`}
    </nav>
  </div>
</header>
<main class="${p.wide ? "wide" : ""}">${p.body}</main>
<footer class="foot"><div class="wrap spread"><span>${p.s.site_name}</span><span>Runs on <a href="https://whisk.run">Whisk</a></span></div></footer>
</body>
</html>`;
};

export const notice = (kind: "good" | "bad", text?: string) => (text ? html`<div class="notice ${kind}" role="status">${icon(kind === "good" ? "check" : "callout")}${text}</div>` : "");

// Text with highlighted parts (model.Segments), escaped by the template.
export const marks = (segments: ReadonlyArray<readonly [string, boolean]>) => segments.map(([t, hit]) => (hit ? html`<mark>${t}</mark>` : html`${t}`));
