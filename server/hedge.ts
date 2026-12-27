/**
 * Run `primary`; if it hasn't answered after `ms`, also start `backup` and take whichever succeeds
 * first. The slower one is aborted. An early primary failure is thrown so the caller's own retry
 * rules apply; when both fail, the primary's error is thrown.
 */
export async function withBackup<T>(
  primary: (signal: AbortSignal) => Promise<T>,
  backup: (signal: AbortSignal) => Promise<T>,
  ms: number,
): Promise<T> {
  const a = new AbortController();
  const b = new AbortController();
  const first = primary(a.signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = Symbol("slow");
  const early = await Promise.race([first, new Promise<typeof slow>((r) => { timer = setTimeout(() => r(slow), ms); })]).finally(() => clearTimeout(timer));
  if (early !== slow) return early as T;
  const second = backup(b.signal);
  try {
    return await Promise.any([first, second]);
  } catch (err: any) {
    throw err?.errors?.[0] ?? err;
  } finally {
    a.abort();
    b.abort();
  }
}
