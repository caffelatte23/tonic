/** A pairing QR code read by the system camera opens tonic://pair?…; the pairing screen pairs with it. */
export function redirectSystemPath({ path }: { path: string }) {
  return path.startsWith('tonic://pair?')
    ? `/pair?offer=${encodeURIComponent(path)}`
    : path;
}
