// The PC <-> phone protocol. Every route is under /v1 and needs `Authorization: Bearer <DeviceToken>`,
// except POST /v1/pair. POST /v1/storage takes the phone's PhoneStorage. Later routes: GET /v1/changes?since=<Seq> (PR-12), GET /v1/files/:trackId (PR-12),
// POST /v1/plays (PR-17). The phone imports this as @tonic/core/sync, so it must not import the DB schema.

/** One per PC install, a UUID. Tells the phone it reached the PC it paired with, not another one. */
export type PcId = string & { __brand: 'PcId' };
/** Issued to one phone at pairing: 32 random bytes, base64url. The PC keeps only its sha256. */
export type DeviceToken = string & { __brand: 'DeviceToken' };

export const protocolVersion = 1;

/** What the QR code holds, as a `tonic://pair?…` URL so a plain camera app opens Tonic too. */
export type PairingOffer = {
  v: typeof protocolVersion;
  pcId: PcId;
  host: string;
  port: number;
  /** Single use; the PC forgets it at `expiresAt` (epoch ms). */
  code: string;
  expiresAt: number;
};

/** What the phone keeps after pairing. */
export type Pairing = {
  pcId: PcId;
  host: string;
  port: number;
  token: DeviceToken;
  pcName: string;
};

export type PairRequest = { code: string; deviceName: string };
export type PairResponse = { token: DeviceToken; pcId: PcId; pcName: string };
export type Hello = {
  pcId: PcId;
  pcName: string;
  protocol: typeof protocolVersion;
};

const offerPrefix = 'tonic://pair?';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const base64url = /^[\w-]+$/;
const hostname = /^[a-z0-9.-]+$/i;
const digits = /^\d{1,15}$/;

export const isPcId = (value: unknown): value is PcId =>
  typeof value === 'string' && uuid.test(value);

// every value is URL-safe by construction, so neither side encodes or decodes
export const pairingUrl = (offer: PairingOffer) =>
  `${offerPrefix}v=${offer.v}&pc=${offer.pcId}&host=${offer.host}&port=${offer.port}&code=${offer.code}&exp=${offer.expiresAt}`;

/** Null for anything that is not a current offer from this protocol version: malformed, another version, or expired. */
export function parsePairingOffer(
  url: string,
  now = Date.now(),
): PairingOffer | null {
  if (!url.startsWith(offerPrefix)) return null;
  const params = new Map(
    url
      .slice(offerPrefix.length)
      .split('&')
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1)] as const;
      }),
  );
  const pcId = params.get('pc');
  const host = params.get('host') ?? '';
  const port = params.get('port') ?? '';
  const code = params.get('code') ?? '';
  const exp = params.get('exp') ?? '';
  if (
    params.get('v') !== String(protocolVersion) ||
    !isPcId(pcId) ||
    !hostname.test(host) ||
    !digits.test(port) ||
    !base64url.test(code) ||
    !digits.test(exp)
  ) {
    return null;
  }
  const offer: PairingOffer = {
    v: protocolVersion,
    pcId,
    host,
    port: Number(port),
    code,
    expiresAt: Number(exp),
  };
  return offer.port >= 1 && offer.port <= 65535 && offer.expiresAt > now
    ? offer
    : null;
}

const isText = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0;

/** The PC's answer to POST /v1/pair, or null when it is not one. */
export function parsePairResponse(json: unknown): PairResponse | null {
  const { token, pcId, pcName } = (json ?? {}) as Record<string, unknown>;
  return typeof token === 'string' &&
    base64url.test(token) &&
    isPcId(pcId) &&
    isText(pcName)
    ? { token: token as DeviceToken, pcId, pcName }
    : null;
}

/** The PC's answer to GET /v1/hello, or null when it is not one this version speaks. */
export function parseHello(json: unknown): Hello | null {
  const { pcId, pcName, protocol } = (json ?? {}) as Record<string, unknown>;
  return isPcId(pcId) && isText(pcName) && protocol === protocolVersion
    ? { pcId, pcName, protocol }
    : null;
}

/** The phone's internal storage, in bytes, as it reports it. */
export type PhoneStorage = { freeBytes: number; totalBytes: number };

const isBytes = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0;

/** The body of POST /v1/storage, or null when it is not one: whole non-negative byte counts, free at most total. */
export function parsePhoneStorage(json: unknown): PhoneStorage | null {
  const { freeBytes, totalBytes } = (json ?? {}) as Record<string, unknown>;
  return isBytes(freeBytes) && isBytes(totalBytes) && freeBytes <= totalBytes
    ? { freeBytes, totalBytes }
    : null;
}
