import type { Finding, VariableReference } from "../types/index.js";

export function compareConfiguration(
  declared: string[],
  references: VariableReference[]
): Finding[] {
  const declaredSet = new Set(declared);

  const staticReferences = references.filter(
    (item) => item.access === "static"
  );

  const referencedNames = new Set(
    staticReferences.map((item) => item.name)
  );

  const hasDynamicReferences = references.some(
    (item) => item.access === "dynamic"
  );

  const findings: Finding[] = [];

  for (const name of [...referencedNames].sort()) {
    if (!declaredSet.has(name)) {
      const files = [
        ...new Set(
          staticReferences
            .filter((item) => item.name === name)
            .map((item) => item.file)
        )
      ].sort();

      const locations = staticReferences
        .filter((item) => item.name === name)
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

  // Dynamic access could reference any declared variable.
  // Do not report unused-variable warnings when that uncertainty exists.
  if (!hasDynamicReferences) {
    for (const name of declared) {
      if (!referencedNames.has(name)) {
        findings.push({
          code: "ENV002",
          severity: "warning",
          variable: name,
          message: "Declared in the example environment file but no static reference was found.",
          files: [],
          locations: []
        });
      }
    }
  }

  return findings;
}