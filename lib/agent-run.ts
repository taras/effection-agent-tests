/**
 * Run agent contract tests using `cursor agent` CLI.
 *
 * Usage:
 *   deno task agent:run                           # Run all cases for all models
 *   deno task agent:run --model sonnet-4          # Run all cases for one model
 *   deno task agent:run --case spawn-semantics    # Run one case for all models
 *   deno task agent:run --condition treatment     # Run only treatment (or control)
 *   deno task agent:run --dry-run                 # Print commands without executing
 *
 * Models tested: composer-1, sonnet-4, opus-4, gpt-5
 */

import { main, until, sleep, each, stream, exit, spawn, withResolvers, type Operation } from "effection";
import { exec } from "@effectionx/process";
import { parseArgs } from "@std/cli/parse-args";
import { walk } from "@std/fs/walk";
import { ensureDir } from "@std/fs/ensure-dir";
import { join } from "@std/path";
import type { TestCase } from "./types.ts";

const CASES_DIR = "agent-tests/cases";
const REPORT_DIR = "agent-tests/report";
const AGENTS_MD = "AGENTS.md";

const MODELS = ["composer-1", "sonnet-4.5", "opus-4.5", "gpt-5.2"] as const;
type Model = typeof MODELS[number];
type Condition = "control" | "treatment";

interface RunOptions {
  models: Model[];
  cases: TestCase[];
  conditions: Condition[];
  dryRun: boolean;
  workspace: string;
}

function* loadCases(): Operation<TestCase[]> {
  const cases: TestCase[] = [];

  for (const entry of yield* each(stream(walk(CASES_DIR, { exts: [".json"] })))) {
    if (entry.isFile) {
      const content = yield* until(Deno.readTextFile(entry.path));
      cases.push(JSON.parse(content));
    }
    yield* each.next();
  }

  return cases.sort((a, b) => a.id.localeCompare(b.id));
}

function buildPrompt(testCase: TestCase, condition: Condition): string {
  if (condition === "control") {
    return testCase.prompt;
  } else {
    return `Before answering, read the file \`${AGENTS_MD}\` in this workspace and follow it strictly when answering Effection questions.

${testCase.prompt}`;
  }
}

function* runCursorAgent(
  prompt: string,
  model: Model,
  workspace: string,
): Operation<{ stdout: string; stderr: string; code: number }> {
  const escapedPrompt = prompt.replace(/'/g, "'\\''");
  const command = `cursor agent --print --output-format stream-json --stream-partial-output --model ${model} --workspace '${workspace}' '${escapedPrompt}' < /dev/null`;

  console.error(`  Executing cursor agent...`);

  // Start the process
  const proc = yield* exec(command, { shell: true });

  // Create completion signals for streams
  const stdoutComplete = withResolvers<string>();
  const stderrComplete = withResolvers<string>();

  // Spawn task to consume and display stdout
  yield* spawn(function* () {
    let finalResult = "";
    let buffer = "";
    const decoder = new TextDecoder();
    const textEncoder = new TextEncoder();
    
    for (const chunk of yield* each(proc.stdout)) {
      const text = decoder.decode(chunk, { stream: true });
      buffer += text;
      
      // Process complete JSON lines
      const lines = buffer.split('\n');
      buffer = lines.pop() || ""; // Keep incomplete line in buffer
      
      for (const line of lines) {
        if (line.trim()) {
          try {
            const json = JSON.parse(line);
            
            // Display assistant message text as it streams
            if (json.type === "assistant" && json.message?.content) {
              for (const content of json.message.content) {
                if (content.type === "text" && content.text) {
                  const textContent = content.text;
                  if (textContent) {
                    // Display to console inline (for real-time feedback)
                    yield* until(Deno.stderr.write(textEncoder.encode(textContent)));
                  }
                }
              }
            }
            // Show initial system message for context
            else if (json.type === "system" && json.subtype === "init") {
              console.error(`    [Model: ${json.model}]`);
            }
            // Capture final result (contains complete response without duplication)
            else if (json.type === "result") {
              if (json.subtype === "success") {
                // Use the complete result text (not the incremental chunks)
                finalResult = json.result || "";
                if (json.duration_ms) {
                  console.error(`\n    [Completed in ${json.duration_ms}ms]`);
                }
              } else if (json.subtype === "error") {
                console.error(`\n    [Error: ${json.error || "Unknown error"}]`);
              }
            }
          } catch {
            // Ignore JSON parse errors (incomplete lines)
          }
        }
      }
      yield* each.next();
    }
    
    // Ensure we end with a newline
    if (finalResult.length > 0) {
      console.error("");
    }
    
    // Return final complete result instead of accumulated chunks
    stdoutComplete.resolve(finalResult);
  });

  // Spawn task to consume and display stderr
  yield* spawn(function* () {
    let collected = "";
    const decoder = new TextDecoder();
    for (const chunk of yield* each(proc.stderr)) {
      const text = decoder.decode(chunk, { stream: true });
      collected += text;
      // Stream errors to console
      const lines = text.split('\n');
      for (const line of lines) {
        if (line.trim()) {
          console.error(`    ERR: ${line}`);
        }
      }
      yield* each.next();
    }
    stderrComplete.resolve(collected);
  });

  // Wait for process to exit
  const status = yield* proc.join();

  // Wait for streams to finish
  const stdout = yield* stdoutComplete.operation;
  const stderr = yield* stderrComplete.operation;

  return {
    stdout,
    stderr,
    code: status.code ?? 0,
  };
}

function formatResponse(
  testCase: TestCase,
  condition: Condition,
  model: Model,
  prompt: string,
  response: string,
): string {
  return `# ${testCase.id} — ${condition}

**Model**: ${model}
**Generated**: ${new Date().toISOString()}

## Prompt

${prompt}

## Response

${response}
`;
}

function* runTestCase(
  testCase: TestCase,
  model: Model,
  condition: Condition,
  workspace: string,
  dryRun: boolean,
  progress: { current: number; total: number },
): Operation<{ skipped: boolean }> {
  const prompt = buildPrompt(testCase, condition);
  const outputDir = join(REPORT_DIR, model, testCase.id);
  const outputFile = join(outputDir, `${condition}.md`);

  console.log(`\n[${progress.current}/${progress.total}] ${model} / ${testCase.id} / ${condition}`);

  // Check if report already exists
  try {
    yield* until(Deno.stat(outputFile));
    console.log(`  ⏭️  Skipping (report already exists)`);
    return { skipped: true };
  } catch {
    // File doesn't exist, continue with test
  }

  if (dryRun) {
    console.log(`  Would save to: ${outputFile}`);
    console.log(`  Prompt preview: ${prompt.slice(0, 100)}...`);
    return { skipped: false };
  }

  yield* until(ensureDir(outputDir));

  const result = yield* runCursorAgent(prompt, model, workspace);

  if (result.code !== 0) {
    console.error(`  ⚠️  Exit code ${result.code}`);
    if (result.stderr) {
      console.error(`  stderr: ${result.stderr.slice(0, 200)}`);
    }
  }

  const output = formatResponse(testCase, condition, model, prompt, result.stdout);

  yield* until(Deno.writeTextFile(outputFile, output));
  console.log(`  ✅ Saved to ${outputFile}`);
  
  return { skipped: false };
}

function* runAll(options: RunOptions): Operation<void> {
  const { models, cases, conditions, dryRun, workspace } = options;

  const total = models.length * cases.length * conditions.length;
  let completed = 0;
  let skipped = 0;
  let executed = 0;

  console.log(`\n🚀 Agent Contract Test Runner`);
  console.log(`   Models: ${models.join(", ")}`);
  console.log(`   Cases: ${cases.length}`);
  console.log(`   Conditions: ${conditions.join(", ")}`);
  console.log(`   Total runs: ${total}`);
  console.log(`   Workspace: ${workspace}`);
  if (dryRun) {
    console.log(`   Mode: DRY RUN (no actual execution)`);
  }
  console.log(`\n${"─".repeat(60)}`);

  for (const model of models) {
    for (const testCase of cases) {
      for (const condition of conditions) {
        completed++;
        const result = yield* runTestCase(testCase, model, condition, workspace, dryRun, {
          current: completed,
          total,
        });

        if (result.skipped) {
          skipped++;
        } else {
          executed++;
        }

        if (!dryRun && completed < total) {
          yield* sleep(1000);
        }
      }
    }
  }

  console.log(`\n${"─".repeat(60)}`);
  console.log(`\n✅ Completed ${completed}/${total} runs`);
  if (skipped > 0) {
    console.log(`   ⏭️  Skipped: ${skipped} (already completed)`);
    console.log(`   ▶️  Executed: ${executed}`);
  }

  if (!dryRun) {
    console.log(`\nRun \`deno task agent:eval\` to score the results.`);
  }
}

await main(function* () {
  const args = parseArgs(Deno.args, {
    boolean: ["dry-run", "help"],
    string: ["model", "case", "condition", "workspace"],
    alias: {
      m: "model",
      c: "case",
      d: "dry-run",
      h: "help",
      w: "workspace",
    },
  });

  if (args.help) {
    console.log(`
Agent Contract Test Runner

Runs test prompts through \`cursor agent\` CLI for each model.

Usage:
  deno task agent:run [options]

Options:
  -m, --model <model>       Run only this model (${MODELS.join(", ")})
  -c, --case <case-id>      Run only this test case
  --condition <cond>        Run only this condition (control, treatment)
  -w, --workspace <path>    Workspace path (default: current directory)
  -d, --dry-run             Print commands without executing
  -h, --help                Show this help
`);
    return;
  }

  const allCases = yield* loadCases();

  let models: Model[] = [...MODELS];
  if (args.model) {
    const m = args.model as Model;
    if (!MODELS.includes(m)) {
      console.error(`Unknown model: ${m}`);
      console.error(`Available: ${MODELS.join(", ")}`);
      yield* exit(1);
    }
    models = [m];
  }

  let cases = allCases;
  if (args.case) {
    const filtered = allCases.filter((c) => c.id === args.case);
    if (filtered.length === 0) {
      console.error(`Unknown case: ${args.case}`);
      console.error(`Available: ${allCases.map((c) => c.id).join(", ")}`);
      yield* exit(1);
    }
    cases = filtered;
  }

  let conditions: Condition[] = ["control", "treatment"];
  if (args.condition) {
    const cond = args.condition as Condition;
    if (cond !== "control" && cond !== "treatment") {
      console.error(`Unknown condition: ${cond}`);
      console.error(`Available: control, treatment`);
      yield* exit(1);
    }
    conditions = [cond];
  }

  const workspace = args.workspace || Deno.cwd();

  yield* runAll({
    models,
    cases,
    conditions,
    dryRun: args["dry-run"] ?? false,
    workspace,
  });
});
