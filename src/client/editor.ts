// The article editor: what you see is the article, and what is saved is Markdown. It is loaded
// only on the editor page (app.ts fetches it) and mounts on the form's [data-rich] box. The
// Markdown is read with the same renderer as the article page (src/markdown.ts) and written back
// by src/richtext.ts on every change into the form's body field, which the Markdown button shows.
import { Editor, Node as TipNode } from "@tiptap/core";
import { Image } from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import { Placeholder } from "@tiptap/extensions";
import { DOMParser as SchemaParser } from "@tiptap/pm/model";
import StarterKit from "@tiptap/starter-kit";
import { render } from "../markdown.js";
import { calloutKinds, toMarkdown, type CalloutKind, type Node } from "../richtext.js";

export type Hooks = Readonly<{ changed: () => void; upload: (file: File) => Promise<string>; toast: (text: string) => void }>;

const labels: Readonly<Record<CalloutKind, string>> = { tip: "Tip", note: "Note", important: "Important", warning: "Warning", caution: "Caution" };

// "> [!TIP]" blocks. The label is drawn by the editor and is not part of the text.
const Callout = TipNode.create({
  name: "callout",
  group: "block",
  content: "block+",
  defining: true,
  addAttributes: () => ({
    kind: { default: "tip", parseHTML: (el: HTMLElement) => calloutKinds.find((k) => el.classList.contains(k)) ?? "note", renderHTML: () => ({}) },
  }),
  parseHTML: () => [{ tag: "aside.callout", contentElement: ".callout-body" }],
  renderHTML: ({ node }) => {
    const kind = node.attrs.kind as CalloutKind;
    return ["aside", { class: `callout ${kind}` }, ["p", { class: "callout-title", contenteditable: "false" }, labels[kind] ?? "Tip"], ["div", { class: "callout-body" }, 0]];
  },
});

const extensions = [
  StarterKit.configure({
    heading: { levels: [2, 3, 4] },
    underline: false,
    link: { openOnClick: false, autolink: false, defaultProtocol: "https", HTMLAttributes: { rel: null, target: null } },
  }),
  Image.configure({ inline: false }),
  TableKit.configure({ table: { resizable: false } }),
  Callout,
  Placeholder.configure({ placeholder: "Write the article" }),
];

// The article page's HTML, reshaped for the editor: no heading anchors, callouts with their body
// in one box, and images at their stored address.
const htmlOf = (markdown: string) => {
  const doc = new DOMParser().parseFromString(`<body>${render(markdown).html}</body>`, "text/html");
  doc.querySelectorAll("a.anchor").forEach((a) => a.remove());
  doc.querySelectorAll("aside.callout").forEach((aside) => {
    aside.querySelector(".callout-title")?.remove();
    const body = doc.createElement("div");
    body.className = "callout-body";
    body.append(...Array.from(aside.childNodes));
    aside.append(body);
  });
  doc.querySelectorAll("img").forEach((img) => ["srcset", "sizes", "loading"].forEach((a) => img.removeAttribute(a)));
  return doc.body;
};

const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode) => root.querySelector<T>(sel);
const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode) => Array.from(root.querySelectorAll<T>(sel));

export const mount = (form: HTMLFormElement, hooks: Hooks) => {
  const ta = $<HTMLTextAreaElement>("[data-body]", form)!;
  const host = $("[data-rich]", form)!;
  const toolbar = $("[data-toolbar]", form)!;
  const linkField = $("[data-link-field]", form)!;
  const linkInput = $<HTMLInputElement>("[data-link-input]", form)!;
  const tableTools = $("[data-table-tools]", form)!;
  const source = $<HTMLButtonElement>("[data-cmd=source]", form)!;

  const docOf = (markdown: string) => SchemaParser.fromSchema(editor.schema).parse(htmlOf(markdown)).toJSON();
  const editor: Editor = new Editor({
    element: host,
    extensions,
    editorProps: { attributes: { class: "prose rich", "aria-label": "Article", spellcheck: "true" } },
    onUpdate: () => {
      ta.value = toMarkdown(editor.getJSON() as Node);
      hooks.changed();
    },
    onTransaction: () => paint(),
    onFocus: () => paint(),
    onBlur: () => paint(),
  });

  // ----- Toolbar -----

  const inSource = () => form.classList.contains("source");
  const paint = () => {
    // Buttons show what the cursor is in, only while someone is writing.
    const on = (cmd: string, active: boolean) => $(`[data-cmd=${cmd}]`, toolbar)?.classList.toggle("on", active && editor.isFocused);
    on("heading", editor.isActive("heading"));
    on("bold", editor.isActive("bold"));
    on("italic", editor.isActive("italic"));
    on("link", editor.isActive("link"));
    on("bullets", editor.isActive("bulletList"));
    on("steps", editor.isActive("orderedList"));
    on("callout", editor.isActive("callout"));
    on("table", editor.isActive("table"));
    tableTools.hidden = inSource() || !editor.isActive("table");
  };

  const openLink = () => {
    if (inSource()) return;
    editor.chain().focus().extendMarkRange("link").run();
    linkInput.value = (editor.getAttributes("link").href as string | undefined) ?? "";
    linkField.hidden = false;
    linkInput.focus();
    linkInput.select();
  };
  // Applying a link leaves the cursor after it, so typing carries on in plain text.
  const closeLink = (apply: boolean) => {
    linkField.hidden = true;
    editor.view.focus();
    const href = linkInput.value.trim();
    const chain = editor.chain().focus().extendMarkRange("link");
    if (apply) (href ? chain.setLink({ href }) : chain.unsetLink()).run();
    editor.chain().focus().setTextSelection(editor.state.selection.to).unsetMark("link").run();
  };
  linkInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") (e.preventDefault(), closeLink(true));
    if (e.key === "Escape") (e.preventDefault(), closeLink(false));
  });
  linkInput.addEventListener("blur", () => !linkField.hidden && closeLink(true));

  // A callout cycles through its kinds, then goes back to plain text.
  const callout = () => {
    if (!editor.isActive("callout")) return editor.chain().focus().wrapIn("callout", { kind: "tip" }).run();
    const next = calloutKinds[calloutKinds.indexOf(editor.getAttributes("callout").kind as CalloutKind) + 1];
    return next ? editor.chain().focus().updateAttributes("callout", { kind: next }).run() : editor.chain().focus().lift("callout").run();
  };

  // A heading goes from a section heading to a smaller one, then back to text.
  const heading = () =>
    editor.isActive("heading", { level: 2 })
      ? editor.chain().focus().setHeading({ level: 3 }).run()
      : editor.isActive("heading")
        ? editor.chain().focus().setParagraph().run()
        : editor.chain().focus().setHeading({ level: 2 }).run();

  const imageInput = $<HTMLInputElement>("[data-image-input]", form);
  imageInput?.addEventListener("change", async () => {
    const file = imageInput.files?.[0];
    imageInput.value = "";
    if (!file) return;
    const alt = file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " ");
    const button = $<HTMLButtonElement>("[data-cmd=image]", toolbar);
    button?.classList.add("busy");
    try {
      const id = await hooks.upload(file);
      editor.chain().focus().setImage({ src: `/.whisk/img/${id}?w=1200`, alt }).run();
    } catch (err) {
      hooks.toast((err as Error).message);
    } finally {
      button?.classList.remove("busy");
    }
  });

  const toggleSource = () => {
    const showing = form.classList.toggle("source");
    source.setAttribute("aria-pressed", String(showing));
    if (!showing) editor.commands.setContent(docOf(ta.value), { emitUpdate: false });
    host.hidden = showing;
    ta.hidden = !showing;
    linkField.hidden = true;
    $$<HTMLButtonElement>("[data-cmd]", toolbar).forEach((b) => (b.disabled = showing && b !== source));
    paint();
    if (showing) {
      ta.dispatchEvent(new Event("grow"));
      ta.focus();
    } else editor.commands.focus();
  };

  const commands: Readonly<Record<string, () => unknown>> = {
    heading,
    bold: () => editor.chain().focus().toggleBold().run(),
    italic: () => editor.chain().focus().toggleItalic().run(),
    link: openLink,
    bullets: () => editor.chain().focus().toggleBulletList().run(),
    steps: () => editor.chain().focus().toggleOrderedList().run(),
    callout,
    table: () => (editor.isActive("table") ? undefined : editor.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()),
    row: () => editor.chain().focus().addRowAfter().run(),
    column: () => editor.chain().focus().addColumnAfter().run(),
    droptable: () => editor.chain().focus().deleteTable().run(),
    image: () => imageInput?.click(),
    source: toggleSource,
  };
  toolbar.addEventListener("mousedown", (e) => {
    // Keeps the selection in the article while a button is pressed.
    if ((e.target as HTMLElement).closest("button")) e.preventDefault();
  });
  toolbar.addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>("button[data-cmd]");
    if (b && !b.disabled) commands[b.dataset.cmd ?? ""]?.();
  });
  host.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") (e.preventDefault(), openLink());
  });

  editor.commands.setContent(docOf(ta.value), { emitUpdate: false });
  host.hidden = false;
  ta.hidden = true;
  form.classList.add("rich-on");
  paint();
  return editor;
};

(window as unknown as { helpEditor: { mount: typeof mount } }).helpEditor = { mount };
