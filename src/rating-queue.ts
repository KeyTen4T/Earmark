// Sends ratings to Hardcover one after another for each user-book id, and skips a waiting one
// when a newer tap has replaced it, so the last tap wins. Pure (test/rating-queue.test.ts).

export type RatingSend = (userBookId: number, rating: number | null) => Promise<void>;

type Job = { rating: number | null; send: RatingSend; resolve: (sent: boolean) => void; reject: (err: unknown) => void };
type Lane = { current?: Job; next?: Job };

const lanes = new Map<number, Lane>();

function run(id: number, lane: Lane) {
  const job = lane.current;
  if (!job) { lanes.delete(id); return; }
  void (async () => {
    try {
      await job.send(id, job.rating);
      job.resolve(true);
    } catch (e) {
      job.reject(e);
    }
    lane.current = lane.next;
    lane.next = undefined;
    if (lane.current) run(id, lane);
    else lanes.delete(id);
  })();
}

/** Resolves true when the rating was sent, false when a newer one replaced it before it was sent. */
export function queueRating(userBookId: number, rating: number | null, send: RatingSend): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    const job: Job = { rating, send, resolve, reject };
    let lane = lanes.get(userBookId);
    if (!lane) { lane = {}; lanes.set(userBookId, lane); }
    if (lane.current) {
      lane.next?.resolve(false);
      lane.next = job;
    } else {
      lane.current = job;
      run(userBookId, lane);
    }
  });
}
