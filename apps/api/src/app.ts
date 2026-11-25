/**
 * Express application factory (TRD §8). `createApp` builds the app without listening so tests
 * can drive it with supertest; `server.ts` adds the network listener.
 */
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { API_BASE_PATH, AppError, LIMITS } from '@securevault/shared';
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type RequestHandler,
  type Router,
} from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import type { Config } from './config.js';
import type { Logger } from './logger.js';

export interface AppDeps {
  config: Config;
  logger: Logger;
  /** Routers mounted under `/api/v1` before the 404 handler (feature modules, tests). */
  routers?: readonly Router[];
}

/** Copy shown for unexpected failures (02_AppFlow §8 `INTERNAL_ERROR`). */
const INTERNAL_ERROR_MESSAGE = 'Something went wrong. Please try again.';

/** Path without the query string — query values are never logged. */
function pathOf(url: string | undefined): string {
  return (url ?? '').split('?')[0] ?? '';
}

/** Matched route pattern (e.g. `/api/v1/vault/items/:id`), not the concrete URL. */
function routePattern(req: IncomingMessage): string | undefined {
  // Express adds `route` and `baseUrl` at runtime; read them as unknown and narrow.
  const { route, baseUrl } = req as { route?: unknown; baseUrl?: unknown };
  if (typeof route !== 'object' || route === null || !('path' in route)) return undefined;
  const prefix = typeof baseUrl === 'string' ? baseUrl : '';
  return typeof route.path === 'string' ? `${prefix}${route.path}` : undefined;
}

function requestLogger(logger: Logger): RequestHandler {
  return pinoHttp({
    logger,
    // The id is assigned by our own middleware first; never trust a client-supplied id.
    genReqId: (req: IncomingMessage) => (req as Request & { id: string }).id,
    // Raw objects in, minimal objects out: headers and bodies are never serialized.
    wrapSerializers: false,
    serializers: {
      req: (req: IncomingMessage & { id?: unknown }) => ({
        id: req.id,
        method: req.method,
        path: pathOf(req.url),
      }),
      res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
    },
    customSuccessObject: (req: IncomingMessage, _res: ServerResponse, val: object) => ({
      ...val,
      route: routePattern(req),
    }),
    customErrorObject: (req: IncomingMessage, _res: ServerResponse, _err: Error, val: object) => ({
      ...val,
      route: routePattern(req),
    }),
    customLogLevel: (_req: IncomingMessage, res: ServerResponse, err?: Error) =>
      err !== undefined || res.statusCode >= 500
        ? 'error'
        : res.statusCode >= 400
          ? 'warn'
          : 'info',
  });
}

const assignRequestId: RequestHandler = (req, res, next) => {
  const id = randomUUID();
  (req as Request & { id: string }).id = id;
  res.setHeader('X-Request-Id', id);
  next();
};

const noStore: RequestHandler = (_req, res, next) => {
  // SECURITY: TRD §8.4 — API responses (tokens, ciphertext) must never be cached.
  res.setHeader('Cache-Control', 'no-store');
  next();
};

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

function errorHandler(logger: Logger): ErrorRequestHandler {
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
    const reqId = (req as Request & { id?: string }).id;
    logger.error({ err, reqId }, 'unhandled error');
    res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: INTERNAL_ERROR_MESSAGE } });
  };
}

export function createApp({ config, logger, routers = [] }: AppDeps): Express {
  const app = express();

  app.disable('x-powered-by');
  // Only trust X-Forwarded-* when deployed behind our TLS proxy (TRD §4.1).
  app.set('trust proxy', config.TRUST_PROXY ? 1 : false);

  app.use(assignRequestId);
  app.use(requestLogger(logger));
  app.use(helmet());

  const api = express.Router();
  api.use(noStore);
  api.use(express.json({ limit: LIMITS.requestBodyMaxBytes }));
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });
  for (const router of routers) {
    api.use(router);
  }
  app.use(API_BASE_PATH, api);

  app.use((_req, _res, next) => {
    next(new AppError('NOT_FOUND', 'Not found.'));
  });
  app.use(errorHandler(logger));

  return app;
}
