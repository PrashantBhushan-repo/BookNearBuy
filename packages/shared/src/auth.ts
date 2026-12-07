import { z } from 'zod';

/** Bump when the terms or privacy notice change; accounts record the version they accepted. */
export const TERMS_VERSION = '2026-12-07';

/** Long enough to resist guessing; no forced symbols (NIST SP 800-63B). */
export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;

export const emailSchema = z
  .string()
  .trim()
  .max(254, 'is too long')
  .pipe(z.email('is not an email address'));

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN, `must be at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX, `must be at most ${PASSWORD_MAX} characters`);

/** Tokens from email links: 32 random bytes in base64url, 43 characters. */
export const linkTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'is not a valid link');

export const signupRequestSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  displayName: z.string().trim().min(1).max(40).optional(),
  /** DPDP Rules 2025, rule 10: the person consenting for a child must be an adult. */
  confirmAdult: z.literal(true, 'Please confirm you are 18 or over'),
  acceptTerms: z.literal(true, 'Please accept the terms and privacy notice'),
});
export type SignupRequest = z.infer<typeof signupRequestSchema>;

export const loginRequestSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'is required').max(PASSWORD_MAX),
});

export const emailRequestSchema = z.object({ email: emailSchema });
export const tokenRequestSchema = z.object({ token: linkTokenSchema });
export const resetPasswordRequestSchema = z.object({
  token: linkTokenSchema,
  password: passwordSchema,
});

export const accountSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  displayName: z.string().nullable(),
  emailVerified: z.boolean(),
  adultCheck: z.enum(['self-declared', 'digilocker']),
  /** May use the book review tool. */
  isAdmin: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type Account = z.infer<typeof accountSchema>;

export const meResponseSchema = z.object({ account: accountSchema });

/** Name of the session cookie. Same-site, HTTP-only: page scripts cannot read it. */
export const SESSION_COOKIE = 'bnb_session';

// ---------------------------------------------------------------------------------------------
// Emails are sent by the worker, never inside a request.

export const NOTIFY_QUEUE = 'notify';
export const SEND_EMAIL_JOB = 'send-email';

export const sendEmailJobSchema = z.object({
  to: emailSchema,
  subject: z.string().min(1).max(200),
  text: z.string().min(1),
});
export type SendEmailJob = z.infer<typeof sendEmailJobSchema>;
