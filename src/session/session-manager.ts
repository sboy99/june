import {
  type Channel,
  type IClock,
  type IIdGenerator,
  type IMessageRepository,
  type ISessionRepository,
  type Message,
  type MessageKind,
  type NewJob,
  type Redaction,
  selectHistoryWindow,
  type Session,
} from "@june/core";

/** Unknown id and another user's id are deliberately indistinguishable. */
export class SessionNotFound extends Error {
  constructor() {
    super("session not found");
    this.name = "SessionNotFound";
  }
}

export interface NewMessage {
  readonly content: string;
  readonly redactions: readonly Redaction[];
  readonly traceId: string;
  readonly partial?: boolean;
  /** Defaults to `chat`. */
  readonly kind?: MessageKind;
}

/** Creates Sessions and records their messages, always scoped to a user. */
export class SessionManager {
  constructor(
    private readonly sessions: ISessionRepository,
    private readonly messages: IMessageRepository,
    private readonly ids: IIdGenerator,
    private readonly clock: IClock,
  ) {}

  public async create(userId: string, channel: Channel): Promise<Session> {
    const session: Session = {
      id: this.ids.next(),
      userId,
      channel,
      createdAt: this.clock.now().toISOString(),
    };
    await this.sessions.insert(session);
    return session;
  }

  public async get(userId: string, sessionId: string): Promise<Session> {
    const session = await this.sessions.findById(userId, sessionId);
    if (!session) throw new SessionNotFound();
    return session;
  }

  /** The conversation oldest first; with a token budget, only the newest whole Turns that fit. */
  public async history(
    userId: string,
    sessionId: string,
    budgetTokens?: number,
  ): Promise<readonly Message[]> {
    await this.get(userId, sessionId);
    const all = await this.messages.listBySession(userId, sessionId);
    return budgetTokens === undefined ? all : selectHistoryWindow(all, budgetTokens);
  }

  public appendUser(userId: string, sessionId: string, message: NewMessage): Promise<Message> {
    return this.append(userId, sessionId, "user", message);
  }

  /** With `job`, the reply and the job commit in one transaction (ADR-0005). */
  public appendAssistant(
    userId: string,
    sessionId: string,
    message: NewMessage,
    job?: NewJob | readonly NewJob[],
  ): Promise<Message> {
    return this.append(userId, sessionId, "assistant", message, job);
  }

  private async append(
    userId: string,
    sessionId: string,
    role: Message["role"],
    input: NewMessage,
    job?: NewJob | readonly NewJob[],
  ): Promise<Message> {
    await this.get(userId, sessionId);
    const message: Message = {
      id: this.ids.next(),
      sessionId,
      userId,
      role,
      kind: input.kind ?? "chat",
      content: input.content,
      redactions: input.redactions,
      partial: input.partial ?? false,
      traceId: input.traceId,
      createdAt: this.clock.now().toISOString(),
    };
    await this.messages.insert(message, job);
    return message;
  }
}
