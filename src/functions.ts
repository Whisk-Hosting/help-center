// Background work. Step names match workflows/*.graph.yaml.
import * as demo from "./demo.js";
import { contactEmail } from "./emails.js";
import * as store from "./store.js";
import { inngest, whiskApi } from "./whisk.js";

// Emails the team a new contact message, with Reply-To set to the visitor, so answering is
// pressing Reply. Safe to run twice: a message already emailed is skipped.
export const sendMessage = async (id: number) => {
  const [m, s] = await Promise.all([store.message(id), store.settings()]);
  if (!m || m.emailed_at || !s.contact_email || !demo.mayEmail()) return { sent: false };
  const mail = contactEmail(m, s);
  await whiskApi("/email/send", { to: s.contact_email, reply_to: m.email, subject: mail.subject, html: mail.html, text: mail.text });
  await store.markEmailed(id);
  return { sent: true };
};

export const notifyTeam = inngest.createFunction(
  { id: "notify-team", triggers: [{ event: "message.received" }], retries: 4 },
  async ({ event, step }) => step.run("send-email", () => sendMessage(Number(event.data.message_id))),
);

export const functions = [notifyTeam, ...demo.functions];
