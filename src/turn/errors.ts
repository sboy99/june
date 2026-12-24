import { GuardDeniedError } from "@june/errors";

/** Gate 4 cut the reply: thrown by a reply guard to end the Turn. */
export class ReplyBlockedError extends GuardDeniedError {
  constructor(message: string) {
    super(message);
    this.name = "ReplyBlockedError";
  }
}
