import { readFile } from "node:fs/promises";
import { readdir } from "node:fs/promises";
import path from "node:path";

const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);
const IGNORED_DIRECTORIES = new Set([
  ".git", ".next", ".nuxt", ".turbo", ".cache", "coverage",
  "dist", "build", "node_modules", "vendor"
]);

type IgnoreRule = { base: string; pattern: string; negated: boolean; directoryOnly: boolean; regex: RegExp; basenameOnly: boolean };

function globToRegExp(pattern: string): RegExp {
  let output = "^";
  for (let i = 0; i < pattern.length; i += 1) {
    const char = pattern[i]!;
    if (char === "*") {
      if (pattern[i + 1] === "*") {
        i += 1;
        if (pattern[i + 1] === "/") {
          i += 1;
          output += "(?:.*/)?";
        } else output += ".*";
      } else output += "[^/]*";
    } else if (char === "?") output += "[^/]";
    else if (char === "[") {
      const end = pattern.indexOf("]", i + 1);
      if (end === -1) output += "\\[";
      else {
        let group = pattern.slice(i + 1, end);
        if (group.startsWith("!")) group = `^${group.slice(1)}`;
        output += `[${group}]`;
        i = end;
      }
    } else output += char.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");
  }
  return new RegExp(`${output}(?:$|/)`);
}

function parseIgnoreFile(contents: string, base: string): IgnoreRule[] {
  const rules: IgnoreRule[] = [];
  for (let raw of contents.split(/\r?\n/)) {
    if (!raw || raw.startsWith("#")) continue;
    if (raw.startsWith("\\#")) raw = raw.slice(1);
    let negated = false;
    if (raw.startsWith("!")) { negated = true; raw = raw.slice(1); }
    else if (raw.startsWith("\\!")) raw = raw.slice(1);
    if (!raw) continue;
    raw = raw.replace(/\\([ #!])/g, "$1");
    const directoryOnly = raw.endsWith("/");
    if (directoryOnly) raw = raw.slice(0, -1);
    const anchored = raw.startsWith("/");
    if (anchored) raw = raw.slice(1);
    const basenameOnly = !raw.includes("/") && !anchored;
    rules.push({ base, pattern: raw, negated, directoryOnly, regex: globToRegExp(raw), basenameOnly });
  }
  return rules;
}

function isIgnored(relativePath: string, isDirectory: boolean, rules: IgnoreRule[]): boolean {
  const normalized = relativePath.split(path.sep).join("/");
  let ignored = false;
  for (const rule of rules) {
    const relativeToRule = rule.base ? normalized.startsWith(`${rule.base}/`) ? normalized.slice(rule.base.length + 1) : "" : normalized;
    if (!relativeToRule) continue;
    const candidates = rule.basenameOnly
      ? relativeToRule.split("/")
      : [relativeToRule, ...relativeToRule.split("/").slice(0, -1).map((_, index, parts) => parts.slice(0, index + 1).join("/"))];
    const matches = candidates.some((candidate) => rule.regex.test(candidate));
    if (matches && (!rule.directoryOnly || isDirectory || relativeToRule.includes("/"))) ignored = !rule.negated;
  }
  return ignored;
}

export async function discoverSourceFiles(root: string): Promise<string[]> {
  const results: string[] = [];

  async function walk(directory: string, inheritedRules: IgnoreRule[]): Promise<void> {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      throw new Error(`Cannot read directory ${directory}: ${String(error)}`);
    }

    const relativeDirectory = path.relative(root, directory).split(path.sep).join("/");
    let rules = inheritedRules;
    try {
      const localIgnore = await readFile(path.join(directory, ".gitignore"), "utf8");
      rules = [...inheritedRules, ...parseIgnoreFile(localIgnore, relativeDirectory === "." ? "" : relativeDirectory)];
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const absolute = path.join(directory, entry.name);
      const relative = path.relative(root, absolute).split(path.sep).join("/");
      if (entry.isDirectory()) {
        if (!IGNORED_DIRECTORIES.has(entry.name) && !isIgnored(relative, true, rules)) await walk(absolute, rules);
      } else if (entry.isFile() && SOURCE_EXTENSIONS.has(path.extname(entry.name)) && !isIgnored(relative, false, rules)) {
        results.push(absolute);
      }
    }
  }

  await walk(root, []);
  return results.sort();
}
