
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

  // TypeScript's binder gives each lexical binding its own symbol, preventing
  // shadowed identifiers from inheriting another declaration's constant value.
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

  function identifierSymbol(expression: ts.Expression): ts.Symbol | undefined {
    const node = unwrapExpression(expression);
    return ts.isIdentifier(node) ? checker.getSymbolAtLocation(node) : undefined;
  }

  function isConstVariable(symbol: ts.Symbol): ts.VariableDeclaration | undefined {
    const declaration = symbol.valueDeclaration;
    if (!declaration || !ts.isVariableDeclaration(declaration)) return undefined;
    if (!ts.isIdentifier(declaration.name) || !declaration.initializer) return undefined;
    if (!ts.isVariableDeclarationList(declaration.parent)) return undefined;
    return (declaration.parent.flags & ts.NodeFlags.Const) !== 0 ? declaration : undefined;
  }

  // Resolve only expressions whose complete string value is provable without
  // executing user code. Unsupported expressions remain dynamic.
  function staticStringValue(
    expression: ts.Expression,
    resolving: Set<ts.Symbol> = new Set()
  ): string | null {
    const node = unwrapExpression(expression);

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      return node.text;
    }

    if (ts.isIdentifier(node)) {
      const symbol = checker.getSymbolAtLocation(node);
      if (!symbol || resolving.has(symbol)) return null;

      const declaration = isConstVariable(symbol);
      if (!declaration?.initializer) return null;

      resolving.add(symbol);
      const value = staticStringValue(declaration.initializer, resolving);
      resolving.delete(symbol);
      return value;
    }

    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticStringValue(node.left, resolving);
      if (left === null) return null;

      const right = staticStringValue(node.right, resolving);
      return right === null ? null : left + right;
    }

    if (ts.isTemplateExpression(node)) {
      let value = node.head.text;

      for (const span of node.templateSpans) {
        const substitution = staticStringValue(span.expression, resolving);
        if (substitution === null) return null;

        value += substitution + span.literal.text;
      }

      return value;
    }

    return null;
  }

  function destructuredPropertyName(element: ts.BindingElement): string | null {
    const property = element.propertyName;

    if (property) {
      if (ts.isIdentifier(property) || ts.isStringLiteral(property) || ts.isNumericLiteral(property)) {
        return property.text;
      }

      if (ts.isComputedPropertyName(property)) {
        return staticStringValue(property.expression);
      }

      return null;
    }

    return ts.isIdentifier(element.name) ? element.name.text : null;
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

  // Resolve immutable environment aliases to a fixed point.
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

  function isEnvironmentObject(expression: ts.Expression): boolean {
    if (isProcessEnv(expression) || isImportMetaEnv(expression)) return true;

    const symbol = identifierSymbol(expression);
    return symbol !== undefined && environmentAliases.has(symbol);
  }

  function visit(node: ts.Node): void {
    // Direct and aliased object destructuring.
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

        if (name !== null) add(name, element);
        else addDynamic(element);
      }
    }

    if (ts.isPropertyAccessExpression(node) && isEnvironmentObject(node.expression)) {
      add(node.name.text, node);
    } else if (ts.isElementAccessExpression(node) && isEnvironmentObject(node.expression)) {
      const name = node.argumentExpression
        ? staticStringValue(node.argumentExpression)
        : null;

      if (name !== null) add(name, node);
      else addDynamic(node);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return references;
}
