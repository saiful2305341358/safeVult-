/** Error → JSON mapping (TRD §8.3): AppError as-is, body-parser errors as validation, else 500. */
import { AppError } from '@securevault/shared';
import type { ErrorRequestHandler } from 'express';
import type { Logger } from '../logger.js';
import { requestIdOf } from './request-id.js';

/** Copy shown for unexpected failures (02_AppFlow §8 `INTERNAL_ERROR`). */
export const INTERNAL_ERROR_MESSAGE = 'Something went wrong. Please try again.';

/** express.json() raises errors with these `type` values (body-parser). */
function bodyParserError(err: unknown): { status: number; message: string } | undefined {
  if (typeof err !== 'object' || err === null || !('type' in err)) return undefined;
  switch (err.type) {
    case 'entity.too.large':
      return { status: 413, message: 'Request body is too large.' };
    case 'entity.parse.failed':
      return { status: 400, message: 'Request body is not valid JSON.' };
    case 'encoding.unsupported':
    case 'charset.unsupported':
      return { status: 415, message: 'Request body encoding is not supported.' };
    default:
      return undefined;
  }
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, next) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    if (err instanceof AppError) {
      res.status(err.status).json({ error: err.toJSON() });
      return;
    }
    const parse = bodyParserError(err);
    if (parse) {
      res
        .status(parse.status)
        .json({ error: { code: 'VALIDATION_ERROR', message: parse.message } });
      return;
    }
    // SECURITY: TRD §8.3 — log the cause server-side, return only a generic code (no stack).
    logger.error({ err, reqId: requestIdOf(req) }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } });
  };
}
