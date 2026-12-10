import type { IClock, IIdGenerator } from "@june/core";

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const RANDOM_BITS = 80n;
const RANDOM_BYTES = 10;
const ULID_LENGTH = 26;
const BITS_PER_CHAR = 5n;
const CHAR_MASK = 31n;
const TRACE_HEX_LENGTH = 32;

/**
 * ULIDs: 48 bits of millisecond time, then 80 random bits, in Crockford base32.
 * Within one millisecond (or if the clock steps back) the previous value is incremented,
 * so ids always sort in creation order.
 */
export class UlidGenerator implements IIdGenerator {
  private last = -1n;

  constructor(private readonly clock: IClock) {}

  public next(): string {
    return encode(this.nextValue());
  }

  public nextTraceId(): string {
    return this.nextValue().toString(16).padStart(TRACE_HEX_LENGTH, "0");
  }

  private nextValue(): bigint {
    const timeMs = BigInt(this.clock.now().getTime());
    const fresh = (timeMs << RANDOM_BITS) | randomBits();
    this.last = fresh > this.last ? fresh : this.last + 1n;
    return this.last;
  }
}

function randomBits(): bigint {
  const bytes = crypto.getRandomValues(new Uint8Array(RANDOM_BYTES));
  return bytes.reduce((acc, byte) => (acc << 8n) | BigInt(byte), 0n);
}

function encode(value: bigint): string {
  let out = "";
  for (let i = 0; i < ULID_LENGTH; i++) {
    out = CROCKFORD[Number(value & CHAR_MASK)] + out;
    value >>= BITS_PER_CHAR;
  }
  return out;
}
