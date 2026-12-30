// Asking again on its own. Data asked for once per champion stayed empty for the
// whole draft (or game) when the server was down at that moment.

import { useEffect, useRef, useState } from "react";

/** 15 s, 30 s, 1 min, then every 2 min: about ten minutes, then it gives up. */
const FIRST_RETRY_MS = 15_000;
const SLOWEST_RETRY_MS = 120_000;
const MAX_RETRIES = 7;

/**
 * A number that changes when it is time to ask again: list it in the effect that
 * asks. `failure` is the failed answer itself (a new object each time) or null
 * when there is nothing to retry; `key` is what is asked for.
 */
export function useRetryTick(failure: object | null, key: string | null): number {
  const [tick, setTick] = useState(0);
  const count = useRef({ key, done: 0 });
  useEffect(() => {
    if (count.current.key !== key) count.current = { key, done: 0 };
    if (!failure || count.current.done >= MAX_RETRIES) return;
    const wait = Math.min(FIRST_RETRY_MS * 2 ** count.current.done, SLOWEST_RETRY_MS);
    const timer = setTimeout(() => {
      count.current.done++;
      setTick((n) => n + 1);
    }, wait);
    return () => clearTimeout(timer);
  }, [failure, key]);
  return tick;
}
