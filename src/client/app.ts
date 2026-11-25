// The help center's browser script. Everything works without it except live search, voting and
// the visual editor (without it, articles are written as Markdown); with it, forms post in the
// background (solving the platform's bot challenge where a route asks for one), search answers as
// you type, and the editor page loads the visual editor (editor.ts).

const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T & Element>(sel) as (T & HTMLElement) | null;
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => Array.from(root.querySelectorAll<T & Element>(sel)) as (T & HTMLElement)[];
const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> & { class?: string } = {}, ...kids: (Node | string)[]) => {
  const { class: cls, ...rest } = props;
  const e = Object.assign(document.createElement(tag), rest);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
};
const debounce = <A extends unknown[]>(ms: number, fn: (...a: A) => void) => {
  let t: ReturnType<typeof setTimeout> | undefined;
  return (...a: A) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...a), ms);
  };
};

// ----- Posting, with the platform's bot challenge -----

type Challenge = { algorithm: string; challenge: string; salt: string; signature: string; maxnumber: number };

const hex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

// Finds n with sha256(salt + n) = challenge, a thousand guesses at a time.
const solve = async (ch: Challenge): Promise<string | undefined> => {
  const enc = new TextEncoder();
  for (let start = 0; start <= ch.maxnumber; start += 1000) {
    const ns = Array.from({ length: Math.min(1000, ch.maxnumber - start + 1) }, (_, i) => start + i);
    const hashes = await Promise.all(ns.map((n) => crypto.subtle.digest("SHA-256", enc.encode(ch.salt + n))));
    const i = hashes.findIndex((h) => hex(h) === ch.challenge);
    if (i >= 0) return btoa(JSON.stringify({ algorithm: ch.algorithm, challenge: ch.challenge, number: ns[i], salt: ch.salt, signature: ch.signature }));
  }
  return undefined;
};

const challengeOf = async (res: Response): Promise<Challenge | undefined> => {
  if (res.ok || !(res.headers.get("content-type") ?? "").includes("json")) return undefined;
  const body = await res.clone().json().catch(() => ({}));
  return body?.error?.code === "CHALLENGE_REQUIRED" ? body.error.details?.challenge : undefined;
};

export const post = async (url: string, body: FormData | string, headers: Record<string, string> = {}): Promise<Response> => {
  const send = (extra: Record<string, string> = {}) => fetch(url, { method: "POST", body, credentials: "same-origin", headers: { ...headers, ...extra } });
  const first = await send();
  const ch = await challengeOf(first);
  if (!ch) return first;
  const solution = await solve(ch);
  return solution ? send({ "X-Altcha": solution }) : first;
};

// Shows a page the server answered instead of redirecting (a form with errors) in place.
const showPage = async (res: Response) => {
  const doc = new DOMParser().parseFromString(await res.text(), "text/html");
  const main = $("main", doc);
  if (main) $("main")?.replaceWith(document.adoptNode(main));
  document.title = doc.title;
  wire();
  window.scrollTo({ top: 0 });
};

const toast = (text: string) => {
  const t = el("div", { class: "toast", role: "status" }, text);
  document.body.append(t);
  setTimeout(() => t.remove(), 4000);
};

const errorText = async (res: Response) => {
  const body = await res.json().catch(() => ({}));
  return body?.error?.message ?? "Something went wrong. Try again.";
};

const submitForm = async (form: HTMLFormElement, submitter: HTMLElement | null) => {
  const confirmText = submitter?.dataset.confirm;
  if (confirmText && !confirm(confirmText)) return;
  const action = submitter?.hasAttribute("formaction") ? (submitter as HTMLButtonElement).formAction : form.action;
  // Read the fields (and which button was pressed) before the buttons are disabled.
  const body = new FormData(form, submitter as HTMLButtonElement | null);
  const buttons = $$<HTMLButtonElement>("button", form);
  buttons.forEach((b) => (b.disabled = true));
  form.classList.add("busy");
  try {
    const res = await post(action, body);
    form.dataset.dirty = "";
    if (res.redirected) return location.assign(res.url);
    if ((res.headers.get("content-type") ?? "").includes("text/html")) return showPage(res);
    if (!res.ok) toast(await errorText(res));
  } catch {
    toast("Couldn't reach the server. Check your connection and try again.");
  } finally {
    buttons.forEach((b) => (b.disabled = false));
    form.classList.remove("busy");
  }
};

const wirePosts = () =>
  $$<HTMLFormElement>("form[data-post]").forEach((form) => {
    if (form.dataset.wired) return;
    form.dataset.wired = "1";
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submitForm(form, (e as SubmitEvent).submitter);
    });
  });

// Buttons outside their form (form="…") still submit through it.
document.addEventListener("click", (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>("button[form]");
  if (!b) return;
  const form = document.getElementById(b.getAttribute("form") ?? "") as HTMLFormElement | null;
  if (form?.dataset.post === undefined) return;
  e.preventDefault();
  submitForm(form, b);
});

// ----- Live search -----

type Seg = [string, boolean];
type Hit = { slug: string; title: Seg[]; snippet: Seg[]; category: string | null };

const marked = (segs: Seg[]) => segs.map(([t, hit]) => (hit ? el("mark", {}, t) : document.createTextNode(t)));

const wireSearch = () =>
  $$<HTMLFormElement>("form[data-search]").forEach((form) => {
    if (form.dataset.wired) return;
    form.dataset.wired = "1";
    const input = $<HTMLInputElement>("input[name=q]", form)!;
    const panel = $(".results", form)!;
    let active = -1;
    let last = "";

    const options = () => $$<HTMLAnchorElement>("a.result", panel);
    const setActive = (i: number) => {
      const opts = options();
      active = opts.length ? (i + opts.length) % opts.length : -1;
      opts.forEach((o, k) => o.setAttribute("aria-selected", String(k === active)));
      opts[active]?.scrollIntoView({ block: "nearest" });
    };
    const close = () => {
      panel.hidden = true;
      input.setAttribute("aria-expanded", "false");
      active = -1;
    };
    const show = (q: string, hits: Hit[]) => {
      const items = hits.map((h) =>
        el(
          "a",
          { class: "result", href: `/a/${h.slug}`, role: "option" } as Partial<HTMLAnchorElement>,
          ...(h.category ? [el("span", { class: "eyebrow" }, h.category)] : []),
          el("b", {}, ...marked(h.title)),
          el("span", { class: "snippet" }, ...marked(h.snippet)),
        ),
      );
      const foot = hits.length
        ? el("a", { class: "all", href: `/search?q=${encodeURIComponent(q)}` }, `See all results for “${q}”`)
        : el("div", { class: "none" }, el("b", {}, "Nothing found"), el("a", { href: `/contact?q=${encodeURIComponent(q)}` }, "Ask us"));
      panel.replaceChildren(...items, foot);
      panel.hidden = false;
      input.setAttribute("aria-expanded", "true");
      active = -1;
    };
    const ask = async (q: string, log: boolean) => {
      const res = await fetch(`/api/search?q=${encodeURIComponent(q)}${log ? "&log=1" : ""}`, { credentials: "same-origin" }).catch(() => undefined);
      if (!res?.ok) return;
      const body = (await res.json()) as { results: Hit[] };
      if (input.value.trim() === q) show(q, body.results);
    };
    const live = debounce(120, (q: string) => (q ? ask(q, false) : close()));
    // Once the person stops typing, the search counts for the insights.
    const settle = debounce(1500, (q: string) => q && q !== last && ((last = q), ask(q, true)));

    input.addEventListener("input", () => {
      const q = input.value.trim();
      live(q);
      settle(q);
    });
    input.addEventListener("focus", () => input.value.trim() && live(input.value.trim()));
    input.addEventListener("keydown", (e) => {
      if (panel.hidden) return;
      if (e.key === "ArrowDown") (e.preventDefault(), setActive(active + 1));
      else if (e.key === "ArrowUp") (e.preventDefault(), setActive(active - 1));
      else if (e.key === "Escape") close();
      else if (e.key === "Enter" && active >= 0) (e.preventDefault(), options()[active]?.click());
    });
    document.addEventListener("click", (e) => !form.contains(e.target as Node) && close());
  });

// "/" or Ctrl/Cmd+K jumps to search.
document.addEventListener("keydown", (e) => {
  const typing = (e.target as Element).closest("input, textarea, select, [contenteditable]");
  if ((e.key === "/" && !typing) || (e.key === "k" && (e.metaKey || e.ctrlKey) && !$("[data-editor]"))) {
    const input = $<HTMLInputElement>("form[data-search] input[name=q]");
    if (!input) return;
    e.preventDefault();
    input.focus();
    input.select();
  }
});

// ----- Articles -----

const wireArticle = () => {
  const article = $("[data-article]");
  if (!article || article.dataset.wired) return;
  article.dataset.wired = "1";
  // Counts the read once the page is showing, so cached pages are counted too.
  fetch(`/seen/${article.dataset.article}`, { credentials: "same-origin", keepalive: true }).catch(() => {});

  // On this page: the heading you're reading is marked.
  const links = $$<HTMLAnchorElement>(".toc a");
  if (links.length) {
    const byId = new Map(links.map((a) => [a.hash.slice(1), a]));
    const seen = new Set<string>();
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((en) => (en.isIntersecting ? seen.add(en.target.id) : seen.delete(en.target.id)));
        const first = $$(".prose h2[id], .prose h3[id]").find((h) => seen.has(h.id));
        if (!first) return;
        links.forEach((a) => a.classList.toggle("on", a === byId.get(first.id)));
      },
      { rootMargin: "-80px 0px -60% 0px" },
    );
    $$(".prose h2[id], .prose h3[id]").forEach((h) => io.observe(h));
  }

  // Was this helpful?
  const vote = $("[data-vote]");
  if (!vote) return;
  const ask = $(".vote-ask", vote)!;
  const more = $<HTMLFormElement>(".vote-more", vote)!;
  const done = $(".vote-done", vote)!;
  const send = async (helpful: "yes" | "no", comment = "") => {
    const body = new FormData();
    body.set("article", vote.dataset.vote ?? "");
    body.set("helpful", helpful);
    body.set("comment", comment);
    ask.hidden = more.hidden = true;
    done.hidden = false;
    const res = await post("/feedback", body).catch(() => undefined);
    if (!res?.ok) toast("Your vote didn't go through. Try again later.");
  };
  $$<HTMLButtonElement>("[data-helpful]", vote).forEach((b) =>
    b.addEventListener("click", () => {
      if (b.dataset.helpful === "yes") return send("yes");
      ask.hidden = true;
      more.hidden = false;
      $<HTMLTextAreaElement>("textarea", more)?.focus();
    }),
  );
  more.addEventListener("submit", (e) => {
    e.preventDefault();
    send("no", $<HTMLTextAreaElement>("textarea", more)?.value ?? "");
  });
  $("[data-skip]", more)?.addEventListener("click", () => send("no"));
};

// ----- Uploads -----

// Asks the app for a signed upload, then sends the file straight to Whisk storage.
const upload = async (file: File): Promise<string> => {
  const res = await post("/team/uploads", JSON.stringify({ filename: file.name, content_type: file.type }), { "content-type": "application/json" });
  if (!res.ok) throw new Error(await errorText(res));
  const up = (await res.json()) as { id: string; url: string; fields: Record<string, string> };
  const body = new FormData();
  Object.entries(up.fields).forEach(([k, v]) => body.append(k, v));
  body.append("file", file);
  const put = await fetch(up.url, { method: "POST", body });
  if (!put.ok) throw new Error("The image didn't upload. Try a smaller one.");
  return up.id;
};

// ----- The editor -----

const slugOf = (t: string) =>
  t
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);

type EditorModule = { mount: (form: HTMLFormElement, hooks: { changed: () => void; upload: (file: File) => Promise<string>; toast: (text: string) => void }) => unknown };

// editor.js is loaded once, the first time an editor page shows.
let editorModule: Promise<EditorModule> | undefined;
const loadEditor = (src: string) =>
  (editorModule ??= new Promise<EditorModule>((resolve, reject) => {
    const script = el("script", { src, onerror: () => reject(new Error("The editor didn't load. Reload the page.")) });
    script.addEventListener("load", () => resolve((window as unknown as { helpEditor: EditorModule }).helpEditor));
    document.head.append(script);
  }));

const wireEditor = () => {
  const form = $<HTMLFormElement>("form[data-editor]");
  if (!form || form.dataset.editorWired) return;
  form.dataset.editorWired = "1";
  const ta = $<HTMLTextAreaElement>("[data-body]", form)!;
  const title = $<HTMLInputElement>("input[name=title]", form)!;
  const slug = $<HTMLInputElement>("[data-slug]", form)!;
  const state = $("[data-save-state]", form);
  let slugTouched = slug.value !== "";

  const changed = () => {
    form.dataset.dirty = "1";
    if (state) state.textContent = "Unsaved";
  };
  // The Markdown box grows with its text instead of scrolling inside the page.
  const grow = () => {
    ta.style.height = "auto";
    ta.style.height = `${Math.max(420, ta.scrollHeight + 4)}px`;
  };
  grow();

  ta.addEventListener("input", () => (changed(), grow()));
  ta.addEventListener("grow", grow);
  $<HTMLInputElement>("input[name=summary]", form)!.addEventListener("input", changed);
  title.addEventListener("input", () => {
    if (!slugTouched) slug.value = slugOf(title.value);
    changed();
  });
  slug.addEventListener("input", () => ((slugTouched = true), changed()));
  $$("select", form).forEach((s) => s.addEventListener("change", changed));

  // Ctrl/Cmd+S saves without publishing or unpublishing.
  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && document.contains(form)) {
      e.preventDefault();
      const keep = $<HTMLButtonElement>(`button[name=status][value=${$(".pill.published", form) ? "published" : "draft"}]`, form);
      form.requestSubmit(keep ?? undefined);
    }
  });
  window.addEventListener("beforeunload", (e) => {
    if (form.dataset.dirty === "1" && document.contains(form)) e.preventDefault();
  });

  if (form.dataset.editorJs)
    loadEditor(form.dataset.editorJs)
      .then((m) => m.mount(form, { changed, upload, toast }))
      .catch((err: Error) => toast(err.message));
};

// ----- Settings -----

const wireSettings = () => {
  const accent = $<HTMLInputElement>("[data-accent]");
  if (accent && !accent.dataset.wired) {
    accent.dataset.wired = "1";
    const paint = (c: string) => {
      document.documentElement.style.setProperty("--accent", c);
      $$("[data-swatch]").forEach((s) => s.classList.toggle("on", s.dataset.swatch === c));
    };
    $$("[data-swatch]").forEach((s) => s.addEventListener("click", () => ((accent.value = s.dataset.swatch ?? accent.value), paint(accent.value))));
    accent.addEventListener("input", () => paint(accent.value));
  }
  const logo = $("[data-logo]");
  if (logo && !logo.dataset.wired) {
    logo.dataset.wired = "1";
    const input = $<HTMLInputElement>("[data-logo-input]", logo);
    const id = $<HTMLInputElement>("[data-logo-id]", logo)!;
    const show = (src?: string) => $(".logo-preview", logo)!.replaceChildren(src ? el("img", { src, height: 48, alt: "" }) : "");
    $("[data-logo-pick]", logo)?.addEventListener("click", () => input?.click());
    $("[data-logo-clear]", logo)?.addEventListener("click", () => ((id.value = ""), show()));
    input?.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        id.value = await upload(file);
        show(URL.createObjectURL(file));
      } catch (err) {
        toast((err as Error).message);
      }
    });
  }
};

// The new API key on Settings: Copy puts it on the clipboard, and a click selects it all.
const wireCopy = () =>
  $$<HTMLButtonElement>("[data-copy]").forEach((b) => {
    if (b.dataset.wired) return;
    b.dataset.wired = "1";
    b.addEventListener("click", async () => {
      const input = document.getElementById(b.dataset.copy ?? "") as HTMLInputElement | null;
      if (!input) return;
      input.select();
      try {
        await navigator.clipboard.writeText(input.value);
        toast("Copied");
      } catch {
        toast("Select the key and copy it yourself.");
      }
    });
    $<HTMLInputElement>("[data-select]")?.addEventListener("focus", (e) => (e.target as HTMLInputElement).select());
  });

const wire = () => {
  wirePosts();
  wireCopy();
  wireSearch();
  wireArticle();
  wireEditor();
  wireSettings();
};

wire();
