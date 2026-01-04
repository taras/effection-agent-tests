import type { Assertions, AssertionResult } from "./types.ts";
import { findHallucinatedApis } from "./allowlist.ts";

/**
 * Run assertions against an agent response.
 */
export function runAssertions(
  response: string,
  assertions: Assertions
): AssertionResult {
  const missing: string[] = [];
  const forbidden_found: string[] = [];
  let hallucinated_apis: string[] = [];

  // Normalize response for case-insensitive matching
  const responseLower = response.toLowerCase();

  // Check must_include
  for (const pattern of assertions.must_include ?? []) {
    if (!matchesPattern(response, responseLower, pattern)) {
      missing.push(pattern);
    }
  }

  // Check must_not_include
  for (const pattern of assertions.must_not_include ?? []) {
    if (matchesPattern(response, responseLower, pattern)) {
      forbidden_found.push(pattern);
    }
  }

  // Check for hallucinated APIs
  if (assertions.check_api_hallucinations) {
    hallucinated_apis = findHallucinatedApis(response);
  }

  const passed =
    missing.length === 0 &&
    forbidden_found.length === 0 &&
    hallucinated_apis.length === 0;

  return { passed, missing, forbidden_found, hallucinated_apis };
}

/**
 * Match a pattern against text.
 * If pattern is wrapped in `/.../ ` or `/... /i`, treat as regex.
 * Otherwise, case-insensitive substring match.
 */
function matchesPattern(
  original: string,
  lowerCased: string,
  pattern: string
): boolean {
  // Check if it's a regex pattern
  const regexMatch = pattern.match(/^\/(.+)\/([gimsuy]*)$/);
  if (regexMatch) {
    const [, regexBody, flags] = regexMatch;
    try {
      const regex = new RegExp(regexBody, flags || "i");
      return regex.test(original);
    } catch {
      // Invalid regex, fall back to substring
      console.warn(`Invalid regex pattern: ${pattern}`);
    }
  }

  // Case-insensitive substring match
  return lowerCased.includes(pattern.toLowerCase());
}

/**
 * Format assertion result as human-readable string.
 */
export function formatAssertionResult(result: AssertionResult): string {
  if (result.passed) {
    return "✅ PASSED";
  }

  const lines: string[] = ["❌ FAILED"];

  if (result.missing.length > 0) {
    lines.push("  Missing required:");
    for (const m of result.missing) {
      lines.push(`    - "${m}"`);
    }
  }

  if (result.forbidden_found.length > 0) {
    lines.push("  Found forbidden:");
    for (const f of result.forbidden_found) {
      lines.push(`    - "${f}"`);
    }
  }

  if (result.hallucinated_apis.length > 0) {
    lines.push("  Hallucinated APIs:");
    for (const h of result.hallucinated_apis) {
      lines.push(`    - \`${h}\``);
    }
  }

  return lines.join("\n");
}
