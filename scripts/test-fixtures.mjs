import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");

const cases = [
  {
    file: "fixtures/hard-check-good.svg",
    expectedFailures: 0,
  },
  {
    file: "fixtures/hard-check-bad.svg",
    expectedFailures: 4,
  },
];

for (const testCase of cases) {
  const result = spawnSync(
    process.execPath,
    ["scripts/svg-hard-check.mjs", testCase.file, "--json"],
    { cwd: root, encoding: "utf8" },
  );

  if (result.error) {
    throw result.error;
  }

  const report = JSON.parse(result.stdout);
  const actualFailures = report.summary.failureCount;

  if (actualFailures !== testCase.expectedFailures) {
    console.error(
      `${testCase.file}: expected ${testCase.expectedFailures} failures, got ${actualFailures}`,
    );
    process.exit(1);
  }

  console.log(`${testCase.file}: ${actualFailures} failures as expected`);
}
