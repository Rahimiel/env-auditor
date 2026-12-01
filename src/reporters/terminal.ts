
import type { ScanResult } from "../types/index.js";

export function formatTerminal(result: ScanResult): string {
  const lines: string[] = [];

  lines.push(`env-auditor · ${result.root}`);
  lines.push(
    `${result.sourceFilesScanned} source file(s) scanned · ${result.declaredVariables.length} declared variable(s) · ${result.references.filter((item) => item.access === "static").length} static reference(s)`
  );
  lines.push("");

  if (result.findings.length === 0) {
    lines.push("✓ No configuration inconsistencies detected.");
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

      if (finding.uncertainty) {
        lines.push(`  Uncertainty: ${finding.uncertainty.message}`);

        for (const location of finding.uncertainty.locations) {
          lines.push(`  Dynamic access at ${location.file}:${location.line}`);
        }
      }
    }
  }

  if (result.dynamicAccessCount > 0) {
    lines.push("");
    lines.push(
      `NOTE ${result.dynamicAccessCount} dynamic environment access(es) could not be resolved statically.`
    );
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