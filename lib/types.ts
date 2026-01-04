/**
 * A test case targeting a known agent failure mode.
 */
export interface TestCase {
  /** Unique identifier for this case */
  id: string;
  /** Human-readable description of what this case tests */
  description: string;
  /** The prompt to send to the agent */
  prompt: string;
  /** Assertions to run against the response */
  assertions: Assertions;
  /** Optional notes for human review (not used in automated checks) */
  notes?: string;
}

export interface Assertions {
  /**
   * Phrases/patterns that MUST appear in a correct response.
   * Case-insensitive substring match unless wrapped in `/regex/`.
   */
  must_include?: string[];
  /**
   * Phrases/patterns that must NOT appear (common wrong claims).
   * Case-insensitive substring match unless wrapped in `/regex/`.
   */
  must_not_include?: string[];
  /**
   * If true, check that response doesn't reference non-existent Effection APIs.
   */
  check_api_hallucinations?: boolean;
}

export interface AssertionResult {
  passed: boolean;
  /** Which must_include items were missing */
  missing: string[];
  /** Which must_not_include items were found */
  forbidden_found: string[];
  /** Hallucinated API names found (if check_api_hallucinations is true) */
  hallucinated_apis: string[];
}

export interface CaseResult {
  case_id: string;
  description: string;
  condition: "control" | "treatment";
  model: string;
  assertion_result: AssertionResult;
  response_file?: string;
}

export interface EvalReport {
  generated_at: string;
  cases: CaseResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    by_model: Record<string, { control_pass: number; treatment_pass: number; total: number }>;
  };
}
