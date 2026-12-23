/** The schedule a sentence asks for, as the prototype reads it. */

const DEFAULT_HOUR = 7;

function clockTime(text: string) {
  const at = text.match(/at (\d{1,2})(?::(\d{2}))? ?(am|pm)?/);
  if (!at) return { given: false, hour: DEFAULT_HOUR, minute: 0 };
  const [, hours, minutes = 0, half] = at;
  const hour = Number(hours) % 24;
  const shift = half === "pm" && hour < 12 ? 12 : half === "am" && hour === 12 ? -12 : 0;
  return { given: true, hour: hour + shift, minute: Number(minutes) };
}

/** `text` is lower case. */
export function cronOf(text: string): string {
  const minutes = text.match(/every (\d+) ?(min|minute|minutes|m)\b/)?.[1];
  if (minutes) return `*/${minutes} * * * *`;
  const hours = text.match(/every (\d+) ?(h|hr|hour|hours)\b/)?.[1];
  if (hours) return `0 */${hours} * * *`;
  const { given, hour, minute } = clockTime(text);
  if (/weekday/.test(text)) return `${minute} ${hour} * * 1-5`;
  if (/hourly|every hour/.test(text)) return "0 * * * *";
  if (/every minute/.test(text)) return "* * * * *";
  if (/morning/.test(text) && !given) return "0 7 * * *";
  if (/night|evening/.test(text) && !given) return "0 21 * * *";
  if (/daily|every day|each day|at \d/.test(text)) return `${minute} ${hour} * * *`;
  return "*/30 * * * *";
}

const TIMING =
  /\b(every \d+ ?\w+|every (day|hour|minute|morning|night|evening)|each day|daily|hourly|on weekdays|weekdays|at \d{1,2}(:\d{2})? ?(am|pm)?|remind me to|remind me|schedule|please)\b/gi;

/** The message without the words that only say when. */
export function taskOf(message: string): string {
  const task = message
    .replace(TIMING, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[,.\s]+|[,.\s]+$/g, "");
  return task || "Check in";
}
