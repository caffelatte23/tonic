// Android's settings unit, so the phone's numbers read the same on both screens: 1 GB is 10^9 bytes
const gb = 1e9;
const mb = 1e6;

/** A size as the phone's storage settings show it: GB with one decimal from 1 GB up, MB below. */
export const bytes = (n: number) =>
  // 999.96 MB would round to "1000.0 MB": from there on it reads as GB
  n >= gb - 5e4 ? `${(n / gb).toFixed(1)} GB` : `${(n / mb).toFixed(1)} MB`;
