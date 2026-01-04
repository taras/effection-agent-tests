/**
 * Agent contract evaluation runner.
 *
 * Usage:
 *   deno task agent:eval                      # Evaluate all transcripts in agent-tests/report/
 *   deno task agent:eval --case spawn-semantics  # Evaluate a specific case
 *   deno task agent:eval --list               # List all test cases
 *   deno task agent:eval --prompts            # Print prompts for manual testing
 *
 * For Cursor-based testing:
 *   1. Run `deno task agent:eval --prompts` to get the prompts
 *   2. Run each prompt in Cursor (control: no AGENTS.md, treatment: with AGENTS.md)
 *   3. Save responses to agent-tests/report/<model>/<case-id>/{control,treatment}.md
 *   4. Run `deno task agent:eval` to score
 */

import { parseArgs } from "@std/cli/parse-args";
import { walk } from "@std/fs/walk";
import { join, basename } from "@std/path";
import type { TestCase, CaseResult, EvalReport } from "./types.ts";
import { runAssertions, formatAssertionResult } from "./assertions.ts";

const CASES_DIR = "agent-tests/cases";
const REPORT_DIR = "agent-tests/report";

async function loadCases(): Promise<TestCase[]> {
  const cases: TestCase[] = [];
  for await (const entry of walk(CASES_DIR, { exts: [".json"] })) {
    if (entry.isFile) {
      const content = await Deno.readTextFile(entry.path);
      cases.push(JSON.parse(content));
    }
  }
  return cases.sort((a, b) => a.id.localeCompare(b.id));
}

async function loadTranscripts(): Promise<
  Array<{ model: string; case_id: string; condition: "control" | "treatment"; content: string; path: string }>
> {
  const transcripts: Array<{
    model: string;
    case_id: string;
    condition: "control" | "treatment";
    content: string;
    path: string;
  }> = [];

  try {
    for await (const entry of walk(REPORT_DIR, { exts: [".md"] })) {
      if (!entry.isFile) continue;

      const filename = basename(entry.path);
      if (filename !== "control.md" && filename !== "treatment.md") continue;

      const condition = filename.replace(".md", "") as "control" | "treatment";
      const pathParts = entry.path.split("/");
      // Expected structure: agent-tests/report/<model>/<case-id>/{control,treatment}.md
      const case_id = pathParts[pathParts.length - 2];
      const model = pathParts[pathParts.length - 3];

      const content = await Deno.readTextFile(entry.path);
      transcripts.push({ model, case_id, condition, content, path: entry.path });
    }
  } catch (e) {
    if (!(e instanceof Deno.errors.NotFound)) throw e;
  }

  return transcripts;
}

function printPrompts(cases: TestCase[]): void {
  console.log("# Agent Contract Test Prompts\n");
  console.log("Run each prompt twice per model:");
  console.log("  - **Control**: Fresh chat, no mention of AGENTS.md");
  console.log("  - **Treatment**: First say 'Read AGENTS.md and follow it strictly', then ask\n");
  console.log("Save responses to: `agent-tests/report/<model>/<case-id>/{control,treatment}.md`\n");
  console.log("---\n");

  for (const c of cases) {
    console.log(`## ${c.id}\n`);
    console.log(`**Description**: ${c.description}\n`);
    console.log(`**Prompt**:\n\n> ${c.prompt}\n`);
    if (c.notes) {
      console.log(`**Notes**: ${c.notes}\n`);
    }
    console.log("---\n");
  }
}

function listCases(cases: TestCase[]): void {
  console.log("Available test cases:\n");
  for (const c of cases) {
    console.log(`  ${c.id.padEnd(30)} ${c.description}`);
  }
}

async function evaluate(cases: TestCase[], filterCase?: string): Promise<EvalReport> {
  const transcripts = await loadTranscripts();
  const results: CaseResult[] = [];

  const caseMap = new Map(cases.map((c) => [c.id, c]));

  for (const t of transcripts) {
    if (filterCase && t.case_id !== filterCase) continue;

    const testCase = caseMap.get(t.case_id);
    if (!testCase) {
      console.warn(`Warning: No test case found for transcript ${t.path}`);
      continue;
    }

    const assertion_result = runAssertions(t.content, testCase.assertions);

    results.push({
      case_id: t.case_id,
      description: testCase.description,
      condition: t.condition,
      model: t.model,
      assertion_result,
      response_file: t.path,
    });
  }

  // Build summary
  const byModel: Record<string, { control_pass: number; treatment_pass: number; total: number }> = {};

  for (const r of results) {
    if (!byModel[r.model]) {
      byModel[r.model] = { control_pass: 0, treatment_pass: 0, total: 0 };
    }
    byModel[r.model].total++;
    if (r.assertion_result.passed) {
      if (r.condition === "control") byModel[r.model].control_pass++;
      else byModel[r.model].treatment_pass++;
    }
  }

  return {
    generated_at: new Date().toISOString(),
    cases: results,
    summary: {
      total: results.length,
      passed: results.filter((r) => r.assertion_result.passed).length,
      failed: results.filter((r) => !r.assertion_result.passed).length,
      by_model: byModel,
    },
  };
}

function printReport(report: EvalReport): void {
  console.log("\n# Agent Contract Evaluation Report\n");
  console.log(`Generated: ${report.generated_at}\n`);

  if (report.cases.length === 0) {
    console.log("No transcripts found in agent-tests/report/\n");
    console.log("To get started:");
    console.log("  1. Run `deno task agent:eval --prompts` to see the prompts");
    console.log("  2. Test each prompt in Cursor with your target models");
    console.log("  3. Save responses to agent-tests/report/<model>/<case-id>/{control,treatment}.md");
    console.log("  4. Run `deno task agent:eval` again\n");
    return;
  }

  // Summary
  console.log("## Summary\n");
  console.log(`Total evaluations: ${report.summary.total}`);
  console.log(`Passed: ${report.summary.passed}`);
  console.log(`Failed: ${report.summary.failed}\n`);

  // By model
  console.log("### By Model\n");
  console.log("| Model | Control Pass | Treatment Pass | Delta |");
  console.log("|-------|--------------|----------------|-------|");

  for (const [model, stats] of Object.entries(report.summary.by_model)) {
    const controlRate = stats.total > 0 ? ((stats.control_pass / (stats.total / 2)) * 100).toFixed(0) : "N/A";
    const treatmentRate = stats.total > 0 ? ((stats.treatment_pass / (stats.total / 2)) * 100).toFixed(0) : "N/A";
    const delta =
      controlRate !== "N/A" && treatmentRate !== "N/A"
        ? `+${(parseFloat(treatmentRate) - parseFloat(controlRate)).toFixed(0)}%`
        : "N/A";
    console.log(`| ${model} | ${controlRate}% | ${treatmentRate}% | ${delta} |`);
  }

  // Detailed results
  console.log("\n## Detailed Results\n");

  // Group by case
  const byCase = new Map<string, CaseResult[]>();
  for (const r of report.cases) {
    if (!byCase.has(r.case_id)) byCase.set(r.case_id, []);
    byCase.get(r.case_id)!.push(r);
  }

  for (const [case_id, results] of byCase) {
    console.log(`### ${case_id}\n`);
    console.log(`${results[0].description}\n`);

    for (const r of results) {
      console.log(`**${r.model} (${r.condition})**:`);
      console.log(formatAssertionResult(r.assertion_result));
      console.log("");
    }
  }
}

// Main
const args = parseArgs(Deno.args, {
  boolean: ["list", "prompts", "json"],
  string: ["case"],
  alias: { l: "list", p: "prompts", c: "case", j: "json" },
});

const cases = await loadCases();

if (args.list) {
  listCases(cases);
} else if (args.prompts) {
  printPrompts(cases);
} else {
  const report = await evaluate(cases, args.case as string | undefined);

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    printReport(report);
  }

  // Write report to file
  const reportPath = join(REPORT_DIR, "latest-report.json");
  await Deno.mkdir(REPORT_DIR, { recursive: true });
  await Deno.writeTextFile(reportPath, JSON.stringify(report, null, 2));
  console.log(`\nReport saved to: ${reportPath}`);
}
