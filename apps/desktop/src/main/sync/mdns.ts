import { createSocket } from 'node:dgram';

import multicastDns from 'multicast-dns';

/** This PC's address on the interface that reaches `peer`. */
export function addressFacing(peer: string) {
  const socket = createSocket('udp4');
  return new Promise<string>((resolve, reject) => {
    socket.once('error', reject);
    // connecting a UDP socket sends nothing; the OS only picks the outgoing interface
    socket.connect(53, peer, () => resolve(socket.address().address));
  }).finally(() => socket.close());
}

/**
 * Answers mDNS lookups of `name` with the address this PC has now. Windows answers for its own host name, but
 * only to port 5353, and Android's resolver listens on the port it asked from.
 */
export function answerName(name: string) {
  const mdns = multicastDns();
  // without it the phone still finds the PC at the address it paired with
  mdns.on('error', (error) => console.error('[sync] no mDNS', error));
  mdns.on('query', ({ id, questions }, from) => {
    const asked = questions.filter(
      (q) =>
        (q.type === 'A' || q.type === 'AAAA') && q.name.toLowerCase() === name,
    );
    if (asked.length === 0) return;
    addressFacing(from.address).then(
      (data) =>
        mdns.respond(
          {
            id,
            questions: asked,
            // an empty answer says there is no IPv6 address; without it Android's lookup took 0.5 s longer
            answers: asked.some((q) => q.type === 'A')
              ? [{ name, type: 'A', ttl: 10, data }]
              : [],
          },
          from,
        ),
      (error: unknown) => console.error('[sync] mDNS answer', error),
    );
  });
}
