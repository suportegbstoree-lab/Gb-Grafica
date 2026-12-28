/** Bounded I/O: stop scheduling work on failure, wait for in-flight calls before reporting it. */
export async function concurrent<T>(items: readonly T[], limit: number, task: (item: T) => Promise<void>) {
  let cursor = 0, failure: { error: unknown } | undefined;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!failure && cursor < items.length) {
      const item = items[cursor++];
      try { await task(item); } catch (error) { failure ??= { error }; }
    }
  }));
  if (failure) throw failure.error;
}

/** All submitted reads settle before the file log may be closed. */
export async function settled<T extends readonly unknown[]>(promises: { [K in keyof T]: Promise<T[K]> }): Promise<T> {
  const results = await Promise.allSettled(promises);
  const failed = results.find((entry): entry is PromiseRejectedResult => entry.status === 'rejected');
  if (failed) throw failed.reason;
  return results.map(entry => (entry as PromiseFulfilledResult<unknown>).value) as unknown as T;
}

export function readLimiter(limit: number) {
  let active = 0;
  const queued: (() => void)[] = [];
  return <T>(task: () => Promise<T>) => new Promise<T>((resolve, reject) => {
    const run = () => {
      active++;
      void Promise.resolve().then(task).then(resolve, reject).finally(() => {
        active--; queued.shift()?.();
      });
    };
    if (active < limit) run(); else queued.push(run);
  });
}

export function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size));
  return result;
}
