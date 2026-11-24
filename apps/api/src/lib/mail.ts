// Outgoing email through Brevo's transactional API (https://developers.brevo.com).
// Without BREVO_API_KEY (local development) nothing is sent: the message is written to the log so
// a developer can still follow the link. Never call this inside a database transaction.
import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "@fmcg/config";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type SendMail = (m: Mail) => Promise<void>;

export function brevoMailer(config: AppConfig, log: FastifyBaseLogger): SendMail {
  return async (m) => {
    if (!config.BREVO_API_KEY || !config.MAIL_FROM_EMAIL) {
      // The text holds a secret link: only shown in development logs.
      const dev = process.env.NODE_ENV !== "production";
      log.warn({ to: m.to, subject: m.subject, ...(dev ? { text: m.text } : {}) }, "email not sent: BREVO_API_KEY or MAIL_FROM_EMAIL is not set");
      return;
    }
    const res = await fetch("https://api.brevo.com/v3/smtp/email", {
      method: "POST",
      headers: { "api-key": config.BREVO_API_KEY, "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({
        sender: { email: config.MAIL_FROM_EMAIL, name: config.MAIL_FROM_NAME },
        to: [{ email: m.to }],
        subject: m.subject,
        textContent: m.text,
        htmlContent: m.html,
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) throw new Error(`Brevo send failed: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
  };
}
