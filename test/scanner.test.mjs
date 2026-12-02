import test from 'node:test';
import assert from 'node:assert/strict';
import { extractReferences } from '../dist/parsers/source-parser.js';
import { parseDotenvKeys } from '../dist/parsers/dotenv-parser.js';
import { compareConfiguration } from '../dist/analyzer/compare.js';
import { formatTerminal } from '../dist/reporters/terminal.js';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const root = '/repo';


test('extracts static process.env and import.meta.env references and resolves constant keys', () => {
  const source = [
    'const a = process.env.DATABASE_URL;',
    'const b = process.env["API_KEY"];',
    'const c = import.meta.env.VITE_REGION;',
    'const key = "DYNAMIC";',
    'const d = process.env[key];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/index.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['DATABASE_URL', 'API_KEY', 'VITE_REGION', 'DYNAMIC']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
  assert.equal(refs[0].file, 'src/index.ts');
});


test('extracts destructured process.env references using source property names', () => {
  const source = [
    'const { API_KEY, DATABASE_URL: dbUrl } = process.env;',
    "const { ['REDIS_URL']: redisUrl } = process.env;",
    'const { [runtimeKey]: dynamicValue } = process.env;',
    'const { ...remaining } = process.env;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['API_KEY', 'DATABASE_URL', 'REDIS_URL']
  );
  assert.equal(refs.filter(x => x.access === 'dynamic').length, 2);
});

test('tracks immutable environment aliases while respecting lexical scope', () => {
  const source = [
    'const env = process.env;',
    'env.API_KEY;',
    'const config = env;',
    'config.DB_URL;',
    'env["REDIS_URL"];',
    'const { JWT_SECRET: jwtSecret, CACHE_URL } = config;',
    'const viteEnv = import.meta.env;',
    'viteEnv.VITE_REGION;',
    'function shadowed(env) { env.NOT_AN_ENV; }',
    'function localShadow() { const env = {}; env.NOT_AN_ENV; }',
    'let mutableEnv = process.env; mutableEnv.NOT_TRACKED;',
    'var legacyEnv = process.env; legacyEnv.NOT_TRACKED;',
    'const unrelated = { FAKE: true }; unrelated.FAKE;',
    'const dynamicAlias = env; dynamicAlias[runtimeKey];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/aliases.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['API_KEY', 'DB_URL', 'REDIS_URL', 'JWT_SECRET', 'CACHE_URL', 'VITE_REGION']
  );

  assert.deepEqual(
    refs.filter(x => x.access === 'dynamic').map(x => x.line),
    [14]
  );

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.line),
    [2, 4, 5, 6, 6, 8]
  );
});

test('does not treat comments or ordinary strings as environment references', () => {
  const source = [
    '// process.env.COMMENT_ONLY',
    'const text = "process.env.STRING_ONLY";',
    'const actual = process.env.REAL_KEY;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['REAL_KEY']
  );
});

test('parses dotenv keys without returning values', () => {
  const keys = parseDotenvKeys(
    '# comment\nDATABASE_URL=postgres://secret\nexport API_KEY = placeholder\nEMPTY=\ninvalid line'
  );

  assert.deepEqual(keys, ['API_KEY', 'DATABASE_URL', 'EMPTY']);
});

test('compares declarations and references with missing errors and unused warnings', () => {
  const findings = compareConfiguration(['DATABASE_URL', 'OLD_KEY'], [
    { name: 'DATABASE_URL', file: 'src/db.ts', line: 2, access: 'static' },
    { name: 'MISSING_KEY', file: 'src/app.ts', line: 4, access: 'static' }
  ]);

  assert.equal(findings.length, 2);
  assert.equal(findings.find(x => x.code === 'ENV001')?.variable, 'MISSING_KEY');
  assert.equal(findings.find(x => x.code === 'ENV002')?.variable, 'OLD_KEY');
});

test('reports exact source locations for missing variables', () => {
  const findings = compareConfiguration([], [
    { name: 'MISSING_KEY', file: 'src/a.ts', line: 7, access: 'static' },
    { name: 'MISSING_KEY', file: 'src/b.ts', line: 12, access: 'static' }
  ]);

  const finding = findings.find(x => x.code === 'ENV001');

  assert.deepEqual(finding?.locations, [
    { file: 'src/a.ts', line: 7 },
    { file: 'src/b.ts', line: 12 }
  ]);
});

test('discovers source files while respecting root and nested gitignore rules', async () => {
  const { mkdtemp, mkdir, writeFile, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { discoverSourceFiles } = await import('../dist/scanner/discover-files.js');

  const rootDir = await mkdtemp(join(tmpdir(), 'env-auditor-'));

  try {
    await mkdir(join(rootDir, 'src', 'generated'), { recursive: true });
    await mkdir(join(rootDir, 'packages', 'api', 'src'), { recursive: true });
    await mkdir(join(rootDir, 'node_modules', 'dependency'), { recursive: true });

    await writeFile(join(rootDir, '.gitignore'), 'dist/\n*.generated.ts\n');
    await writeFile(join(rootDir, 'src', '.gitignore'), 'private.ts\n');
    await writeFile(join(rootDir, 'packages', 'api', '.gitignore'), 'src/internal.ts\n');

    for (const file of [
      'src/app.ts',
      'src/private.ts',
      'src/generated/client.generated.ts',
      'packages/api/src/public.ts',
      'packages/api/src/internal.ts',
      'node_modules/dependency/index.js'
    ]) {
      await writeFile(join(rootDir, file), 'export {};');
    }

    const files = (await discoverSourceFiles(rootDir))
      .map(file => file.slice(rootDir.length + 1).replaceAll('\\', '/'));

    assert.deepEqual(files, ['packages/api/src/public.ts', 'src/app.ts']);
  } finally {
    await rm(rootDir, { recursive: true, force: true });
  }
});

test('suppresses all unused-variable warnings when dynamic access exists', () => {
  const findings = compareConfiguration(
    ['DATABASE_URL', 'API_KEY', 'REDIS_URL'],
    [
      {
        name: 'DATABASE_URL',
        file: 'src/db.ts',
        line: 2,
        access: 'static'
      },
      {
        name: '<dynamic>',
        file: 'src/config.ts',
        line: 8,
        access: 'dynamic'
      }
    ]
  );

  assert.equal(findings.some(x => x.code === 'ENV002'), false);
});

test('preserves missing-variable errors when dynamic access exists', () => {
  const findings = compareConfiguration(
    ['DATABASE_URL', 'API_KEY'],
    [
      {
        name: 'MISSING_KEY',
        file: 'src/app.ts',
        line: 4,
        access: 'static'
      },
      {
        name: '<dynamic>',
        file: 'src/config.ts',
        line: 8,
        access: 'dynamic'
      }
    ]
  );

  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, 'ENV001');
  assert.equal(findings[0].variable, 'MISSING_KEY');
});

test('continues reporting unused-variable warnings when all accesses are static', () => {
  const findings = compareConfiguration(
    ['DATABASE_URL', 'OLD_KEY'],
    [
      {
        name: 'DATABASE_URL',
        file: 'src/db.ts',
        line: 2,
        access: 'static'
      }
    ]
  );

  assert.equal(findings.length, 1);
  assert.equal(findings[0].code, 'ENV002');
  assert.equal(findings[0].variable, 'OLD_KEY');
});

test('does not report unused-variable warnings when only dynamic access exists', () => {
  const findings = compareConfiguration(
    ['OLD_KEY'],
    [
      {
        name: '<dynamic>',
        file: 'src/config.ts',
        line: 8,
        access: 'dynamic'
      }
    ]
  );

  assert.deepEqual(findings, []);
});

test('renders skipped unused-variable checks and dynamic source locations', () => {
  const references = [
    {
      name: '<dynamic>',
      file: 'src/config.ts',
      line: 8,
      access: 'dynamic'
    },
    {
      name: '<dynamic>',
      file: 'src/config.ts',
      line: 8,
      access: 'dynamic'
    },
    {
      name: '<dynamic>',
      file: 'src/other.ts',
      line: 3,
      access: 'dynamic'
    }
  ];

  const output = formatTerminal({
    root: '/repo',
    sourceFilesScanned: 2,
    exampleFile: '.env.example',
    declaredVariables: ['OLD_KEY'],
    references,
    findings: [],
    dynamicAccessCount: references.length
  });

  assert.match(output, /No statically verifiable configuration inconsistencies detected/);
  assert.match(output, /Unused-variable checks \(ENV002\) were skipped/);
  assert.match(output, /Dynamic access at src\/config\.ts:8/);
  assert.match(output, /Dynamic access at src\/other\.ts:3/);
  assert.equal((output.match(/Dynamic access at/g) || []).length, 2);
  assert.match(output, /3 dynamic environment access\(es\)/);
});

test('renders normal clean output when there are no findings or dynamic accesses', () => {
  const output = formatTerminal({
    root: '/repo',
    sourceFilesScanned: 1,
    exampleFile: '.env.example',
    declaredVariables: ['DATABASE_URL'],
    references: [
      {
        name: 'DATABASE_URL',
        file: 'src/db.ts',
        line: 2,
        access: 'static'
      }
    ],
    findings: [],
    dynamicAccessCount: 0
  });

  assert.match(output, /No configuration inconsistencies detected/);
  assert.doesNotMatch(output, /Unused-variable checks/);
});

test('resolves environment keys through immutable constant alias chains', () => {
  const source = [
    'const first = "API";',
    'const second = first;',
    'const third = second;',
    'process.env[third];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['API']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
});

test('resolves environment keys through constant string concatenation', () => {
  const source = [
    'const prefix = "DATABASE";',
    'const suffix = "_URL";',
    'const key = prefix + suffix;',
    'process.env[key];',
    'process.env["API" + "_KEY"];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['DATABASE_URL', 'API_KEY']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
});

test('resolves environment keys through statically known template interpolation', () => {
  const source = [
    'const service = "DATABASE";',
    'const key = `${service}_URL`;',
    'process.env[key];',
    'const region = "VITE";',
    'process.env[`${region}_REGION`];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['DATABASE_URL', 'VITE_REGION']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
});

test('resolves statically known keys through supported TypeScript expression wrappers', () => {
  const source = [
    'process.env[(("PAREN_KEY"))];',
    'process.env[("AS_KEY" as const)];',
    'process.env[(<string>"ASSERTION_KEY")];',
    'process.env[("NON_NULL_KEY"!)];',
    'process.env[("SATISFIES_KEY" satisfies string)];'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    [
      'PAREN_KEY',
      'AS_KEY',
      'ASSERTION_KEY',
      'NON_NULL_KEY',
      'SATISFIES_KEY'
    ]
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
});

test('resolves computed destructuring keys from immutable constant expressions', () => {
  const source = [
    'const directKey = "API_KEY";',
    'const first = "DATABASE";',
    'const second = first;',
    'const aliasKey = second + "_URL";',
    'const prefix = "REDIS";',
    'const templateKey = `${prefix}_URL`;',
    'const { [directKey]: apiKey } = process.env;',
    'const { [aliasKey]: databaseUrl } = process.env;',
    'const { [templateKey]: redisUrl } = process.env;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['API_KEY', 'DATABASE_URL', 'REDIS_URL']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 0);
});

test('handles numeric destructuring property names according to supported syntax', () => {
  const source = [
    'const { 123: directNumeric } = process.env;',
    'const { ["456"]: stringNumeric } = process.env;',
    'const { [789]: computedNumeric } = process.env;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['123', '456']
  );

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 1);
});

test('classifies unresolvable computed destructuring keys as dynamic', () => {
  const source = [
    'let mutableKey = "API_KEY";',
    'const { [mutableKey]: mutableValue } = process.env;',
    'const { [getEnvironmentKey()]: functionValue } = process.env;',
    'const condition = true;',
    'const { [condition ? "A_KEY" : "B_KEY"]: conditionalValue } = process.env;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.equal(refs.filter(x => x.access === 'static').length, 0);

  assert.equal(refs.filter(x => x.access === 'dynamic').length, 3);

  assert.deepEqual(
    refs.filter(x => x.access === 'dynamic').map(x => x.line),
    [2, 3, 5]
  );
});

test('resolves computed destructuring keys through process and import meta environment aliases', () => {
  const source = [
    'const processEnv = process.env;',
    'const viteEnv = import.meta.env;',
    'const processKey = "DATABASE" + "_URL";',
    'const vitePrefix = "VITE";',
    'const viteKey = `${vitePrefix}_REGION`;',
    'const { [processKey]: databaseUrl } = processEnv;',
    'const { [viteKey]: region } = viteEnv;',
    'const { [runtimeKey]: dynamicValue } = processEnv;'
  ].join('\n');

  const refs = extractReferences(source, '/repo/src/config.ts', root);

  assert.deepEqual(
    refs.filter(x => x.access === 'static').map(x => x.name),
    ['DATABASE_URL', 'VITE_REGION']
  );

  assert.deepEqual(
    refs.filter(x => x.access === 'dynamic').map(x => x.line),
    [8]
  );
});

const cliPath = fileURLToPath(
  new URL('../dist/cli/index.js', import.meta.url)
);

test('rejects additional positional CLI arguments', () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, 'scan', '.', 'unexpected'],
    { encoding: 'utf8' }
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /Unexpected positional argument: unexpected/);
});

test('rejects an option used as the --example value', () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, 'scan', '.', '--example', '--json'],
    { encoding: 'utf8' }
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /--example requires a file path/);
});

test('rejects --example without a value', () => {
  const result = spawnSync(
    process.execPath,
    [cliPath, 'scan', '.', '--example'],
    { encoding: 'utf8' }
  );

  assert.equal(result.status, 2);
  assert.match(result.stderr, /--example requires a file path/);
});
