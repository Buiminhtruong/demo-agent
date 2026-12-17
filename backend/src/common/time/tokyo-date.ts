/** DATE column (Prisma returns midnight UTC) → 'YYYY-MM-DD'. */
export function toYmd(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Today's date in Japan time, as 'YYYY-MM-DD'. */
export function tokyoToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** A user's lock date takes effect from the start of that day in Japan time (today or earlier → true). */
export function isLockDateReached(lockDate: Date | null, now: Date = new Date()): boolean {
  return lockDate !== null && toYmd(lockDate) <= tokyoToday(now);
}
