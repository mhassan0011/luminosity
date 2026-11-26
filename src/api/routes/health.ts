import { Router, Request, Response } from 'express';
import { EndpointDependencies } from '../types.js';
import { VERSION, BUILD_COMMIT, BUILD_AT, isBuildNewerThanProcess } from '../../app/version.js';

export function createHealthRouter(deps: EndpointDependencies): Router {
  const router = Router();

  router.get('/health', (req: Request, res: Response) => {
    const auth = deps.authManager?.getHealth() ?? {
      available: false,
      ...(deps.sessionNotice ? { notice: deps.sessionNotice } : {}),
    };

    res.json({
      status: 'ok',
      version: VERSION,
      ...(BUILD_AT ? {
        build: {
          commit: BUILD_COMMIT,
          builtAt: BUILD_AT,
          // true = dist was rebuilt after this process started: restart to serve it
          stale: isBuildNewerThanProcess(),
        },
      } : {}),
      queue: {
        size: deps.queue.getSize(),
        pending: deps.queue.getPending(),
      },
      auth,
    });
  });

  return router;
}
