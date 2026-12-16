import { requireNativeModule } from 'expo';

import { createPhoneCovers } from '@/library/phone-covers';

const moduleForMusic = () =>
  requireNativeModule<{
    cover(key: string): Promise<string | null>;
    clearCovers(): Promise<void>;
  }>('PhoneMusic');

export const phoneCovers = createPhoneCovers(async (key) =>
  moduleForMusic().cover(key),
);

export function clearPhoneCovers() {
  phoneCovers.reset();
  void moduleForMusic()
    .clearCovers()
    .catch(() => console.warn('[library] could not clear phone covers'));
}
