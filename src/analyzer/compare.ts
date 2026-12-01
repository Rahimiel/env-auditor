
import type { Finding, VariableReference } from "../types/index.js";

export function compareConfiguration(
  declared: string[],
  references: VariableReference[]
): Finding[] {
  const declaredSet = new Set(declared);
  const referencedNames = new Set(
    references
      .filter((item) => item.access === "static")
      .map((item) => item.name)
  );

  const dynamicReferences = references.filter(
    (item) => item.access === "dynamic"
  );

  const dynamicLocations = dynamicReferences
    .map(({ file, line }) => ({ file, line }))
    .filter((item, index, all) =>
      all.findIndex(
        (candidate) =>
          candidate.file === item.file && candidate.line === item.line
      ) === index
    )
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

  const uncertainty = dynamicLocations.length > 0
    ? {
        code: "DYNAMIC_ENV_ACCESS" as const,
        message: "Unresolved dynamic environment access may reference this variable.",
        locations: dynamicLocations
      }
    : undefined;

  const findings: Finding[] = [];

  for (const name of [...referencedNames].sort()) {
    if (!declaredSet.has(name)) {
      const files = [
        ...new Set(
          references
            .filter((item) => item.access === "static" && item.name === name)
            .map((item) => item.file)
        )
      ].sort();

      const locations = references
        .filter((item) => item.access === "static" && item.name === name)
        .map(({ file, line }) => ({ file, line }))
        .filter((item, index, all) =>
          all.findIndex(
            (candidate) =>
              candidate.file === item.file && candidate.line === item.line
          ) === index
        )
        .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);

      findings.push({
        code: "ENV001",
        severity: "error",
        variable: name,
        message: "Referenced in source code but not declared in the example environment file.",
        files,
        locations
      });
    }
  }

  for (const name of declared) {
    if (!referencedNames.has(name)) {
      findings.push({
        code: "ENV002",
        severity: "warning",
        variable: name,
        message: "Declared in the example environment file but no static reference was found.",
        files: [],
        locations: [],
        ...(uncertainty ? { uncertainty } : {})
      });
    }
  }

  return findings;
}