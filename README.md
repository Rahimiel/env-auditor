# env-auditor

Static environment-variable consistency checks for JavaScript and TypeScript repositories.

`env-auditor` compares statically identifiable environment-variable references in source code against the variable names declared in a configurable example environment file.

It is an early-stage static analysis tool. It does not execute application code, inspect runtime configuration, or guarantee that every environment-variable dependency has been identified.

## Requirements

- Node.js 20 or later
- npm

## Install for development

```bash
npm install
npm run build
```

## Run

```bash
node dist/cli/index.js scan .
```

Specify a project directory:

```bash
node dist/cli/index.js scan ./my-project
```

Specify a different example environment file:

```bash
node dist/cli/index.js scan . --example config/.env.example
```

Generate machine-readable output:

```bash
node dist/cli/index.js scan . --json
```

Treat warnings as unsuccessful execution:

```bash
node dist/cli/index.js scan . --fail-on-warning
```

Display command help:

```bash
node dist/cli/index.js --help
```

The default example file is `.env.example`.

The intended npm interface after publication is:

```bash
npx env-auditor scan .
```

## Diagnostic rules

| Code | Severity | Meaning |
|---|---|---|
| ENV001 | Error | A statically identified source reference is missing from the example environment file. |
| ENV002 | Warning | A variable declared in the example file has no statically identified source reference. |
| ENV003 | Error | The configured example environment file cannot be found. |

### ENV001 — Missing declaration

Example:

```typescript
const databaseUrl = process.env.DATABASE_URL;
```

If `DATABASE_URL` is not declared in the configured example file, the scanner reports ENV001.

Findings include source file and line information.

### ENV002 — Potentially unused declaration

If a variable exists in the example file but has no statically identified source reference, the scanner reports ENV002.

This is a heuristic, not proof that the variable is unused or safe to remove.

### ENV003 — Missing example file

If the configured example environment file does not exist, the scanner reports ENV003.

The scanner cannot perform a meaningful declaration comparison without that file.

## Supported source analysis

The scanner currently processes these extensions:

- `.ts`
- `.tsx`
- `.js`
- `.jsx`
- `.mjs`
- `.cjs`

### 1. Direct property access

Supported:

```typescript
process.env.DATABASE_URL;
import.meta.env.VITE_API_URL;
```

### 2. Direct element access

Supported:

```typescript
process.env["DATABASE_URL"];
import.meta.env["VITE_API_URL"];
```

### 3. Object destructuring

Supported:

```typescript
const {
  DATABASE_URL,
  API_KEY: apiKey
} = process.env;
```

The source property name is used for configuration matching, not the local variable name.

Static computed destructuring properties are also supported:

```typescript
const {
  ["DATABASE_URL"]: databaseUrl
} = process.env;
```

### 4. Immutable environment-object aliases

Supported:

```typescript
const env = process.env;

env.DATABASE_URL;
env["API_KEY"];
```

Alias chains are supported:

```typescript
const first = process.env;
const second = first;

second.DATABASE_URL;
```

The same behavior applies to `import.meta.env`.

Alias tracking is restricted to immutable `const` declarations.

Mutable `let` and `var` aliases are not tracked.

### 5. Statically resolvable computed keys

The scanner resolves computed keys when their complete string value can be established without executing application code.

Supported forms include:

**String literals**

```typescript
process.env["DATABASE_URL"];
```

**Immutable constant identifiers**

```typescript
const key = "DATABASE_URL";

process.env[key];
```

**Constant alias chains**

```typescript
const first = "DATABASE";
const second = first;
const key = second + "_URL";

process.env[key];
```

**String concatenation**

```typescript
process.env["DATABASE" + "_URL"];
```

**Template literals**

```typescript
const service = "DATABASE";

process.env[`${service}_URL`];
```

**Supported TypeScript expression wrappers**

Parenthesized expressions, `as` expressions, type assertions, non-null assertions, and `satisfies` expressions are unwrapped when resolving static keys.

### 6. Dynamic environment access

Expressions whose complete key cannot be established statically are classified as dynamic.

Examples:

```typescript
const key = getEnvironmentKey();

process.env[key];
```

```typescript
let key = "DATABASE_URL";

process.env[key];
```

```typescript
process.env[
  condition ? "DATABASE_URL" : "REDIS_URL"
];
```

```typescript
const {
  [getEnvironmentKey()]: value
} = process.env;
```

Dynamic accesses are recorded with their source locations.

They are not treated as confirmed references to any particular variable.

## Dynamic-access uncertainty

A dynamic lookup could reference any declared environment variable.

For that reason, the analyzer cannot reliably determine which declared variables are unused when unresolved dynamic access exists.

The current behavior is deliberately conservative:

- ENV002 warnings are suppressed across the entire scan when at least one unresolved dynamic access is detected.
- ENV001 errors remain enabled for statically identified references.
- Dynamic access locations remain available in the scan result.
- Terminal output explicitly indicates when unused-variable checks have been skipped.

This behavior can hide genuinely unused declarations, but it avoids making potentially incorrect unused-variable claims.

## Known limitations

### Source analysis

- Only the listed JavaScript and TypeScript file extensions are scanned.
- The scanner does not execute application code.
- Only the exact `process.env` and `import.meta.env` object forms are recognized.
- Environment-object aliases are tracked only through immutable `const` declarations.
- Mutable aliases are not tracked.
- Computed-key resolution is limited to the explicitly supported static string expressions.
- Object-rest destructuring, such as `const { ...rest } = process.env`, is classified as dynamic.
- Function calls, conditional expressions, mutable identifiers, and other unresolved expressions are classified as dynamic when encountered in supported access forms.
- Numeric computed element access such as `process.env[123]` is currently classified as dynamic.
- Framework-specific configuration injection and custom runtime configuration systems are not comprehensively analyzed.

### File discovery

- Common generated, dependency, and version-control directories are excluded, including `node_modules`, `dist`, `build`, `.git`, and `coverage`.
- Symbolic links are skipped.
- Root and nested `.gitignore` files are processed using an internal implementation.
- `.gitignore` handling is not guaranteed to reproduce every edge case of Git's own ignore engine.

### Example environment parsing

- The parser extracts variable names from assignment-style declarations.
- An optional `export ` prefix is supported.
- Variable names must match the parser's identifier pattern.
- Values are not included in the parsed declaration list or diagnostic output.

## False positives and false negatives

Static analysis cannot establish every runtime configuration dependency.

### Potential false positives

- ENV001 can identify a reference in unreachable code even when that code is never executed.
- ENV002 can flag a declaration consumed indirectly by a framework, external tool, or unsupported configuration mechanism.
- ENV002 can identify a variable as potentially unused even when its runtime consumer is outside the scanned source files.

### Potential false negatives

- Dynamic keys cannot be verified against individual declarations.
- Unsupported access forms may not be recognized as environment references.
- Variables consumed by unsupported file types or external runtime systems are outside the scanner's analysis boundary.
- When dynamic access exists, ENV002 suppression can conceal genuinely unused declarations.

A finding should therefore be treated as an actionable indication for investigation, not as a definitive statement about runtime behavior.

## Output and exit codes

The CLI supports terminal output and JSON output.

JSON output includes the scan root, number of scanned source files, configured example file, declared variable names, detected references, findings, and dynamic access count.

Exit codes:

| Exit code | Meaning |
|---|---|
| 0 | No errors, and no warnings requiring failure under the selected options. |
| 1 | Error findings exist, or warnings exist when `--fail-on-warning` is enabled. |
| 2 | CLI usage, argument, or operational error. |

The scanner reads source files and the configured example environment file. It does not inspect the running process environment or expose parsed environment values in its results.

## Development

Build:

```bash
npm run build
```

Run tests:

```bash
npm test
```

The test suite covers source reference extraction, alias tracking, computed-key resolution, dynamic-access handling, dotenv key parsing, configuration comparison, reporting, and source-file discovery.

## Project status

`env-auditor` is an early-stage engineering project.

Its current scope is static environment-variable consistency analysis, not runtime configuration verification, security auditing, secret detection, or deployment assurance.

Production-readiness claims should remain limited until broader syntax coverage, ecosystem compatibility, and real-world repository validation have been established.
