export function money(value: number, digits = 2): string {
  return new Intl.NumberFormat("hu-HU", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function number(value: number, digits = 4): string {
  return new Intl.NumberFormat("hu-HU", {
    maximumFractionDigits: digits,
  }).format(value);
}

export function dateTime(timestamp: number): string {
  return new Intl.DateTimeFormat("hu-HU", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(timestamp);
}

export function signedMoney(value: number): string {
  return `${value >= 0 ? "+" : ""}${money(value)}`;
}

export function duration(milliseconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(milliseconds / 1_000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor(totalSeconds % 86_400 / 3_600);
  const minutes = Math.floor(totalSeconds % 3_600 / 60);
  const seconds = totalSeconds % 60;
  return [days ? `${days}n` : "", `${hours}ó`, `${minutes}p`, `${seconds}mp`]
    .filter(Boolean)
    .join(" ");
}

export function currency(value: number, code: "EUR" | "HUF"): string {
  return new Intl.NumberFormat("hu-HU", {
    style: "currency",
    currency: code,
    maximumFractionDigits: code === "HUF" ? 0 : 2,
  }).format(value);
}
