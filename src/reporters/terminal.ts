import type { ScanResult } from "../types/index.js";

export function formatTerminal(result: ScanResult): string {
  const lines: string[] = [];

  lines.push(`env-auditor · ${result.root}`);
  lines.push(
    `${result.sourceFilesScanned} source file(s) scanned · ${result.declaredVariables.length} declared variable(s) · ${result.references.filter((item) => item.access === "static").length} static reference(s)`
  );
  lines.push("");

  if (result.findings.length === 0) {
    lines.push(
      result.dynamicAccessCount > 0
        ? "✓ No statically verifiable configuration inconsistencies detected."
        : "✓ No configuration inconsistencies detected."
    );
  } else {
    for (const finding of result.findings) {
      const marker = finding.severity === "error" ? "ERROR" : "WARN ";

      lines.push(`${marker} ${finding.code} ${finding.variable}`);
      lines.push(`  ${finding.message}`);

      if (finding.locations.length) {
        for (const location of finding.locations) {
          lines.push(`  at ${location.file}:${location.line}`);
        }
      } else if (finding.files.length) {
        lines.push(`  Found in: ${finding.files.join(", ")}`);
      }
    }
  }

  if (result.dynamicAccessCount > 0) {
    const dynamicLocations = result.references
      .filter((item) => item.access === "dynamic")
      .map(({ file, line }) => ({ file, line }))
      .filter((item, index, all) =>
        all.findIndex(
          (candidate) =>
            candidate.file === item.file && candidate.line === item.line
        ) === index
      )
      .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

    lines.push("");
    lines.push(
      `NOTE ${result.dynamicAccessCount} dynamic environment access(es) could not be resolved statically.`
    );
    lines.push(
      "NOTE Unused-variable checks (ENV002) were skipped because dynamic access could reference any declared variable."
    );

    for (const location of dynamicLocations) {
      lines.push(`  Dynamic access at ${location.file}:${location.line}`);
    }
  }

  const errors = result.findings.filter(
    (item) => item.severity === "error"
  ).length;

  const warnings = result.findings.filter(
    (item) => item.severity === "warning"
  ).length;

  lines.push("");
  lines.push(`Summary: ${errors} error(s), ${warnings} warning(s)`);

  return lines.join("\n");
}