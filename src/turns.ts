// One job at a time per key, in the order they were asked for. Pure (test/turns.test.ts).

export type Turns<K> = {
  busy(key: K): boolean;
  /** Runs `job` once every earlier one for the key is over, whether those worked or not. */
  take<T>(key: K, job: () => Promise<T>): Promise<T>;
};

export function makeTurns<K>(): Turns<K> {
  const last = new Map<K, Promise<unknown>>();
  return {
    busy: (key) => last.has(key),
    take(key, job) {
      const before = last.get(key);
      const run = before ? before.then(job, job) : job();
      last.set(key, run);
      const over = () => { if (last.get(key) === run) last.delete(key); };
      run.then(over, over);
      return run;
    },
  };
}
