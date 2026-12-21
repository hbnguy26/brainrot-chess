// Player feedback: every message is saved in Postgres first, then (optionally) emailed to the owner.
// The email is a convenience; the database row is the record, so a mail outage loses nothing.
import { type Db, feedback } from '@brainrot/db';
import { count, gt } from 'drizzle-orm';
import { DomainError } from './errors';

export interface FeedbackConfig {
  /** Where feedback emails go. Unset = save only, no email. Lives in the environment, never in the repo. */
  emailTo?: string;
  /** Resend API key (https://resend.com). Unset = save only, no email. */
  resendApiKey?: string;
  /** Sender. Resend's shared test sender works without a domain, but only delivers to the account's own address. */
  emailFrom: string;
  /** Most messages accepted from everyone together per hour: caps spam and the free email quota. */
  maxPerHour: number;
}

export const DEFAULT_FEEDBACK: FeedbackConfig = {
  emailFrom: 'Brainrot Chess <onboarding@resend.dev>',
  maxPerHour: 30,
};

/** Sends one plain-text email. Swappable in tests. */
export type SendMail = (mail: { to: string; from: string; subject: string; text: string }) => Promise<void>;

export function resendMailer(apiKey: string, fetchImpl: typeof fetch = fetch): SendMail {
  return async (mail) => {
    const res = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(mail),
    });
    if (!res.ok) throw new Error(`Resend answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
  };
}

export interface FeedbackService {
  submit(message: string): Promise<{ id: string; emailed: boolean }>;
}

export function createFeedbackService(deps: {
  db: Db;
  config: FeedbackConfig;
  sendMail?: SendMail;
  now?: () => Date;
}): FeedbackService {
  const { db, config } = deps;
  const now = deps.now ?? (() => new Date());
  const sendMail =
    deps.sendMail ?? (config.resendApiKey ? resendMailer(config.resendApiKey) : undefined);

  return {
    async submit(message) {
      const hourAgo = new Date(now().getTime() - 3_600_000);
      const [{ n }] = await db.select({ n: count() }).from(feedback).where(gt(feedback.createdAt, hourAgo));
      if (n >= config.maxPerHour) {
        throw new DomainError('rate_limited', 'Lots of feedback right now. Please try again in a little while.');
      }

      const [row] = await db.insert(feedback).values({ message, createdAt: now() }).returning({ id: feedback.id });

      let emailed = false;
      if (sendMail && config.emailTo) {
        try {
          // Plain text only: the message is player input and must never be rendered as HTML.
          await sendMail({
            to: config.emailTo,
            from: config.emailFrom,
            subject: `Brainrot Chess feedback: ${message.slice(0, 60).replace(/\s+/g, ' ')}`,
            text: `${message}\n\n— received ${now().toISOString()}, id ${row.id}`,
          });
          emailed = true;
        } catch (e) {
          console.error('feedback email failed (message is saved)', row.id, e);
        }
      }
      return { id: row.id, emailed };
    },
  };
}
