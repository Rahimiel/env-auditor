
export type Severity = "error" | "warning" | "info";

export interface VariableReference {
  name: string;
  file: string;
  line: number;
  access: "static" | "dynamic";
}

export interface Finding {
  code: "ENV001" | "ENV002" | "ENV003";
  severity: Severity;
  variable: string;
  message: string;
  files: string[];
  locations: Array<{ file: string; line: number }>;
  uncertainty?: {
    code: "DYNAMIC_ENV_ACCESS";
    message: string;
    locations: Array<{ file: string; line: number }>;
  };
}

export interface ScanResult {
  root: string;
  sourceFilesScanned: number;
  exampleFile: string | null;
  declaredVariables: string[];
  references: VariableReference[];
  findings: Finding[];
  dynamicAccessCount: number;
}