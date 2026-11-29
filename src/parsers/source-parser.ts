
import ts from "typescript";
import path from "node:path";
import type { VariableReference } from "../types/index.js";

function unwrapExpression(expression: ts.Expression): ts.Expression {
  let current = expression;
  while (
    ts.isParenthesizedExpression(current)
    || ts.isAsExpression(current)
    || ts.isTypeAssertionExpression(current)
    || ts.isNonNullExpression(current)
    || ts.isSatisfiesExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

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
  const node = unwrapExpression(expression);
  return ts.isPropertyAccessExpression(node)
    && node.name.text === "env"
    && ts.isIdentifier(node.expression)
    && node.expression.text === "process";
}

function isImportMetaEnv(expression: ts.Expression): boolean {
  const node = unwrapExpression(expression);
  if (!ts.isPropertyAccessExpression(node) || node.name.text !== "env") return false;
  const base = node.expression;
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
  const normalizedFile = path.resolve(absoluteFile);
  const sourceFile = ts.createSourceFile(normalizedFile, source, ts.ScriptTarget.Latest, true, scriptKind);
  const references: VariableReference[] = [];
  const seen = new Set<string>();
  const relativeFile = path.relative(root, absoluteFile).split(path.sep).join("/");

  // Use TypeScript's binder to distinguish identifiers by lexical symbol.
  // A text-based alias set would incorrectly treat shadowed variables as aliases.
  const compilerOptions: ts.CompilerOptions = {
    allowJs: true,
    checkJs: false,
    noLib: true,
    noResolve: true,
    target: ts.ScriptTarget.Latest,
    skipLibCheck: true
  };
  const host = ts.createCompilerHost(compilerOptions);
  const originalGetSourceFile = host.getSourceFile.bind(host);
  host.getSourceFile = (requestedFile, languageVersion, onError, shouldCreateNewSourceFile) => {
    if (path.resolve(requestedFile) === normalizedFile) return sourceFile;
    return originalGetSourceFile(requestedFile, languageVersion, onError, shouldCreateNewSourceFile);
  };
  const program = ts.createProgram([normalizedFile], compilerOptions, host);
  const checker = program.getTypeChecker();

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

  function identifierSymbol(expression: ts.Expression): ts.Symbol | undefined {
    const node = unwrapExpression(expression);
    return ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
  }

  const environmentAliases = new Set<ts.Symbol>();
  const constDeclarations: ts.VariableDeclaration[] = [];

  function collectConstDeclarations(node: ts.Node): void {
    if (ts.isVariableDeclaration(node)
      && ts.isIdentifier(node.name)
      && node.initializer
      && ts.isVariableDeclarationList(node.parent)
      && (node.parent.flags & ts.NodeFlags.Const) !== 0) {
      constDeclarations.push(node);
    }
    ts.forEachChild(node, collectConstDeclarations);
  }

  collectConstDeclarations(sourceFile);

  // Resolve immutable aliases to a fixed point so chains such as
  // const env = process.env; const config = env; work independent of order.
  let aliasesChanged = true;
  while (aliasesChanged) {
    aliasesChanged = false;
    for (const declaration of constDeclarations) {
      const initializer = declaration.initializer;
      if (!initializer) continue;

      const isEnvironmentInitializer = isProcessEnv(initializer) || isImportMetaEnv(initializer);
      const initializerSymbol = identifierSymbol(initializer);

      if (!isEnvironmentInitializer && (!initializerSymbol || !environmentAliases.has(initializerSymbol))) {
        continue;
      }

      const declarationSymbol = checker.getSymbolAtLocation(declaration.name);
      if (declarationSymbol && !environmentAliases.has(declarationSymbol)) {
        environmentAliases.add(declarationSymbol);
        aliasesChanged = true;
      }
    }
  }

  function isEnvironmentAlias(expression: ts.Expression): boolean {
    const symbol = identifierSymbol(expression);
    return symbol !== undefined && environmentAliases.has(symbol);
  }

  function isEnvironmentObject(expression: ts.Expression): boolean {
    return isProcessEnv(expression) || isImportMetaEnv(expression) || isEnvironmentAlias(expression);
  }

  function visit(node: ts.Node): void {
    // Handle direct and aliased destructuring. The source property is the
    // environment-variable name, not the local binding name.
    if (ts.isVariableDeclaration(node)
      && node.initializer
      && isEnvironmentObject(node.initializer)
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

    if (ts.isPropertyAccessExpression(node) && isEnvironmentObject(node.expression)) {
      add(node.name.text, node);
    } else if (ts.isElementAccessExpression(node) && isEnvironmentObject(node.expression)) {
      const name = propertyName(node);
      if (name) add(name, node);
      else addDynamic(node);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return references;
}
