import { composeGreeting } from "./lib/impl.ts";

export function greet(name: string): string {
  return composeGreeting(name);
}
