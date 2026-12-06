// one unit on the whole screen, Explorer's: its "1.0 GB" is 1024^3 bytes (Android's settings use 10^9)
const gb = 1024 ** 3;
const mb = 1024 ** 2;

/** A size as Explorer shows it: GB with one decimal from 1 GB up, MB below. */
export const bytes = (n: number) =>
  n >= gb ? `${(n / gb).toFixed(1)} GB` : `${(n / mb).toFixed(1)} MB`;
