/**
 * Private side-by-side compare of one scan through Gemini and Claude.
 * Enabled only when ADMIN_COMPARE_TOKEN is set. The token is never logged.
 *
 * estimatedCostUsd uses published paid-tier prices (USD per 1,000,000 tokens).
 * Gemini free-tier credits can make the real invoice $0; this is the list price.
 *
 * Gemini Developer API pricing, checked 2026-12-14:
 * https://ai.google.dev/gemini-api/docs/pricing
 * https://aistudio.google.com/docs/pricing
 * - gemini-3.8-flash, gemini-3.6-flash: $0.75 in / $3.75 out through 2026-12-31,
 *   then $1.50 in / $7.50 out from 2027-01-01 (introductory pricing). Output includes thinking tokens.
 * - gemini-3.5-flash-lite: $0.30 in / $2.50 out (text, image, video, audio).
 * - gemini-3.1-flash-lite: $0.25 in / $1.50 out (text, image, video). Audio input is $0.50; scans send text and images.
 *
 * Claude Haiku 5.5:
 * https://platform.claude.com/docs/en/about-claude/pricing
 * https://platform.claude.com/docs/en/models/haiku-5-5/overview
 * - prompts up to 100,000 tokens: $0.10 in / $0.50 out
 * - prompts over 100,000 tokens: $0.50 in / $2.50 out
 */
import crypto from "crypto";

export const COMPARE_LIMIT_PER_HOUR = 30;
/** Google Search grounding list price after the 5,000/month free allowance ($14 per 1,000 grounded prompts). */
export const SEARCH_GROUNDING_PRICE_USD = 0.014;
const HOUR_MS = 3_600_000;
const PRICE_CHANGE_MS = Date.UTC(2027, 0, 1);
const CLAUDE_LONG_PROMPT_TOKENS = 100_000;

export interface TokenPrice {
  input: number;
  output: number;
}

export interface ProviderCompareResult {
  ok: boolean;
  model: string;
  latencyMs: number;
  inputTokens: number | null;
  outputTokens: number | null;
  estimatedCostUsd: number | null;
  result: unknown;
  error: string | null;
}

export function adminCompareToken(): string | undefined {
  const v = process.env.ADMIN_COMPARE_TOKEN?.trim();
  return v || undefined;
}

/** SHA-256 both sides so the compare does not leak the token length or the secret. */
export function bearerMatches(authorization: string | undefined, expected: string): boolean {
  const match = /^Bearer\s+(\S+)\s*$/i.exec(authorization || "");
  const provided = match ? match[1] : "";
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

const compareHits: number[] = [];

export function resetCompareRateLimitForTests() {
  compareHits.length = 0;
}

/** In-memory cap. A serverless instance does not share this counter, and nothing is written to the database. */
export function takeCompareSlot(now = Date.now()): boolean {
  const cutoff = now - HOUR_MS;
  while (compareHits.length && compareHits[0] <= cutoff) compareHits.shift();
  if (compareHits.length >= COMPARE_LIMIT_PER_HOUR) return false;
  compareHits.push(now);
  return true;
}

function finite(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

/** Gemini usageMetadata. Output price includes thinking tokens, so thoughts are added to the candidate count. */
export function usageFromGeminiResponse(response: any): {
  inputTokens: number | null;
  outputTokens: number | null;
  thoughtsTokens: number | null;
} {
  const u = response?.usageMetadata || response?.usage_metadata;
  if (!u || typeof u !== "object") return { inputTokens: null, outputTokens: null, thoughtsTokens: null };
  const input = finite(u.promptTokenCount ?? u.prompt_token_count);
  const candidates = finite(u.candidatesTokenCount ?? u.candidates_token_count);
  const thoughts = finite(u.thoughtsTokenCount ?? u.thoughts_token_count);
  const output = candidates == null && thoughts == null ? null : (candidates || 0) + (thoughts || 0);
  return { inputTokens: input, outputTokens: output, thoughtsTokens: thoughts };
}

/** Count of web search queries Gemini actually ran for a grounded call (0 when search grounding did not fire). */
export function groundedQueryCount(response: any): number {
  const gm = response?.candidates?.[0]?.groundingMetadata;
  if (!gm || typeof gm !== "object") return 0;
  const qs = Array.isArray(gm.webSearchQueries) ? gm.webSearchQueries.filter((q: unknown) => typeof q === "string" && q.trim()) : [];
  if (qs.length > 0) return qs.length;
  const chunks = Array.isArray(gm.groundingChunks) ? gm.groundingChunks : [];
  return chunks.length > 0 ? 1 : 0;
}

export function pricePerMillion(provider: "gemini" | "anthropic", model: string, inputTokens: number, now = new Date()): TokenPrice | null {
  if (provider === "anthropic") {
    const long = inputTokens > CLAUDE_LONG_PROMPT_TOKENS;
    if (model === "claude-haiku-5-5" || model.startsWith("claude-haiku-5")) {
      return long ? { input: 0.5, output: 2.5 } : { input: 0.1, output: 0.5 };
    }
    return null;
  }
  const intro = now.getTime() < PRICE_CHANGE_MS;
  if (model === "gemini-3.8-flash" || model === "gemini-3.6-flash") {
    return intro ? { input: 0.75, output: 3.75 } : { input: 1.5, output: 7.5 };
  }
  if (model === "gemini-3.5-flash-lite") return { input: 0.3, output: 2.5 };
  if (model === "gemini-3.1-flash-lite") return { input: 0.25, output: 1.5 };
  return null;
}

export function estimatedCostUsd(
  provider: "gemini" | "anthropic",
  model: string,
  inputTokens: number | null,
  outputTokens: number | null,
  now = new Date(),
): number | null {
  if (inputTokens == null || outputTokens == null) return null;
  const price = pricePerMillion(provider, model, inputTokens, now);
  if (!price) return null;
  const cost = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  return Number(cost.toFixed(8));
}

export function compareFailure(model: string, latencyMs: number, error: string): ProviderCompareResult {
  return {
    ok: false,
    model,
    latencyMs,
    inputTokens: null,
    outputTokens: null,
    estimatedCostUsd: null,
    result: null,
    error,
  };
}
