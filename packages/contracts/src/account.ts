import { z } from "zod";
import { StrongPasswordSchema } from "./auth.js";

/**
 * Account bindings contract — the `/v1/account/*` protocol.
 *
 * An account can have one bound login of each kind ("identity"): a verified
 * email and a GitHub account today, more providers later. An email is bound by
 * proving it with a 6-digit code sent to it (no activation links). An address
 * the account typed under the old link flow but never proved is reported as
 * `pendingEmail`: it can be proved with a code, but it can't receive recovery
 * mail and doesn't stop another account from binding it.
 */

export const IdentityProviderSchema = z.enum(["email", "github"]);

export const IdentityWireSchema = z.object({
  provider: IdentityProviderSchema,
  /** The address for email; the GitHub login (handle) for GitHub, when known. */
  display: z.string().nullable(),
  /** When the binding was proved (ISO-8601). */
  verifiedAt: z.string().nullable(),
  createdAt: z.string(),
});

export const AccountIdentitiesWireSchema = z.object({
  identities: z.array(IdentityWireSchema),
  /** An email typed under the old link flow and not proved yet, else null. */
  pendingEmail: z.string().nullable(),
  /**
   * False for an account created through GitHub that never set a password —
   * then GitHub is its only way in, so GitHub can't be unbound and the email
   * (its only recovery route) can't be removed.
   */
  passwordSet: z.boolean(),
});

/** A 6-digit verification code as typed by the user (spaces are stripped client-side). */
export const VerificationCodeSchema = z
  .string()
  .regex(/^\d{6}$/, "Enter the 6-digit code from the email");

export const SendEmailCodeBodySchema = z.object({
  email: z.string().trim().email().max(255),
});

export const SendEmailCodeResponseSchema = z.object({
  ok: z.literal(true),
  /** Seconds until the code expires. */
  expiresIn: z.number().int().positive(),
  /** Seconds before another code can be requested for this account. */
  resendAfter: z.number().int().nonnegative(),
});

export const VerifyEmailCodeBodySchema = z.object({
  email: z.string().trim().email().max(255),
  code: VerificationCodeSchema,
});

export const IdentityProviderParamSchema = z.object({
  provider: IdentityProviderSchema,
});

/** POST /v1/account/identities/github/link-start — where to send the browser. */
export const GithubLinkStartResponseSchema = z.object({
  /** GitHub's authorize page; it comes back to /#/account?githubLink=<code>. */
  url: z.string().url(),
});

/** POST /v1/account/identities/github/link-finish — claim the parked identity. */
export const GithubLinkFinishBodySchema = z.object({
  code: z.string().min(1).max(128),
});

/** POST /v1/account/password/set — first password for an account that has none. */
export const SetPasswordBodySchema = z.object({
  new_password: StrongPasswordSchema,
});

export type IdentityProvider = z.infer<typeof IdentityProviderSchema>;
export type IdentityWire = z.infer<typeof IdentityWireSchema>;
export type AccountIdentitiesWire = z.infer<typeof AccountIdentitiesWireSchema>;
export type SendEmailCodeInput = z.input<typeof SendEmailCodeBodySchema>;
export type SendEmailCodeResponse = z.infer<typeof SendEmailCodeResponseSchema>;
export type VerifyEmailCodeInput = z.input<typeof VerifyEmailCodeBodySchema>;
export type GithubLinkStartResponse = z.infer<typeof GithubLinkStartResponseSchema>;
export type GithubLinkFinishInput = z.input<typeof GithubLinkFinishBodySchema>;
export type SetPasswordInput = z.input<typeof SetPasswordBodySchema>;
