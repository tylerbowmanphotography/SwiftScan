/**
 * Pro email reminders 3 days before a return deadline or warranty expiration.
 * Stored in the same KV database as price alerts and sent with the existing Resend helper.
 * If email or the database is not configured, callers get a soft "not available" result.
 */
import type { Express, Request, Response } from "express";
import { getStore } from "./db";
import { readSessionEmail } from "./auth";
import { accountsEnabled, isUnlimitedEmail, proRecordActive, weekendPassActive, type ProRecord } from "./monetization";
import { BRAND_BUTTON, BRAND_LINK } from "./brand";
import { clean, escapeHtml, isEmailConfigured, sendEmail, today } from "./util";
import { addDays, parseYmd, reminderYmd, REMINDER_LEAD_DAYS } from "../src/utils/receipts";

export interface DeadlineReminder {
  id: string;
  receiptId: string;
  kind: "return" | "warranty";
  itemTitle: string;
  storeName: string;
  deadline: string;
  remindOn: string;
  createdAt: number;
  notified?: boolean;
  notifiedAt?: number;
}

const INDEX_KEY = "deadline-reminders:index";
const remindersKey = (email: string) => `deadline-reminders:${email}`;
const MAX_REMINDERS = 100;

export async function listDeadlineReminders(email: string): Promise<DeadlineReminder[]> {
  const s = getStore();
  if (!s) return [];
  const all = await s.hgetall<DeadlineReminder>(remindersKey(email));
  return Object.values(all).filter((r) => r && typeof r.id === "string");
}

export async function deleteDeadlineReminders(email: string): Promise<void> {
  const s = getStore();
  if (!s) return;
  await s.del(remindersKey(email));
  await s.srem(INDEX_KEY, email);
}

function reminderId(receiptId: string, kind: string): string {
  return `${receiptId}:${kind}`;
}

export function buildDeadlineEmail(reminder: DeadlineReminder, origin: string) {
  const what = reminder.kind === "return" ? "return window" : "warranty";
  const where = reminder.storeName ? ` at ${reminder.storeName}` : "";
  const subject = reminder.kind === "return"
    ? `Return window ends soon: ${reminder.itemTitle}`
    : `Warranty ends soon: ${reminder.itemTitle}`;
  const lead = `The ${what} for ${reminder.itemTitle}${where} ends on ${reminder.deadline}. That is within ${REMINDER_LEAD_DAYS} days.`;
  const caution = "Store policies vary. Confirm the return, warranty, or price adjustment with the store before you count on it. SwiftScan does not contact the store for you.";
  const text = [lead, "", caution, "", `Open SwiftScan: ${origin}`].join("\n");
  const html = `<div style="font-family:system-ui,sans-serif;max-width:480px;line-height:1.5">
<h2 style="margin:0 0 8px">${reminder.kind === "return" ? "Return window ending" : "Warranty ending"}</h2>
<p>${escapeHtml(lead)}</p>
<p style="color:#555;font-size:13px">${escapeHtml(caution)}</p>
<p><a href="${escapeHtml(origin)}" style="display:inline-block;background:${BRAND_BUTTON};color:#fff;padding:10px 16px;border-radius:10px;text-decoration:none;font-weight:700">Open SwiftScan</a></p>
<p style="color:#777;font-size:12px">You're getting this because you turned on a deadline reminder in SwiftScan. <a href="${escapeHtml(origin)}" style="color:${BRAND_LINK}">Manage reminders in the app</a></p>
</div>`;
  return { subject, text, html };
}

export interface ReminderRun {
  sent: number;
  skipped: number;
  failed: number;
  emailConfigured: boolean;
}

export async function runDeadlineReminders(opts: {
  origin: string;
  now?: Date;
  todayYmd?: string;
  send?: typeof sendEmail;
}): Promise<ReminderRun> {
  const summary: ReminderRun = { sent: 0, skipped: 0, failed: 0, emailConfigured: isEmailConfigured() };
  const s = getStore();
  if (!s) return summary;
  if (!summary.emailConfigured) {
    const emails = await s.smembers(INDEX_KEY);
    summary.skipped = emails.length;
    return summary;
  }
  const send = opts.send || sendEmail;
  const day = opts.todayYmd || today(opts.now || new Date());
  for (const email of await s.smembers(INDEX_KEY)) {
    const list = await listDeadlineReminders(email);
    if (!list.length) {
      await s.srem(INDEX_KEY, email);
      continue;
    }
    for (const reminder of list) {
      if (reminder.notified || day < reminder.remindOn || day > reminder.deadline) {
        summary.skipped += 1;
        continue;
      }
      try {
        const msg = buildDeadlineEmail(reminder, opts.origin);
        await send({ to: email, ...msg });
        await s.hset(remindersKey(email), reminder.id, { ...reminder, notified: true, notifiedAt: Date.now() });
        summary.sent += 1;
      } catch (err: any) {
        summary.failed += 1;
        console.warn("Deadline reminder failed:", String(err?.message || err).slice(0, 160));
      }
    }
  }
  return summary;
}

function unavailable(res: Response) {
  return res.json({
    success: true,
    saved: false,
    emailConfigured: false,
    message: "Email reminders aren't available right now. Add the date to your calendar instead.",
  });
}

function requireUser(req: Request, res: Response): string | null {
  if (!accountsEnabled() || !getStore()) {
    res.status(503).json({ success: false, error: "Accounts aren't available yet." });
    return null;
  }
  const email = readSessionEmail(req);
  if (!email) {
    res.status(401).json({ success: false, code: "SIGN_IN_REQUIRED", error: "Sign in to email a reminder." });
    return null;
  }
  return email;
}

export function registerDeadlineRoutes(app: Express) {
  app.put(["/api/deadline-reminders", "/api/deadline-reminders/"], async (req, res) => {
    if (!getStore() || !isEmailConfigured()) return unavailable(res);
    const email = requireUser(req, res);
    if (!email) return;
    const receiptId = clean(String(req.body?.receiptId ?? ""));
    const kind = req.body?.kind === "warranty" ? "warranty" : req.body?.kind === "return" ? "return" : "";
    const itemTitle = clean(String(req.body?.itemTitle ?? "")).slice(0, 160);
    const storeName = clean(String(req.body?.storeName ?? "")).slice(0, 80);
    const deadline = typeof req.body?.deadline === "string" && parseYmd(req.body.deadline) ? req.body.deadline : "";
    const enabled = req.body?.enabled === true;
    if (!/^r_[a-z0-9_]{4,40}$/.test(receiptId) || !kind || !itemTitle || !deadline) {
      return res.status(400).json({ success: false, error: "That reminder is missing a receipt, date, or item." });
    }
    const remindOn = reminderYmd(deadline);
    if (!remindOn || !addDays(deadline, 0)) {
      return res.status(400).json({ success: false, error: "That deadline date isn't valid." });
    }
    const day = today();
    if (deadline < day) {
      return res.status(400).json({ success: false, error: "That deadline has already passed." });
    }
    try {
      const s = getStore()!;
      const id = reminderId(receiptId, kind);
      if (!enabled) {
        await s.hdel(remindersKey(email), id);
        if ((await listDeadlineReminders(email)).length === 0) await s.srem(INDEX_KEY, email);
        return res.json({ success: true, saved: true, emailConfigured: true, removed: true });
      }
      const pro = isUnlimitedEmail(email) || proRecordActive(await s.get<ProRecord>(`pro:${email}`)) || (await weekendPassActive(email));
      if (!pro) {
        return res.status(403).json({
          success: false,
          code: "PRO_REQUIRED",
          error: "Email reminders are a SwiftScan Pro feature. You can still add the date to your calendar.",
        });
      }
      const existing = await listDeadlineReminders(email);
      if (!existing.some((r) => r.id === id) && existing.length >= MAX_REMINDERS) {
        return res.status(403).json({ success: false, error: `You can have up to ${MAX_REMINDERS} deadline reminders.` });
      }
      const prev = existing.find((r) => r.id === id);
      const reminder: DeadlineReminder = {
        id,
        receiptId,
        kind,
        itemTitle,
        storeName,
        deadline,
        remindOn,
        createdAt: prev?.createdAt || Date.now(),
        notified: prev && prev.deadline === deadline ? prev.notified : false,
        notifiedAt: prev && prev.deadline === deadline ? prev.notifiedAt : undefined,
      };
      await s.hset(remindersKey(email), id, reminder);
      await s.sadd(INDEX_KEY, email);
      return res.json({ success: true, saved: true, emailConfigured: true, reminder });
    } catch (err: any) {
      console.warn("Deadline reminder save error:", err?.message || err);
      return res.status(500).json({ success: false, error: "Couldn't save the reminder." });
    }
  });
}
