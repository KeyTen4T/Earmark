// Long work in short pieces, so taps and animations get their turn in between. Pure.

const pause = () => new Promise<void>((done) => { setTimeout(done, 0); });

/** Runs `steps` to its end, handing the thread back whenever about `ms` have been used. */
export async function inSlices<T>(steps: Generator<void, T>, ms = 8, now: () => number = Date.now, rest: () => Promise<void> = pause): Promise<T> {
  await rest(); // what the tap changed is drawn first
  let from = now();
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
    if (now() - from >= ms) { await rest(); from = now(); }
  }
}

/** Runs `steps` to its end in one go. */
export function atOnce<T>(steps: Generator<void, T>): T {
  for (;;) { const r = steps.next(); if (r.done) return r.value; }
}
