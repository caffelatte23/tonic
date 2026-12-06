import { randomInt } from 'node:crypto';
import { createSocket } from 'node:dgram';
import { hostname } from 'node:os';

import { createAdaptorServer } from '@hono/node-server';
import {
  pairingUrl,
  parsePhoneStorage,
  protocolVersion,
  type Hello,
  type PairResponse,
} from '@tonic/core/sync';
import { Hono } from 'hono';
import QRCode from 'qrcode';

import { openPairing, type Pairing } from './pairing.ts';

import type { AddressInfo } from 'node:net';

/** The phone's side of the PC: POST /v1/pair is the only route that works without a device token. */
export function syncApp(
  pairing: Pairing,
  pcName: string,
  onPaired: () => void,
  onStorage: () => void,
) {
  const app = new Hono();

  app.post('/v1/pair', async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const { code, deviceName } = (body ?? {}) as Record<string, unknown>;
    const token =
      typeof code === 'string' && typeof deviceName === 'string'
        ? pairing.redeem(code, deviceName)
        : null;
    if (!token) return c.json({ error: 'invalid pairing code' }, 401);
    onPaired();
    return c.json({ token, pcId: pairing.pcId, pcName } satisfies PairResponse);
  });

  // registered after /v1/pair, which answers first; everything else, unknown paths included, needs a token
  const tokenOf = (authorization = '') =>
    authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
  app.use(async (c, next) => {
    if (!pairing.authenticate(tokenOf(c.req.header('authorization')))) {
      return c.json({ error: 'unauthorized' }, 401);
    }
    await next();
  });

  app.get('/v1/hello', (c) =>
    c.json({
      pcId: pairing.pcId,
      pcName,
      protocol: protocolVersion,
    } satisfies Hello),
  );

  app.post('/v1/storage', async (c) => {
    const storage = parsePhoneStorage(await c.req.json().catch(() => null));
    if (!storage)
      return c.json({ error: 'wants freeBytes and totalBytes' }, 400);
    pairing.reportStorage(tokenOf(c.req.header('authorization')), storage);
    onStorage();
    return c.body(null, 204);
  });

  return app;
}

function listen(app: Hono, port: number) {
  const server = createAdaptorServer({ fetch: app.fetch });
  return new Promise<number>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '0.0.0.0', () =>
      resolve((server.address() as AddressInfo).port),
    );
  });
}

/** The address of the interface the default route uses, which is the one the phone's Wi-Fi shares. */
function lanAddress() {
  const socket = createSocket('udp4');
  return new Promise<string>((resolve, reject) => {
    socket.once('error', reject);
    // connecting a UDP socket sends nothing; the OS only picks the outgoing interface
    socket.connect(53, '8.8.8.8', () => resolve(socket.address().address));
  }).finally(() => socket.close());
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

  return {
    devices: pairing.devices,
    async offer() {
      const { code, expiresAt } = pairing.issueCode();
      const url = pairingUrl({
        v: protocolVersion,
        pcId: pairing.pcId,
        host: await lanAddress(),
        port,
        code,
        expiresAt,
      });
      const svg = await QRCode.toString(url, { type: 'svg', margin: 2 });
      return { url, svg, expiresAt };
    },
  };
}
