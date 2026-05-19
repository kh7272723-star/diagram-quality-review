import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const [, , htmlPath] = process.argv;

if (!htmlPath) {
  console.error("Usage: node audit-inline-svgs.mjs <html-file>");
  process.exit(1);
}

const content = fs.readFileSync(htmlPath, "utf8");
const labels = extractSvgLabels(content);
if (labels.length === 0) {
  console.error("No inline SVG blocks with aria-label were found.");
  process.exit(1);
}

const currentFile = fileURLToPath(import.meta.url);
const checkerPath = path.join(path.dirname(currentFile), "svg-hard-check.mjs");
const nodePath = process.execPath;

let failingCount = 0;
for (const item of labels) {
  const result = spawnSync(nodePath, [checkerPath, htmlPath, `--index=${item.index}`, "--json"], {
    encoding: "utf8",
  });

  if (result.status === null) {
    console.log(`#${item.index} ${item.label}`);
    console.log(`  runner error: ${result.error?.message || "unknown error"}`);
    failingCount += 1;
    continue;
  }

  if (!result.stdout) {
    console.log(`#${item.index} ${item.label}`);
    console.log(`  no output from checker, exit=${result.status}`);
    failingCount += 1;
    continue;
  }

  const report = JSON.parse(result.stdout);
  console.log(`#${item.index} ${item.label}`);
  if (report.failures.length === 0) {
    console.log("  pass");
    continue;
  }

  failingCount += 1;
  console.log(`  fail (${report.failures.length})`);
  for (const failure of report.failures) {
    console.log(`  - ${failure.type}: ${failure.message}`);
  }
}

process.exit(failingCount > 0 ? 2 : 0);

function extractSvgLabels(source) {
  const matches = source.match(/<svg\b[^>]*aria-label="([^"]+)"[^>]*>/gi) || [];
  return matches.map((match, offset) => {
    const labelMatch = match.match(/aria-label="([^"]+)"/i);
    return {
      index: offset + 1,
      label: labelMatch ? labelMatch[1] : `SVG #${offset + 1}`,
    };
  });
}