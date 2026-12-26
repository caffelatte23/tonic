import { join } from 'node:path';

// Keep the original development profile even when Electron uses the product name.
export function userDataPath(appData: string, override?: string) {
  return override || join(appData, '@tonic', 'desktop');
}
