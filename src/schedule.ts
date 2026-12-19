// Daily call timing in the parent's own time zone. Pure, unit-tested.

export function localClock(now: number, tz: string): { day: string; minutes: number } {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: tz,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(now));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
  };
}

/** Due if the local time is within 20 minutes after the chosen time (cron runs every 10). */
export function isDue(callTime: string, local: { minutes: number }): boolean {
  const [h, m] = callTime.split(":").map(Number);
  const at = (h ?? 0) * 60 + (m ?? 0);
  const diff = (local.minutes - at + 1440) % 1440;
  return diff < 20;
}
