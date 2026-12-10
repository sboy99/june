export const log = (line: string): void => void process.stderr.write(`${line}\n`);

/** Logs `label` with the count when a sweep did something. */
export const logCount = (label: string, count: number): void => {
  if (count > 0) log(`${label} ${count}`);
};
