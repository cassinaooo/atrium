export function fmtListen(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 1) return "under a minute";
  if (m < 60) return `${m} min listen`;
  const h = Math.floor(m / 60);
  return `${h}h ${m % 60}m listen`;
}

export function fmtListenShort(sec: number): string {
  const m = Math.round(sec / 60);
  if (m < 1) return "< 1 min";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function fmtAgo(ms: number, nowMs = 1_750_000_100_000): string {
  const d = nowMs - ms;
  const min = Math.round(d / 60000);
  if (min < 60) return `${Math.max(1, min)} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 7) return `${day}d ago`;
  return `${Math.round(day / 7)}w ago`;
}

export const initial = (name: string) => (name.trim()[0] || "?").toUpperCase();
