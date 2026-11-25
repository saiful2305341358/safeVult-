/** Request id (TRD §8.4): server-generated UUID per request, echoed as `X-Request-Id`. */
import { randomUUID } from 'node:crypto';
import type { Request, RequestHandler } from 'express';

type WithId = Request & { id?: string };

/** Always generate the id ourselves — a client-supplied `X-Request-Id` is ignored. */
export const assignRequestId: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  (req as WithId).id = id;
  res.setHeader('X-Request-Id', id);
  next();
};

export function requestIdOf(req: Request): string | undefined {
  return (req as WithId).id;
}
