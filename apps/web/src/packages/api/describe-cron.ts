const pad = (value: string) => value.padStart(2, "0");

/** A cron expression in words, or itself when there are no short words for it. */
export function describeCron(expression: string): string {
  const [minute = "", hour = "", day, month, weekday] = expression.trim().split(/\s+/);
  const everyDate = day === "*" && month === "*";
  const everyDay = everyDate && weekday === "*";
  if (everyDay && hour === "*" && minute === "*") return "every minute";
  if (everyDay && hour === "*" && minute.startsWith("*/")) return `every ${minute.slice(2)} min`;
  if (!/^\d+$/.test(minute)) return expression;
  if (everyDay && hour === "*") return `hourly at :${pad(minute)}`;
  if (everyDay && hour.startsWith("*/")) return `every ${hour.slice(2)}h at :${pad(minute)}`;
  if (!/^\d+$/.test(hour) || !everyDate) return expression;
  const at = `${pad(hour)}:${pad(minute)}`;
  if (weekday === "*") return `daily at ${at}`;
  if (weekday === "1-5") return `weekdays at ${at}`;
  return expression;
}
