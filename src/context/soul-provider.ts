export type SoulReader = (path: string) => Promise<string>;

/** Holds the Soul text, loaded once at startup. */
export class SoulProvider {
  private constructor(readonly text: string) {}

  /** Fails fast, naming the file, when it is missing, unreadable or empty. */
  public static async load(path: string, read: SoulReader): Promise<SoulProvider> {
    let raw: string;
    try {
      raw = await read(path);
    } catch {
      throw new Error(`Soul file could not be read: ${path}`);
    }
    const text = raw.trim();
    if (text === "") throw new Error(`Soul file is empty: ${path}`);
    return new SoulProvider(text);
  }
}
