// Marks the async work of one visitor request (public read-only view).
//
// `publicGet()` runs a visitor's handler inside `runAsVisitor()`. Code further
// down asks `isVisitorContext()` and refuses anything with a side effect: the
// Prisma client refuses writes, the Garmin and Anthropic clients refuse to
// start. This is the backstop for a read path that writes by accident, today
// or after a later change. The routes themselves already skip their writes
// for visitors.
import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage<{ visitor: true }>();

export function runAsVisitor<T>(fn: () => Promise<T>): Promise<T> {
  return storage.run({ visitor: true }, fn);
}

export function isVisitorContext(): boolean {
  return storage.getStore()?.visitor === true;
}

export class ReadOnlyViolationError extends Error {
  constructor(what: string) {
    super(`${what} is not allowed in the public read-only view`);
    this.name = "ReadOnlyViolationError";
  }
}

export function assertNotVisitor(what: string): void {
  if (isVisitorContext()) throw new ReadOnlyViolationError(what);
}
