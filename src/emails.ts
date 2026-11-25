// The one email the help center sends: a visitor's message, to the team. Pure.
import { html } from "hono/html";
import type { Settings } from "./model.js";
import type { Message } from "./store.js";

export const contactEmail = (m: Pick<Message, "name" | "email" | "subject" | "body" | "article_title">, s: Pick<Settings, "site_name" | "accent">) => {
  const subject = `${m.subject || "New message"} · ${m.name}`;
  const about = m.article_title ? `From the article “${m.article_title}”` : "";
  const text = [`${m.name} <${m.email}>`, about, "", m.body, "", "Reply to this email to answer them."].filter((l, i) => l !== "" || i > 1).join("\n");
  // hono's html escapes every value it is given, so nothing a visitor typed can become markup.
  const body = html`<!doctype html><html><body style="margin:0;background:#f6f5f2;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#1d1c1a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:560px;background:#fff;border-radius:14px;border:1px solid #e6e2da" cellpadding="0" cellspacing="0">
<tr><td style="height:5px;background:${s.accent};border-radius:14px 14px 0 0"></td></tr>
<tr><td style="padding:28px 32px">
<p style="margin:0 0 4px;font-size:13px;color:#6f6a61">${s.site_name}</p>
<h1 style="margin:0 0 18px;font-size:20px">${m.subject || "New message"}</h1>
<p style="margin:0 0 4px"><b>${m.name}</b> · <a href="mailto:${m.email}" style="color:${s.accent}">${m.email}</a></p>
${about ? html`<p style="margin:0 0 18px;font-size:13px;color:#6f6a61">${about}</p>` : ""}
<div style="white-space:pre-wrap;line-height:1.6;background:#f6f5f2;border-radius:10px;padding:14px 16px;margin-top:16px">${m.body}</div>
<p style="margin:24px 0 0;font-size:13px;color:#6f6a61">Reply to this email to answer them.</p>
</td></tr></table></td></tr></table></body></html>`;
  return { subject, html: String(body), text };
};
