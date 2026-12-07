import { randomInt } from 'node:crypto';
import { hostname } from 'node:os';

import { createAdaptorServer } from '@hono/node-server';
import { sValidator } from '@hono/standard-validator';
import {
  helloQuery,
  pairingUrl,
  pairRequest,
  pcHost,
  phoneStorage,
  protocolVersion,
  type Hello,
  type PairResponse,
} from '@tonic/core/sync';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import QRCode from 'qrcode';

import { addressFacing, answerName } from './mdns.ts';
import { openPairing, type Pairing } from './pairing.ts';

import type { AddressInfo } from 'node:net';

/** The phone's side of the PC: only POST /v1/pair and GET /v1/hello work without a device token. */
export function syncApp(
  pairing: Pairing,
  pcName: string,
  onPaired: () => void,
  onStorage: () => void,
) {
  const app = new Hono();
  const refusePair = (c: Context) =>
    c.json({ error: 'invalid pairing code' }, 401);
  const refuseStorage = (c: Context) =>
    c.json({ error: 'wants freeBytes and totalBytes' }, 400);

  app.post(
    '/v1/pair',
    notJson(refusePair),
    sValidator('json', pairRequest, (result, c) =>
      result.success ? undefined : refusePair(c),
    ),
    (c) => {
      const { code, deviceName } = c.req.valid('json');
      const token = pairing.redeem(code, deviceName);
      if (!token) return refusePair(c);
      onPaired();
      return c.json({
        token,
        pcId: pairing.pcId,
        pcName,
      } satisfies PairResponse);
    },
  );

  app.get('/v1/hello', sValidator('query', helloQuery), (c) =>
    c.json({
      protocol: protocolVersion,
      proofs: pairing.proofs(c.req.valid('query').nonce),
    } satisfies Hello),
  );

  // registered after /v1/pair and /v1/hello, which answer first; everything else, unknown paths included, needs a token
  const tokenOf = (authorization = '') =>
    authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  app.use(async (c, next) => {
    if (!pairing.authenticate(tokenOf(c.req.header('authorization')))) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  app.post(
    '/v1/storage',
    notJson(refuseStorage),
    sValidator('json', phoneStorage, (result, c) =>
      result.success ? undefined : refuseStorage(c),
    ),
    (c) => {
      pairing.reportStorage(
        tokenOf(c.req.header('authorization')),
        c.req.valid('json'),
      );
      onStorage();
      return c.body(null, 204);
    },
  );

  return app;
}

/** Hono's JSON validator throws its own 400 for a body that is not JSON; this answers it as a body of the wrong shape. */
const notJson =
  (refuse: (c: Context) => Response): MiddlewareHandler =>
  async (c, next) => {
    await next();
    if (c.error instanceof HTTPException) c.res = refuse(c);
  };

function listen(app: Hono, port: number) {
  const server = createAdaptorServer({ fetch: app.fetch });
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

/** Starts the server on the port this PC always uses; a port taken since then gets a new one, and phones pair again. */
export async function startSync(
  file: string,
  onPaired: () => void,
  onStorage: () => void,
) {
  const pairing = openPairing(file);
  const pcName = hostname();
  const app = syncApp(pairing, pcName, onPaired, onStorage);
  // below Windows' ephemeral range (49152+), where outgoing connections could take it while Tonic is closed
  const port = await listen(
    app,
    pairing.port() ?? randomInt(20000, 49152),
  ).catch(() => listen(app, 0));
  if (port !== pairing.port()) pairing.setPort(port);
  answerName(pcHost(pairing.pcId));

  return {
    devices: pairing.devices,
    async offer() {
      const { code, expiresAt } = pairing.issueCode();
      const url = pairingUrl({
        v: protocolVersion,
        pcId: pairing.pcId,
        // an address outside picks the default route's interface, which is the one the phone's Wi-Fi shares
        host: await addressFacing('8.8.8.8'),
        port,
        code,
        expiresAt,
      });
      const svg = await QRCode.toString(url, { type: 'svg', margin: 2 });
      return { url, svg, expiresAt };
    },
  };
}
