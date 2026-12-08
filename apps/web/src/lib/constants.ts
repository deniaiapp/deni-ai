// The model catalog, plan access rules and token multipliers live in
// `@deniai/ai/models` (packages/ai).

// Google Analytics
export const GA_ID = "G-B5H8G73JTN";

// Email configuration. Transactional emails are rendered with the react-email
// templates in `@deniai/emails` (packages/emails) and sent from `src/lib/auth.ts`.
export const EMAIL_FROM = "Deni AI <noreply@deniai.app>";

/**
 * Sender of the emails that invite a reply (the subscription ending reminder): replies
 * go to customer support, not to the unread `noreply` address.
 */
export const CUSTOMER_SUPPORT_EMAIL_FROM = "Deni AI <cs@deniai.app>";

/** Support address shown on the contact page; the beta feedback link writes to it. */
export const SUPPORT_EMAIL = "contact@deniai.app";
