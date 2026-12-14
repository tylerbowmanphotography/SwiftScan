/**
 * Gemini is the primary model for every AI request. Claude runs only after Gemini
 * fails (error, timeout, rate limit / quota / 429 / 5xx, empty or unparseable text).
 * If ANTHROPIC_API_KEY is unset, callers see the same Gemini error as before.
 *
 * Default model: Claude Haiku 5.5 (`claude-haiku-5-5`), the cheapest current Haiku
 * with vision (text and images in, text out). Confirmed from Anthropic's model list:
 * https://platform.claude.com/docs/en/models/overview
 * https://platform.claude.com/docs/en/models/haiku-5-5/overview
 */

import { estimatedCostUsd } from "./compare";
import { estimateTokens } from "./cost";
import { recordAiCallStat } from "./stats";

export const DEFAULT_ANTHROPIC_MODEL = "claude-haiku-5-5";
export const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
export const ANTHROPIC_VERSION = "2023-06-01";
/** Leave this much of a normal AI budget for one Claude call after Gemini stops. */
export const CLAUDE_RESERVE_MS = 15_000;

const MIN_GEMINI_BEFORE_RESERVE_MS = 8_000;

export class GeminiNotConfiguredError extends Error {
  constructor() {
    super("GEMINI_API_KEY environment variable is not configured");
    this.name = "GeminiNotConfiguredError";
  }
}

export function anthropicApiKey(): string | undefined {
  const v = process.env.ANTHROPIC_API_KEY?.trim();
  return v || undefined;
}

export function anthropicModel(): string {
  return process.env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL;
}

export function redactSecrets(text: string): string {
  return text
    .replace(/sk-ant-[A-Za-z0-9_\-]+/g, "[redacted]")
    .replace(/AIza[0-9A-Za-z_\-]{10,}/g, "[redacted]")
    .replace(/([?&]key=)[^&\s]+/gi, "$1[redacted]");
}

/**
 * When Claude is configured, stop Gemini early enough that one fallback call can
 * finish inside the same function budget. A tight budget is left entirely to Gemini
 * so a short request never skips the primary provider. Unset key: deadline unchanged.
 */
export function geminiDeadline(outerDeadlineMs: number, now: number, claudeConfigured: boolean, reserveMs = CLAUDE_RESERVE_MS): number {
  if (!claudeConfigured) return outerDeadlineMs;
  const left = outerDeadlineMs - now;
  if (left <= reserveMs + MIN_GEMINI_BEFORE_RESERVE_MS) return outerDeadlineMs;
  return outerDeadlineMs - reserveMs;
}

export interface AnthropicCallResult {
  text: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface AiProviderHooks {
  gemini?: (
    model: string,
    params: { contents: any; config?: any },
    signal: AbortSignal,
  ) => Promise<{ text?: string; response?: any }>;
  anthropic?: (contents: unknown, signal?: AbortSignal) => Promise<string | AnthropicCallResult>;
}

let providerHooks: AiProviderHooks | null = null;

/** Test-only. Production calls the real Gemini SDK and Anthropic HTTP API. */
export function setAiProvidersForTests(hooks: AiProviderHooks | null) {
  providerHooks = hooks;
}

export function aiProviderHooks(): AiProviderHooks | null {
  return providerHooks;
}

export type AnthropicBlock =
  | { type: "text"; text: string }
  | { type: "image"; source: { type: "base64"; media_type: string; data: string } };

const ANTHROPIC_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);

function anthropicImageType(mime: string | undefined): string {
  const m = String(mime || "image/jpeg").toLowerCase().split(";")[0].trim();
  if (m === "image/jpg" || m === "image/pjpeg" || m === "image/x-jpeg") return "image/jpeg";
  if (ANTHROPIC_IMAGE_TYPES.has(m)) return m;
  throw new Error(`Unsupported image type for Claude fallback: ${m || "unknown"}`);
}

/** Same inputs Gemini accepts: a prompt string, or parts with text and inline images. */
export function toAnthropicUserContent(contents: unknown): AnthropicBlock[] {
  if (typeof contents === "string") return [{ type: "text", text: contents }];
  const parts = Array.isArray(contents)
    ? contents
    : (contents && typeof contents === "object" && Array.isArray((contents as any).parts) ? (contents as any).parts : null);
  if (!parts) {
    const text = contents && typeof contents === "object" && typeof (contents as any).text === "string" ? (contents as any).text : "";
    if (text) return [{ type: "text", text }];
    throw new Error("No content to send to Claude");
  }
  const blocks: AnthropicBlock[] = [];
  for (const part of parts) {
    const data = part?.inlineData?.data;
    if (typeof data === "string" && data.length > 0) {
      blocks.push({
        type: "image",
        source: { type: "base64", media_type: anthropicImageType(part.inlineData.mimeType), data },
      });
    } else if (typeof part?.text === "string" && part.text) {
      blocks.push({ type: "text", text: part.text });
    }
  }
  if (!blocks.length) throw new Error("No content to send to Claude");
  return blocks;
}

function errText(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err ?? "unknown error");
}

export interface AiFallbackOptions {
  purpose: string;
  /** Trimmed ANTHROPIC_API_KEY, or undefined when fallback is off. */
  anthropicKey?: string;
  geminiAttempts: Array<() => Promise<string>>;
  claude: () => Promise<string | AnthropicCallResult>;
  /** Throw when the reply is not usable. The same function validates Gemini and Claude. */
  accept?: (text: string) => void;
  log?: (line: string) => void;
}

/**
 * Try each Gemini strategy in order. Claude is invoked at most once, and only after
 * every Gemini attempt has thrown or been rejected by `accept`. A missing Gemini
 * configuration is not a failed call: it is rethrown and Claude is not used.
 */
export async function runAiFallback(opts: AiFallbackOptions): Promise<{ text: string; provider: "gemini" | "anthropic" }> {
  const log = opts.log ?? ((line: string) => console.log(line));
  let lastErr: unknown;
  for (const attempt of opts.geminiAttempts) {
    try {
      const text = await attempt();
      if (!text || !String(text).trim()) throw new Error("Empty AI response text");
      opts.accept?.(text);
      log(`AI provider=gemini purpose=${opts.purpose}`);
      return { text, provider: "gemini" };
    } catch (err) {
      if (err instanceof GeminiNotConfiguredError) throw err;
      lastErr = err;
      if (!/search grounding off/i.test(errText(err))) {
        log(`Gemini attempt failed purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
      }
    }
  }

  if (!opts.anthropicKey?.trim()) {
    if (lastErr instanceof Error) throw lastErr;
    throw new Error(lastErr ? redactSecrets(errText(lastErr)) : "All Gemini models failed");
  }

  log(`Gemini failed, trying Claude fallback purpose=${opts.purpose}: ${redactSecrets(errText(lastErr)).slice(0, 300)}`);
  const model = anthropicModel();
  let text = "";
  let inTok: number | null = null;
  let outTok: number | null = null;
  try {
    const out = await opts.claude();
    if (typeof out === "string") {
      text = out;
    } else {
      text = out.text;
      inTok = out.inputTokens;
      outTok = out.outputTokens;
    }
  } catch (err) {
    log(`AI provider=anthropic failed purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
    recordAiCallStat({ provider: "anthropic", model, purpose: opts.purpose, ok: false, inputTokens: null, outputTokens: null, tokenUsd: null });
    throw err instanceof Error ? err : new Error(redactSecrets(errText(err)));
  }
  if (!text || !String(text).trim()) {
    const empty = new Error("Empty AI response text");
    log(`AI provider=anthropic failed purpose=${opts.purpose}: ${empty.message}`);
    recordAiCallStat({ provider: "anthropic", model, purpose: opts.purpose, ok: false, inputTokens: inTok, outputTokens: outTok, tokenUsd: null });
    throw empty;
  }
  const estOut = outTok ?? estimateTokens(text);
  const totalTok = (inTok ?? 0) + estOut;
  const tokenUsd = inTok != null && outTok != null ? estimatedCostUsd("anthropic", model, inTok, outTok) : null;
  try {
    opts.accept?.(text);
  } catch (err) {
    log(`AI provider=anthropic unparseable purpose=${opts.purpose}: ${redactSecrets(errText(err)).slice(0, 300)}`);
    recordAiCallStat({ provider: "anthropic", model, purpose: opts.purpose, ok: false, inputTokens: inTok, outputTokens: estOut, tokenUsd });
    throw err instanceof Error ? err : new Error(redactSecrets(errText(err)));
  }
  const usageTail = inTok != null && outTok != null
    ? ` ok=1 in=${inTok} out=${outTok}${tokenUsd != null ? ` tokenUsd=${tokenUsd.toFixed(6)}` : ""}`
    : "";
  log(`AI provider=anthropic model=${model} purpose=${opts.purpose} tokens~${totalTok}${usageTail}`);
  recordAiCallStat({ provider: "anthropic", model, purpose: opts.purpose, ok: true, inputTokens: inTok, outputTokens: estOut, tokenUsd });
  return { text, provider: "anthropic" };
}

function anthropicText(body: any): string {
  const blocks = Array.isArray(body?.content) ? body.content : [];
  return blocks
    .filter((b: any) => b && b.type === "text" && typeof b.text === "string")
    .map((b: any) => b.text)
    .join("\n")
    .trim();
}

function finiteToken(value: unknown): number | null {
  const n = typeof value === "number" ? value : Number(value);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

async function postAnthropic(body: unknown, key: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch): Promise<AnthropicCallResult> {
  const res = await fetchImpl(ANTHROPIC_API_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": key,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(body),
    signal,
  });
  const raw = await res.text();
  if (!res.ok) {
    const err: any = new Error(redactSecrets(`Anthropic HTTP ${res.status}: ${raw.slice(0, 300)}`));
    err.status = res.status;
    err.thinkingRejected = res.status === 400 && /thinking/i.test(raw);
    throw err;
  }
  let json: any;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new Error("Anthropic returned unparseable JSON");
  }
  const text = anthropicText(json);
  if (!text) throw new Error("Empty AI response text");
  return {
    text,
    inputTokens: finiteToken(json?.usage?.input_tokens),
    outputTokens: finiteToken(json?.usage?.output_tokens),
  };
}

/**
 * One Claude Messages API call, including token counts from the API usage object.
 * Images use the same base64 payload as Gemini.
 * A model that rejects `thinking: disabled` is retried once without that field.
 * 429 / 5xx are not retried (that would bill Claude twice).
 */
export async function callAnthropicDetailed(contents: unknown, signal?: AbortSignal, fetchImpl?: typeof fetch): Promise<AnthropicCallResult> {
  if (!fetchImpl && providerHooks?.anthropic) {
    const value = await providerHooks.anthropic(contents, signal);
    if (typeof value === "string") return { text: value, inputTokens: null, outputTokens: null };
    const text = String(value?.text || "");
    if (!text.trim()) throw new Error("Empty AI response text");
    return { text, inputTokens: finiteToken(value?.inputTokens), outputTokens: finiteToken(value?.outputTokens) };
  }
  const key = anthropicApiKey();
  if (!key) throw new Error("ANTHROPIC_API_KEY is not configured");
  const content = toAnthropicUserContent(contents);
  const base = {
    model: anthropicModel(),
    max_tokens: 4096,
    output_config: { effort: "medium" },
    messages: [{ role: "user", content }],
  };
  const fetchFn = fetchImpl ?? globalThis.fetch;
  try {
    return await postAnthropic({ ...base, thinking: { type: "disabled" } }, key, signal, fetchFn);
  } catch (err: any) {
    if (err?.thinkingRejected && !signal?.aborted) {
      return postAnthropic(base, key, signal, fetchFn);
    }
    throw err;
  }
}

export async function callAnthropic(contents: unknown, signal?: AbortSignal, fetchImpl?: typeof fetch): Promise<string> {
  return (await callAnthropicDetailed(contents, signal, fetchImpl)).text;
}

/** Pull a JSON object out of a model reply, including markdown fences. */
export function extractAndParseJSON(text: string): any {
  if (!text) throw new Error("Empty AI response text");
  try {
    return JSON.parse(text);
  } catch {
    const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (codeBlockMatch && codeBlockMatch[1]) {
      return JSON.parse(codeBlockMatch[1].trim());
    }
    const braceMatch = text.match(/\{[\s\S]*\}/);
    if (braceMatch) {
      return JSON.parse(braceMatch[0].trim());
    }
    throw new Error("Could not parse JSON from model response: " + text.slice(0, 100));
  }
}
