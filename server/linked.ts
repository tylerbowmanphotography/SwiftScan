/**
 * Two emails, one account. ACCOUNT_ALIASES on the host lists "other@example.com=main@example.com",
 * comma separated. Signing in with either address opens the main one. Each address still has to
 * prove itself with its own emailed code.
 */
import { getStore } from "./db";
import { normalizeEmail } from "./util";

function aliases(): Map<string, string> {
  const out = new Map<string, string>();
  for (const pair of String(process.env.ACCOUNT_ALIASES || "").split(",")) {
    const [a, b] = pair.split("=").map((x) => normalizeEmail(x));
    if (a && b && a !== b) out.set(a, b);
  }
  return out;
}

/** The account an address belongs to. One step only, so a bad setting can't loop. */
export const accountFor = (email: string): string => aliases().get(email.toLowerCase()) ?? email;

export const aliasesOf = (account: string): string[] => [...aliases()].filter(([, main]) => main === account).map(([a]) => a);

/**
 * Copy scans and price alerts from the linked addresses, once. The old records stay where they
 * are. Scans go to the waiting list the apps pick up, so a phone saving its own list can't wipe them.
 */
export async function absorbLinked(account: string): Promise<void> {
  const s = getStore();
  if (!s) return;
  for (const alias of aliasesOf(account)) {
    const flag = `linked:${alias}:${account}`;
    if (await s.get(flag)) continue;
    const mine = (await s.get<any[]>(`items:${account}`)) || [];
    const extra = (await s.get<any[]>(`items_extra:${account}`)) || [];
    const newest = new Map<string, number>();
    for (const i of [...mine, ...extra]) {
      const name = String(i?.scanResult?.productName || "").toLowerCase();
      newest.set(name, Math.max(newest.get(name) || 0, i?.timestamp || 0));
    }
    const add = ((await s.get<any[]>(`items:${alias}`)) || []).filter((i) => {
      const seen = newest.get(String(i?.scanResult?.productName || "").toLowerCase());
      return i?.id && (seen === undefined || (i.timestamp || 0) > seen);
    });
    if (add.length) await s.set(`items_extra:${account}`, [...extra, ...add]);

    const have = await s.hgetall(`alerts:${account}`);
    const theirs = await s.hgetall(`alerts:${alias}`);
    for (const [id, alert] of Object.entries(theirs)) if (!have[id]) await s.hset(`alerts:${account}`, id, alert);
    if (Object.keys(theirs).length) {
      await s.sadd("alerts:index", account);
      await s.srem("alerts:index", alias); // so the same alert isn't emailed twice
    }
    await s.set(flag, Date.now());
    console.log(`Linked account: copied ${add.length} scans and ${Object.keys(theirs).length} alerts`);
  }
}
