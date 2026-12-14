const SECRET_NAME = /\b(?:GEMINI_API_KEY|GOOGLE_API_KEY|GoogleAIStudio|STRIPE_SECRET_KEY|STRIPE_WEBHOOK_SECRET|STRIPE_PRICE_ID|AUTH_SECRET|CRON_SECRET|RESEND_API_KEY)\b/g;

/** Strip server env var names before an error is shown. */
export function toPublicError(message: string): string {
  return String(message || "")
    .replace(SECRET_NAME, "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .trim();
}
