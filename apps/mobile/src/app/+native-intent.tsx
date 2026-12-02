/** A pairing QR code read by the system camera opens tonic://pair?…; the settings screen pairs with it. */
export function redirectSystemPath({ path }: { path: string }) {
  return path.startsWith('tonic://pair?')
    ? `/settings?offer=${encodeURIComponent(path)}`
    : path;
}
