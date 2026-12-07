export const clock = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

/** How long a list of songs plays: m:ss under an hour, then hours and minutes. */
export const playTime = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  return minutes < 60
    ? clock(ms)
    : `${Math.floor(minutes / 60)} 時間 ${minutes % 60} 分`;
};
