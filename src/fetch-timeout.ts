// One fetch timeout that cannot be lost: an AbortController plus a timer, with the caller's own
// signal composed in. Pure (no react-native/expo imports), so the Node test runner can exercise it.
//
// Hermes may lack AbortSignal.any / AbortSignal.timeout, so the two signals are wired by hand. A
// timeout is reported as a `TimeoutError`, which is distinguishable from a caller's own abort.
//
// The timer stays alive past the headers until the body has been read: the returned Response-like
// wrapper races json(), text() and arrayBuffer() against the same timeout and caller signal. If no
// body is read, the timer still clears itself at the deadline without creating a rejected promise.

export class TimeoutError extends Error {
  constructor(message = 'Request timed out') {
    super(message);
    this.name = 'TimeoutError';
  }
}

/** The shape every caller here passes: a plain fetch over a string URL. */
type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

function abortError(): Error {
  const e = new Error('The operation was aborted');
  e.name = 'AbortError';
  return e;
}

export function fetchWithTimeout(
  input: string,
  init: RequestInit = {},
  ms: number,
  fetchImpl: FetchLike = fetch,
): Promise<Response> {
  const controller = new AbortController();
  const caller = init.signal ?? undefined;
  const pendingReads = new Set<(err: unknown) => void>();
  let timedOut = false;
  let callerAborted = false;
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (settled) return;
    settled = true;
    if (timer !== undefined) clearTimeout(timer);
    caller?.removeEventListener('abort', forward);
  };

  const failReads = (err: unknown) => {
    for (const reject of [...pendingReads]) reject(err);
    pendingReads.clear();
  };

  const forward = () => {
    if (settled) return;
    callerAborted = true;
    controller.abort();
    failReads(abortError());
    cleanup();
  };

  timer = setTimeout(() => {
    if (settled) return;
    timedOut = true;
    controller.abort();
    failReads(new TimeoutError());
    cleanup();
  }, ms);

  if (caller) {
    if (caller.aborted) forward();
    else caller.addEventListener('abort', forward);
  }

  const wrapBody = (res: Response): Response => {
    const read = <T>(body: () => Promise<T>): Promise<T> => {
      if (timedOut) return Promise.reject(new TimeoutError());
      if (callerAborted) return Promise.reject(abortError());
      // After an earlier body read finished, just read (the platform Response rejects a second read).
      if (settled) return body();
      return new Promise<T>((resolve, reject) => {
        const interrupted = (err: unknown) => reject(err);
        pendingReads.add(interrupted);
        let promise: Promise<T>;
        try {
          promise = body();
        } catch (e) {
          pendingReads.delete(interrupted);
          cleanup();
          reject(e);
          return;
        }
        promise.then(
          (value) => {
            pendingReads.delete(interrupted);
            cleanup();
            resolve(value);
          },
          (e) => {
            pendingReads.delete(interrupted);
            cleanup();
            reject(timedOut ? new TimeoutError() : callerAborted ? abortError() : e);
          },
        );
      });
    };

    const wrapped: any = {
      ok: res.ok,
      status: res.status,
      statusText: res.statusText,
      headers: res.headers,
      url: res.url,
      redirected: res.redirected,
      type: res.type,
      body: res.body,
      bodyUsed: res.bodyUsed,
      json: () => read(() => res.json()),
      text: () => read(() => res.text()),
      arrayBuffer: () => read(() => res.arrayBuffer()),
    };
    return wrapped as Response;
  };

  return fetchImpl(input, { ...init, signal: controller.signal }).then(
    (res) => {
      if (timedOut) {
        cleanup();
        throw new TimeoutError();
      }
      if (callerAborted) {
        cleanup();
        throw abortError();
      }
      return wrapBody(res);
    },
    (e: unknown) => {
      cleanup();
      if (timedOut) throw new TimeoutError();
      throw e;
    },
  );
}
