import { type IApiTokenRepository, type IClock, type IIdGenerator, sha256Hex } from "@june/core";
import { ConfigError } from "@june/errors";

const TOKEN_PREFIX = "june_";
const TOKEN_BYTES = 32;
const BEARER = /^Bearer\s+(\S+)$/;

export type AuthMode = "open" | "token";
export type AuthResult = { readonly ok: true; readonly userId: string } | { readonly ok: false };

function base64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64url");
}

/** Bearer-token auth over the hashed `api_tokens` table. Plaintext tokens exist only in the return of `create`. */
export class TokenAuth {
  constructor(
    private readonly tokens: IApiTokenRepository,
    private readonly ids: IIdGenerator,
    private readonly clock: IClock,
  ) {}

  /** Mints a token for `userId`. The plaintext is returned once; only its SHA-256 hash is stored. */
  public async create(userId: string): Promise<{ readonly id: string; readonly token: string }> {
    const token = `${TOKEN_PREFIX}${base64Url(crypto.getRandomValues(new Uint8Array(TOKEN_BYTES)))}`;
    const id = this.ids.next();
    await this.tokens.insert({
      id,
      userId,
      tokenHash: await sha256Hex(token),
      createdAt: this.clock.now().toISOString(),
    });
    return { id, token };
  }

  public revoke(id: string): Promise<boolean> {
    return this.tokens.revoke(id, this.clock.now().toISOString());
  }

  /** `open` until the first token exists, then `token`: every route but health needs one. */
  public async mode(): Promise<AuthMode> {
    return (await this.tokens.countActive()) === 0 ? "open" : "token";
  }

  /** Checks an `Authorization` header value. */
  public async authenticate(header: string | undefined): Promise<AuthResult> {
    const presented = header?.match(BEARER)?.[1];
    if (!presented) return { ok: false };
    const found = await this.tokens.findActiveByHash(await sha256Hex(presented));
    return found ? { ok: true, userId: found.userId } : { ok: false };
  }
}

const LOOPBACK_V4 = /^127(\.\d{1,3}){3}$/;

/** True for 127.0.0.0/8, ::1 and localhost. */
export function isLoopbackHost(host: string): boolean {
  return LOOPBACK_V4.test(host) || host === "::1" || host === "[::1]" || host === "localhost";
}

/** Startup check: a non-loopback `HOST` with no token refuses to start. Returns the mode the API starts in. */
export async function assertAuthPosture(auth: TokenAuth, host: string): Promise<AuthMode> {
  const mode = await auth.mode();
  if (mode === "open" && !isLoopbackHost(host)) {
    throw new ConfigError(
      "Invalid configuration: HOST is not loopback and no API token exists; run `june token create`",
      {
        variables: ["HOST"],
      },
    );
  }
  return mode;
}
