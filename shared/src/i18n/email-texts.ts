import texts from './email-texts.json';

/**
 * Texts of emails sent by the server. The source is `email-texts.json` (ja = standard, vi = the
 * original wording) so that `npm run i18n:list` puts them in the customer review list.
 */
export const EMAIL_TEXTS = texts;

export type EmailLocale = keyof typeof EMAIL_TEXTS;

export interface EmailContent {
  subject: string;
  text: string;
}

/** Replaces `{name}` placeholders; unknown names are left as they are. */
function fill(template: string, params: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    name in params ? String(params[name]) : whole,
  );
}

/** Email carrying a two-step verification code. Japanese unless told otherwise. */
export function mfaCodeEmail(
  code: string,
  minutes: number,
  locale: EmailLocale = 'ja',
): EmailContent {
  const t = EMAIL_TEXTS[locale].mfaCode;
  return { subject: t.subject, text: fill(t.body, { code, minutes }) };
}

/** Email carrying a password reset link. Japanese unless told otherwise. */
export function passwordResetEmail(
  url: string,
  minutes: number,
  locale: EmailLocale = 'ja',
): EmailContent {
  const t = EMAIL_TEXTS[locale].passwordReset;
  return { subject: t.subject, text: fill(t.body, { url, minutes }) };
}
