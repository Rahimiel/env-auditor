# env-auditor

Static environment-variable consistency checks for JavaScript and TypeScript repositories.

> Early MVP. The scanner supports static references through `process.env.NAME`, `process.env["NAME"]`, `import.meta.env.NAME`, and `import.meta.env["NAME"]`, plus direct object destructuring from `process.env` (including aliases and literal computed keys). Dynamic lookups are reported as unresolved. It does not yet track aliases of the `process.env` object, framework-specific configuration injection, or every runtime configuration source.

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
- Static `process.env` and `import.meta.env` member access, plus direct `process.env` object destructuring.
- No dynamic-key resolution, `process.env` object alias tracking, Python, Go, Ruby, or framework-specific injection analysis yet.
- An unused-variable warning is not proof that a variable is safe to delete.
- `.gitignore` handling covers common Git ignore patterns; it is not a replacement for Git itself and should be tested against unusual escaped or deeply nested pattern combinations.

## Development status

This repository is an initial engineering vertical slice, not a production-ready security or deployment assurance product. See the issue tracker / release notes for scope as support expands.
