import ts from "typescript";
import path from "node:path";
import type { VariableReference } from "../types/index.js";

function propertyName(node: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) {
    const argument = node.argumentExpression;
    if (argument && (ts.isStringLiteral(argument) || ts.isNoSubstitutionTemplateLiteral(argument))) {
      return argument.text;
    }
  }
  return null;
}

function isProcessEnv(expression: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(expression)
    && expression.name.text === "env"
    && ts.isIdentifier(expression.expression)
    && expression.expression.text === "process";
}

function isImportMetaEnv(expression: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(expression) || expression.name.text !== "env") return false;
  const base = expression.expression;
  return ts.isMetaProperty(base)
    && base.keywordToken === ts.SyntaxKind.ImportKeyword
    && base.name.text === "meta";
}

export function extractReferences(source: string, absoluteFile: string, root: string): VariableReference[] {
  const fileName = path.basename(absoluteFile);
  const scriptKind = /\.tsx$/.test(fileName) ? ts.ScriptKind.TSX
    : /\.(jsx)$/.test(fileName) ? ts.ScriptKind.JSX
    : /\.(js|mjs|cjs)$/.test(fileName) ? ts.ScriptKind.JS
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(absoluteFile, source, ts.ScriptTarget.Latest, true, scriptKind);
  const references: VariableReference[] = [];
  const seen = new Set<string>();
  const relativeFile = path.relative(root, absoluteFile).split(path.sep).join("/");

  function add(name: string, node: ts.Node): void {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const key = `static:${name}:${line}:${relativeFile}`;
    if (seen.has(key)) return;
    seen.add(key);
    references.push({ name, file: relativeFile, line: line + 1, access: "static" });
  }

  function addDynamic(node: ts.Node): void {
    const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    const key = `dynamic:${line}:${relativeFile}`;
    if (seen.has(key)) return;
    seen.add(key);
    references.push({ name: "<dynamic>", file: relativeFile, line: line + 1, access: "dynamic" });
  }

  function destructuredPropertyName(element: ts.BindingElement): string | null {
    const property = element.propertyName;
    if (property) {
      if (ts.isIdentifier(property) || ts.isStringLiteral(property) || ts.isNumericLiteral(property)) {
        return property.text;
      }
      if (ts.isComputedPropertyName(property)) {
        const expression = property.expression;
        if (ts.isStringLiteral(expression) || ts.isNoSubstitutionTemplateLiteral(expression)) {
          return expression.text;
        }
      }
      return null;
    }

    return ts.isIdentifier(element.name) ? element.name.text : null;
  }

  function visit(node: ts.Node): void {
    // Handle: const { API_KEY, DB_URL: DATABASE_URL } = process.env
    // The source property is the environment-variable name, not the local alias.
    if (ts.isVariableDeclaration(node)
      && node.initializer
      && isProcessEnv(node.initializer)
      && ts.isObjectBindingPattern(node.name)) {
      for (const element of node.name.elements) {
        if (element.dotDotDotToken) {
          addDynamic(element);
          continue;
        }
        const name = destructuredPropertyName(element);
        if (name) add(name, element);
        else addDynamic(element);
      }
    }
    if (ts.isPropertyAccessExpression(node) && isProcessEnv(node.expression)) {
      add(node.name.text, node);
    } else if (ts.isElementAccessExpression(node) && isProcessEnv(node.expression)) {
      const name = propertyName(node);
      if (name) add(name, node);
      else addDynamic(node);
    } else if (ts.isPropertyAccessExpression(node) && isImportMetaEnv(node.expression)) {
      add(node.name.text, node);
    } else if (ts.isElementAccessExpression(node) && isImportMetaEnv(node.expression)) {
      const name = propertyName(node);
      if (name) add(name, node);
      else addDynamic(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return references;
}
