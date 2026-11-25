// The help center's rules as pure functions over plain, read-only data: who may do what, how
// text becomes slugs and search queries, what a valid article, message or setting is, and how
// the numbers on the insights page are shaped. Nothing here touches the database or the network,
// so every rule is table-tested in test/model.test.ts.
import type { Identity } from "./whisk.js";

// ----- Data -----

export type Settings = Readonly<{
  site_name: string;
  greeting: string;
  accent: string;
  logo_id: string | null;
  contact_email: string;
  contact_on: boolean;
}>;

export type Category = Readonly<{
  id: number;
  slug: string;
  name: string;
  description: string;
  icon: string;
  position: number;
}>;

export type Status = "draft" | "published";
export type Visibility = "public" | "team";

export type Article = Readonly<{
  id: number;
  category_id: number | null;
  slug: string;
  title: string;
  summary: string;
  body: string;
  status: Status;
  visibility: Visibility;
  position: number;
  author_name: string;
  views: number;
  helpful_yes: number;
  helpful_no: number;
  updated_at: Date;
  published_at: Date | null;
}>;

// A list entry: an article without its body.
export type ArticleCard = Omit<Article, "body">;

// Who is looking, as far as the help center cares.
export type Viewer = Readonly<{ team: boolean; editor: boolean; name: string; userId?: string }>;

// ----- Who may do what -----

// The business's whole team may read private articles. Editors are the team's owners, admins and
// developers, plus anyone in a "help-editors" group: change this one function to change who edits.
export const viewerOf = (id: Identity): Viewer => {
  const team = id.audience === "team";
  const editor = team && (["owner", "admin", "developer"].some((r) => id.roles.includes(r)) || id.groups.includes("help-editors"));
  return { team, editor, name: id.name?.trim() || id.email || "Someone", userId: id.userId };
};

// Whether a viewer may read an article: published and public for everyone, private ones for the
// team, drafts only for editors.
export const mayRead = (a: Pick<Article, "status" | "visibility">, v: Viewer) =>
  (a.status === "published" || v.editor) && (a.visibility === "public" || v.team);

// ----- Text -----

export const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "") || "article";

// The first free slug: the base itself, then base-2, base-3…
export const uniqueSlug = (base: string, taken: ReadonlySet<string>): string => {
  const free = (n: number): string => {
    const s = n === 1 ? base : `${base}-${n}`;
    return taken.has(s) ? free(n + 1) : s;
  };
  return free(1);
};

export const isEmail = (s: string) => /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(s);
export const isColor = (s: string) => /^#[0-9a-f]{6}$/i.test(s);

export const readingMinutes = (text: string) => Math.max(1, Math.round(text.split(/\s+/).filter(Boolean).length / 220));

export const helpfulPercent = (yes: number, no: number): number | null => (yes + no === 0 ? null : Math.round((yes / (yes + no)) * 100));

// ----- Forms -----

export type Errors = Readonly<Record<string, string>>;
export type Checked<T> = Readonly<{ ok: true; value: T } | { ok: false; errors: Errors; value: T }>;

const field = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const checked = <T>(value: T, errors: Errors): Checked<T> =>
  Object.keys(errors).length === 0 ? { ok: true, value } : { ok: false, errors, value };
// Keeps the entries whose condition holds: a small way to build an errors object without mutation.
const when = (pairs: ReadonlyArray<readonly [boolean, string, string]>): Errors =>
  Object.fromEntries(pairs.filter(([bad]) => bad).map(([, k, msg]) => [k, msg]));

export type ArticleInput = Readonly<{
  title: string;
  slug: string;
  summary: string;
  body: string;
  category_id: number | null;
  visibility: Visibility;
  status: Status;
}>;

export const checkArticle = (form: Readonly<Record<string, unknown>>, categoryIds: ReadonlySet<number>): Checked<ArticleInput> => {
  const title = field(form.title, 160);
  const cat = Number(form.category_id);
  const value: ArticleInput = {
    title,
    slug: slugify(field(form.slug, 100) || title),
    summary: field(form.summary, 300),
    body: field(form.body, 200_000),
    category_id: categoryIds.has(cat) ? cat : null,
    visibility: form.visibility === "team" ? "team" : "public",
    status: form.status === "published" ? "published" : "draft",
  };
  return checked(value, when([[!title, "title", "Required"]]));
};

export type CategoryInput = Readonly<{ name: string; slug: string; description: string; icon: string }>;

export const checkCategory = (form: Readonly<Record<string, unknown>>, icons: readonly string[]): Checked<CategoryInput> => {
  const name = field(form.name, 80);
  const icon = field(form.icon, 30);
  const value = { name, slug: slugify(field(form.slug, 80) || name), description: field(form.description, 240), icon: icons.includes(icon) ? icon : icons[0] };
  return checked(value, when([[!name, "name", "Required"]]));
};

export type MessageInput = Readonly<{ name: string; email: string; subject: string; body: string; article: string }>;

export const checkMessage = (form: Readonly<Record<string, unknown>>): Checked<MessageInput> => {
  const value = {
    name: field(form.name, 120),
    email: field(form.email, 200).toLowerCase(),
    subject: field(form.subject, 160),
    body: field(form.body, 5000),
    article: slugify(field(form.article, 100)),
  };
  return checked(
    value,
    when([
      [!value.name, "name", "Required"],
      [!isEmail(value.email), "email", "Enter an email address"],
      [value.body.length < 2, "body", "Required"],
    ]),
  );
};

export const checkSettings = (form: Readonly<Record<string, unknown>>, current: Settings): Checked<Settings> => {
  const accent = field(form.accent, 7).toLowerCase();
  const contact = field(form.contact_email, 200).toLowerCase();
  const value: Settings = {
    site_name: field(form.site_name, 60) || current.site_name,
    greeting: field(form.greeting, 80) || current.greeting,
    accent: isColor(accent) ? accent : current.accent,
    logo_id: form.logo_id === undefined ? current.logo_id : field(form.logo_id, 80) || null,
    contact_email: contact,
    contact_on: form.contact_on === "on" || form.contact_on === true,
  };
  return checked(value, when([[contact !== "" && !isEmail(contact), "contact_email", "Enter an email address"]]));
};

// ----- Search -----

// The words of a query, lower case, letters and digits only, at most eight.
export const searchTerms = (q: string): readonly string[] =>
  (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length <= 40).slice(0, 8);

// A Postgres tsquery that matches every word as a prefix, so "deliv" finds "delivery" while the
// person is still typing. "any" joins them with OR, the fallback when no article has them all.
export const tsQuery = (terms: readonly string[], join: "all" | "any" = "all") =>
  terms.map((t) => `${t}:*`).join(join === "all" ? " & " : " | ");

// Text with highlighted parts, as [text, highlighted] pairs, so pages and the browser can show
// the highlights without ever treating text as HTML.
export type Segments = ReadonlyArray<readonly [string, boolean]>;

// Postgres marks highlights in a snippet with \u0001 … \u0002 (see store.search).
export const markers = { start: "\u0001", stop: "\u0002" } as const;

export const segmentsOf = (marked: string): Segments =>
  marked
    .split(markers.start)
    .flatMap((part, i) => {
      if (i === 0) return [[part, false] as const];
      const [hit, ...rest] = part.split(markers.stop);
      return [[hit, true] as const, [rest.join(""), false] as const];
    })
    .filter(([t]) => t !== "");

// Highlights the words of a title that start with one of the search terms.
export const highlight = (text: string, terms: readonly string[]): Segments =>
  text
    .split(/([\p{L}\p{N}]+)/u)
    .map((part) => [part, /[\p{L}\p{N}]/u.test(part) && terms.some((t) => part.toLowerCase().startsWith(t))] as const)
    .filter(([t]) => t !== "")
    .reduce<Array<readonly [string, boolean]>>((out, [t, hit]) => {
      const last = out[out.length - 1];
      return last && last[1] === hit ? [...out.slice(0, -1), [last[0] + t, hit] as const] : [...out, [t, hit] as const];
    }, []);

// ----- Ordering -----

// Moves one id up or down a list, returning a new list.
export const move = <T>(ids: readonly T[], id: T, dir: "up" | "down"): readonly T[] => {
  const i = ids.indexOf(id);
  const j = dir === "up" ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= ids.length) return ids;
  return ids.map((x, k) => (k === i ? ids[j] : k === j ? ids[i] : x));
};

// The articles to suggest under one: others in the same category first, in their order, then
// the most read elsewhere.
export const related = <A extends Pick<ArticleCard, "id" | "category_id" | "position" | "views">>(a: A, all: readonly A[], n = 3): readonly A[] => {
  const others = all.filter((x) => x.id !== a.id);
  const same = others.filter((x) => x.category_id === a.category_id).sort((x, y) => x.position - y.position);
  const rest = others.filter((x) => x.category_id !== a.category_id).sort((x, y) => y.views - x.views);
  return [...same, ...rest].slice(0, n);
};

// ----- Insights -----

// Days as YYYY-MM-DD in a time zone.
export const dayIn = (d: Date, timeZone: string) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

// A daily series with every day present, oldest first, from rows that skip quiet days.
export const dailySeries = (rows: ReadonlyArray<{ day: string; n: number }>, days: number, today: string): ReadonlyArray<{ day: string; n: number }> => {
  const byDay = new Map(rows.map((r) => [r.day, r.n]));
  const end = Date.parse(`${today}T00:00:00Z`);
  return Array.from({ length: days }, (_, i) => {
    const day = new Date(end - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return { day, n: byDay.get(day) ?? 0 };
  });
};

// Search queries grouped the way people would read them: same words, any case or spacing.
export const normalizeQuery = (q: string) => searchTerms(q).join(" ");

// ----- Display -----

export const dateFormat = (timeZone: string) => {
  const f = new Intl.DateTimeFormat("en-US", { timeZone, day: "numeric", month: "short", year: "numeric" });
  return (d: Date | string | null) => (d ? f.format(new Date(d)) : "");
};

export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;
