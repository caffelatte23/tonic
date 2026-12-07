/** When something happened: month, day and time. */
export const dateTime = new Intl.DateTimeFormat('ja', {
  month: 'long',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});
