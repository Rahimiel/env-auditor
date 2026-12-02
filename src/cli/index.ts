#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { compareConfiguration } from "../analyzer/compare.js";
import { parseDotenvKeys } from "../parsers/dotenv-parser.js";
import { extractReferences } from "../parsers/source-parser.js";
import { formatTerminal } from "../reporters/terminal.js";
import { discoverSourceFiles } from "../scanner/discover-files.js";
import type { ScanResult } from "../types/index.js";

function usage(): void {
  console.log(`env-auditor 0.1.1\n\nUsage:\n  env-auditor scan [directory] [--json] [--example <file>] [--fail-on-warning]\n\nOptions:\n  --json                 Print machine-readable JSON\n  --example <file>       Environment example file (default: .env.example)\n  --fail-on-warning      Exit non-zero when warnings are present\n  --help                 Show this help`);
}

async function scan(rootInput: string, exampleInput: string): Promise<ScanResult> {
  const root = path.resolve(rootInput);
  const examplePath = path.resolve(root, exampleInput);
  const sourceFiles = await discoverSourceFiles(root);
  const sourceContents = await Promise.all(sourceFiles.map(async (file) => ({
    file,
    contents: await readFile(file, "utf8")
  })));
  const references = sourceContents.flatMap(({ file, contents }) => extractReferences(contents, file, root));

  let exampleFile: string | null = null;
  let declaredVariables: string[] = [];
  try {
    declaredVariables = parseDotenvKeys(await readFile(examplePath, "utf8"));
    exampleFile = path.relative(root, examplePath).split(path.sep).join("/");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const findings = exampleFile
    ? compareConfiguration(declaredVariables, references)
    : [{
        code: "ENV003" as const,
        severity: "error" as const,
        variable: ".env.example",
        message: `Example environment file not found at ${path.relative(root, examplePath) || ".env.example"}.`,
        files: [],
        locations: []
      }];

  return {
    root,
    sourceFilesScanned: sourceFiles.length,
    exampleFile,
    declaredVariables,
    references,
    findings,
    dynamicAccessCount: references.filter((item) => item.access === "dynamic").length
  };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.length === 0) return usage();
  const command = args[0];
  if (command !== "scan") {
    console.error(`Unknown command: ${command}`);
    usage();
    process.exitCode = 2;
    return;
  }

  let root = ".";
  let example = ".env.example";
  let json = false;
  let failOnWarning = false;
  let rootAssigned = false;

  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--json") json = true;
    else if (arg === "--fail-on-warning") failOnWarning = true;
    else if (arg === "--example") {
      const value = args[index + 1];

      if (!value || value.startsWith("--")) {
        throw new Error("--example requires a file path");
      }

      example = value;
      index += 1;
    } else if (arg?.startsWith("--")) {
      throw new Error(`Unknown option: ${arg}`);
    } else if (!rootAssigned && arg) {
      root = arg;
      rootAssigned = true;
    } else {
      throw new Error(`Unexpected positional argument: ${arg}`);
    }
  }

  const result = await scan(root, example);
  console.log(json ? JSON.stringify(result, null, 2) : formatTerminal(result));
  const hasError = result.findings.some((item) => item.severity === "error");
  const hasWarning = result.findings.some((item) => item.severity === "warning");
  if (hasError || (failOnWarning && hasWarning)) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(`env-auditor: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
});
