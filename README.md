# env-auditor

Static environment-variable consistency checks for JavaScript and TypeScript repositories.

> Early MVP. The scanner supports static references through `process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME`, and `import.meta.env["NAME"]`. It also supports direct object destructuring, immutable environment-object aliases, and statically resolvable computed keys based on string literals, constant string identifiers, string concatenation, and template literals. Unresolved dynamic lookups are reported as dynamic. It does not cover every runtime configuration source or framework-specific injection mechanism.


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
node dist/cli/index.js scan . --json
node dist/cli/index.js scan ./my-project --example config/.env.example --fail-on-warning
```

After publishing to npm, the intended interface is:

```bash
npx env-auditor scan .
```

## Initial checks

- `ENV001`: statically referenced variable missing from the example file (error).
- `ENV002`: example-file variable with no statically detected reference (warning; may be a false positive).
- `ENV003`: example file is missing (error).

The scanner reads source code and the example file. It does not read `.env` files or print environment values. It respects root and nested `.gitignore` files and always excludes common generated, dependency, and VCS directories. Findings include source file and line locations where available.


## Current limitations

- JavaScript and TypeScript source extensions only.
- Environment-object alias tracking is limited to immutable `const` aliases.
- Computed-key resolution supports a conservative set of statically evaluable string expressions. Function calls, mutable variables, conditional expressions, and other unresolved expressions remain dynamic.
- Framework-specific configuration injection and runtime configuration sources are not comprehensively analyzed.
- An unused-variable warning is not proof that a variable is safe to delete.
- `.gitignore` handling covers common Git ignore patterns; it is not a replacement for Git itself and should be tested against unusual escaped or deeply nested pattern combinations.


## Development status

This repository is an initial engineering vertical slice, not a production-ready security or deployment assurance product. See the issue tracker / release notes for scope as support expands.
