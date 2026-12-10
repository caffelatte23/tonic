import { parseOrThrow } from '@tonic/core';
import * as v from 'valibot';

import type { AudioOutputView } from '../../preload/bridge.ts';

const deviceList = v.array(
  v.object({ name: v.string(), description: v.string() }),
);

export function audioOutputFor(
  preferred: string,
  data: unknown,
): AudioOutputView {
  const devices = parseOrThrow(deviceList, data).filter((device) =>
    device.name.startsWith('wasapi/'),
  );
  return {
    selected: preferred,
    active: devices.some((device) => device.name === preferred)
      ? preferred
      : 'auto',
    devices,
  };
}
