/**
 * Allowlist of valid Effection v4 public API names.
 * Used to detect hallucinated APIs in agent responses.
 *
 * Generated from lib/mod.ts exports + types.ts public interfaces.
 */
export const EFFECTION_API_ALLOWLIST = new Set([
  // Entry points
  "main",
  "run",
  "createScope",
  "useScope",
  "exit",

  // Core operations
  "spawn",
  "call",
  "action",
  "resource",
  "scoped",
  "ensure",
  "race",
  "all",
  "lift",
  "until",

  // Timing
  "sleep",
  "interval",
  "suspend",

  // Events
  "on",
  "once",

  // Streams / Subscriptions
  "each",
  "subscribe",
  "stream",

  // Channel / Signal / Queue
  "createChannel",
  "createSignal",
  "createQueue",
  "Channel",
  "Signal",
  "Queue",

  // Context
  "createContext",
  "Context",

  // Interop
  "useAbortSignal",
  "withResolvers",

  // Types (commonly referenced)
  "Operation",
  "Future",
  "Task",
  "Scope",
  "Stream",
  "Subscription",
  "Callable",
  "Provide",
  "Yielded",
  "WithResolvers",

  // Internal but exported (agents shouldn't use, but shouldn't flag as hallucinated)
  "Result",
  "Ok",
  "Err",
  "global",
]);

/**
 * Patterns that look like Effection API references but aren't in the allowlist.
 * We look for backtick-quoted identifiers that look like function/type names.
 */
export function findHallucinatedApis(text: string): string[] {
  // Match backtick-quoted identifiers: `someName` or `someName()`
  const codeRefs = text.matchAll(/`([A-Za-z_$][\w$]*(?:\(\))?)`/g);
  const hallucinated: string[] = [];

  for (const match of codeRefs) {
    const name = match[1].replace(/\(\)$/, ""); // strip trailing ()
    // Skip common JS/TS built-ins and keywords
    if (isBuiltinOrKeyword(name)) continue;
    // Skip if it's in the allowlist
    if (EFFECTION_API_ALLOWLIST.has(name)) continue;
    // Skip lowercase single words that are likely prose
    if (name.length <= 3 && name === name.toLowerCase()) continue;
    // Skip common method names that aren't top-level APIs
    if (COMMON_METHOD_NAMES.has(name)) continue;

    hallucinated.push(name);
  }

  return [...new Set(hallucinated)];
}

const COMMON_METHOD_NAMES = new Set([
  // Common methods on Effection types
  "next",
  "send",
  "close",
  "add",
  "halt",
  "get",
  "set",
  "delete",
  "expect",
  "with",
  "hasOwn",
  "then",
  "catch",
  "finally",
  // Iterator protocol
  "Symbol",
  "iterator",
  // Common JS
  "resolve",
  "reject",
  "value",
  "done",
  "ok",
  "error",
  "provide",
]);

function isBuiltinOrKeyword(name: string): boolean {
  const builtins = new Set([
    // JS globals
    "Promise",
    "async",
    "await",
    "yield",
    "function",
    "return",
    "const",
    "let",
    "var",
    "if",
    "else",
    "for",
    "while",
    "try",
    "catch",
    "finally",
    "throw",
    "new",
    "this",
    "true",
    "false",
    "null",
    "undefined",
    "void",
    "typeof",
    "instanceof",
    "Error",
    "console",
    "setTimeout",
    "setInterval",
    "clearTimeout",
    "clearInterval",
    "fetch",
    "AbortSignal",
    "AbortController",
    "EventTarget",
    "Event",
    "Array",
    "Object",
    "Map",
    "Set",
    "String",
    "Number",
    "Boolean",
    "Symbol",
    "Iterator",
    "AsyncIterator",
    "AsyncIterable",
    "IteratorResult",
    "Generator",
    "GeneratorFunction",
    "process",
    "Deno",
  ]);
  return builtins.has(name);
}
