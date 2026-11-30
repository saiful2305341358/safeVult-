/**
 * Injectable clock. Services read time from here (not `Date.now()`) so tests can pin and
 * advance it, e.g. to expire a 10-minute email code (plan step 1.9).
 */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = {
  now: () => new Date(),
};
