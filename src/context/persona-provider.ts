export type PersonaReader = (path: string) => Promise<string>;

/** Holds the Persona text, loaded once at startup. */
export class PersonaProvider {
  private constructor(readonly text: string) {}

  /** Fails fast, naming the file, when it is missing, unreadable or empty. */
  static async load(path: string, read: PersonaReader): Promise<PersonaProvider> {
    let raw: string;
    try {
      raw = await read(path);
    } catch {
      throw new Error(`Persona file could not be read: ${path}`);
    }
    const text = raw.trim();
    if (text === "") throw new Error(`Persona file is empty: ${path}`);
    return new PersonaProvider(text);
  }
}
