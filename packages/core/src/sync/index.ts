// The PC <-> phone protocol. Every route is under /v1 and needs `Authorization: Bearer <DeviceToken>`,
// except POST /v1/pair and GET /v1/hello. POST /v1/storage takes the phone's PhoneStorage. Later routes: GET /v1/changes?since=<Seq> (PR-12), GET /v1/files/:trackId (PR-12),
// POST /v1/plays (PR-17). The phone imports this as @tonic/core/sync, so it must not import the DB schema.
import * as v from 'valibot';

import { parseOrNull } from '../valid.ts';

/** One per PC install, a UUID. Tells the phone it reached the PC it paired with, not another one. */
export type PcId = string & { __brand: 'PcId' };
/** Issued to one phone at pairing: 32 random bytes, base64url. The PC keeps only its sha256. */
export type DeviceToken = string & { __brand: 'DeviceToken' };

export const protocolVersion = 1;

const offerPrefix = 'tonic://pair?';
const base64url = v.pipe(v.string(), v.regex(/^[\w-]+$/));
const text = v.pipe(v.string(), v.nonEmpty());
const digits = v.pipe(v.string(), v.regex(/^\d{1,15}$/), v.transform(Number));

export const pcId = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
  v.transform((id) => id as PcId),
);
export const isPcId = (value: unknown): value is PcId => v.is(pcId, value);

/** The name the PC answers to over mDNS, so the phone finds it after its IP address changed. */
export const pcHost = (id: PcId) => `tonic-${id}.local`;

/**
 * What the QR code holds, as a `tonic://pair?…` URL so a plain camera app opens Tonic too. The schema reads
 * the URL's parameters; the code is single use, and the PC forgets it at `expiresAt` (epoch ms).
 */
export const pairingOffer = v.pipe(
  v.object({
    v: v.pipe(
      v.literal(String(protocolVersion)),
      v.transform(() => protocolVersion),
    ),
    pc: pcId,
    host: v.pipe(v.string(), v.regex(/^[a-z0-9.-]+$/i)),
    port: v.pipe(digits, v.minValue(1), v.maxValue(65535)),
    code: base64url,
    exp: digits,
  }),
  v.transform(({ pc, exp, ...offer }) => ({
    ...offer,
    pcId: pc,
    expiresAt: exp,
  })),
);
export type PairingOffer = v.InferOutput<typeof pairingOffer>;

/** What the phone keeps after pairing. */
export type Pairing = {
  pcId: PcId;
  host: string;
  port: number;
  token: DeviceToken;
  pcName: string;
};

export const pairRequest = v.object({
  code: v.string(),
  deviceName: v.string(),
});
export type PairRequest = v.InferOutput<typeof pairRequest>;

export const pairResponse = v.object({
  token: v.pipe(
    base64url,
    v.transform((token) => token as DeviceToken),
  ),
  pcId,
  pcName: text,
});
export type PairResponse = v.InferOutput<typeof pairResponse>;

/** GET /v1/hello?nonce=…: a fresh random value, so an old answer cannot be played back. */
export const helloQuery = v.object({
  nonce: v.pipe(v.string(), v.regex(/^[\w-]{16,64}$/)),
});

/**
 * How the phone knows its PC before it sends the token: any machine can take the PC's address or mDNS name, but
 * only the PC holds the token's hash. One proof per paired phone, the sha256 (hex) of `proofInput`.
 */
export const hello = v.object({
  protocol: v.literal(protocolVersion),
  proofs: v.array(v.string()),
});
/** `tokenHash` is the token's sha256 in hex. */
export const proofInput = (nonce: string, tokenHash: string) =>
  `${nonce}.${tokenHash}`;
export type Hello = v.InferOutput<typeof hello>;

// every value is URL-safe by construction, so neither side encodes or decodes
export const pairingUrl = (offer: PairingOffer) =>
  `${offerPrefix}v=${offer.v}&pc=${offer.pcId}&host=${offer.host}&port=${offer.port}&code=${offer.code}&exp=${offer.expiresAt}`;

/** Null for anything that is not a current offer from this protocol version: malformed, another version, or expired. */
export function parsePairingOffer(
  url: string,
  now = Date.now(),
): PairingOffer | null {
  if (!url.startsWith(offerPrefix)) return null;
  const params = Object.fromEntries(
    url
      .slice(offerPrefix.length)
      .split('&')
      .map((pair) => {
        const at = pair.indexOf('=');
        return [pair.slice(0, at), pair.slice(at + 1)];
      }),
  );
  const offer = parseOrNull(pairingOffer, params);
  return offer && offer.expiresAt > now ? offer : null;
}

/** The PC's answer to POST /v1/pair, or null when it is not one. */
export const parsePairResponse = (json: unknown) =>
  parseOrNull(pairResponse, json);

/** The PC's answer to GET /v1/hello, or null when it is not one this version speaks. */
export const parseHello = (json: unknown) => parseOrNull(hello, json);

/** The body of POST /v1/storage, in bytes as the phone reports them: whole and non-negative, free at most total. */
export const phoneStorage = v.pipe(
  v.object({
    freeBytes: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
    totalBytes: v.pipe(v.number(), v.safeInteger(), v.minValue(0)),
  }),
  v.check(({ freeBytes, totalBytes }) => freeBytes <= totalBytes),
);
export type PhoneStorage = v.InferOutput<typeof phoneStorage>;

/** The body of POST /v1/storage, or null when it is not one. */
export const parsePhoneStorage = (json: unknown) =>
  parseOrNull(phoneStorage, json);
