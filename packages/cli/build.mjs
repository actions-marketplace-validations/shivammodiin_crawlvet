import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import ts from 'typescript';

const pkgDir = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(pkgDir, 'dist');
const schemasOutDir = path.join(pkgDir, 'schemas');
const repoSchemasDir = path.resolve(pkgDir, '..', '..', 'schemas');

// Runtime packages stay external so ESM bundles never try to inline CommonJS
// parser internals. They are declared in this package's dependencies and are
// therefore installed for every consumer (npx, global install, or workspace).
const external = ['undici', 'htmlparser2', 'fast-xml-parser', 'ipaddr.js', 'robots-parser'];
const schemaFiles = ['config.v1.schema.json', 'diff.v1.schema.json', 'report.v3.schema.json'];

export function normalizeLf(text) {
  return text.replace(/\r\n?/g, '\n');
}

export function normalizeFileToLf(filePath) {
  const normalized = normalizeLf(readFileSync(filePath, 'utf8'));
  if (normalized.includes('\r')) {
    throw new Error(`CR byte remained after LF normalization: ${filePath}`);
  }
  writeFileSync(filePath, normalized, 'utf8');
  return normalized;
}

export function assertBinShebang(filePath, content) {
  const text = content ?? readFileSync(filePath, 'utf8');
  if (!text.startsWith('#!/usr/bin/env node\n')) {
    throw new Error(`CLI binary must start with '#!/usr/bin/env node\\n': ${filePath}`);
  }
  if (text.includes('\r')) {
    throw new Error(`CLI binary contains CR bytes: ${filePath}`);
  }
}

export function assertSdkDeclarations(filePath, content) {
  if (content === undefined && !existsSync(filePath)) {
    throw new Error(`Missing SDK declaration bundle: ${filePath}`);
  }
  const text = content ?? readFileSync(filePath, 'utf8');
  if (text.trim() === '') {
    throw new Error(`SDK declaration bundle is empty: ${filePath}`);
  }
  if (text.includes('\r')) {
    throw new Error(`SDK declaration bundle contains CR bytes: ${filePath}`);
  }
  if (text.includes('@crawlvet/')) {
    throw new Error(`SDK declaration bundle leaked internal @crawlvet/ reference: ${filePath}`);
  }
  if (/^\s*import\s+.*from\s+['"]/m.test(text) || /^\s*export\s+.*from\s+['"]/m.test(text)) {
    throw new Error(`SDK declaration bundle contains unresolved module import/export: ${filePath}`);
  }
  if (text.includes('/// <reference')) {
    throw new Error(`SDK declaration bundle contains /// <reference leak: ${filePath}`);
  }
  if (/\burl:\s*URL\b/.test(text)) {
    throw new Error(`SDK declaration bundle leaked global URL type reference: ${filePath}`);
  }
  if (/\bBuffer\b/.test(text)) {
    throw new Error(`SDK declaration bundle leaked Node Buffer type reference: ${filePath}`);
  }
  const requiredExports = [
    'checkUrl',
    'checkDirectory',
    'CheckDirectoryOptions',
    'ObservationMode',
    'RedirectHop',
    'RobotsDirectiveConflict',
    'HreflangSummary',
    'RobotsDecisionReason',
    'RobotsDecisionTrace',
    'compareReports',
    'evaluatePolicy',
    'renderHtmlReport',
    'renderCheckHtmlReport',
    'renderDiffHtmlReport',
    'renderPortfolioHtmlReport',
    'renderReportCharts',
    'validateConfig',
    'resolveEffectivePolicy',
    'getPlaybook',
    'getAllPlaybooks',
    'CLI_VERSION',
  ];
  for (const name of requiredExports) {
    if (!new RegExp(`\\b${name}\\b`).test(text)) {
      throw new Error(`SDK declaration bundle missing expected export '${name}': ${filePath}`);
    }
  }
}

function toPosix(filePath) {
  return path.resolve(filePath).replace(/\\/g, '/');
}

function stripTsExt(filePath) {
  return filePath.replace(/\.d\.ts$|\.ts$|\.tsx$|\.mts$|\.cts$|\.js$|\.mjs$|\.cjs$/, '');
}

function isValueDeclaration(node) {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isVariableStatement(node) ||
    ts.isClassDeclaration(node) ||
    ts.isEnumDeclaration(node)
  );
}

function hasModifier(node, kind) {
  return Boolean(ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === kind));
}

function collectBoundTypeParams(node, into) {
  if ('typeParameters' in node && Array.isArray(node.typeParameters)) {
    for (const tp of node.typeParameters) {
      if (ts.isTypeParameterDeclaration(tp)) {
        into.add(tp.name.text);
      }
    }
  }
  if (ts.isMappedTypeNode(node) && node.typeParameter) {
    into.add(node.typeParameter.name.text);
  }
  if (ts.isInferTypeNode(node) && node.typeParameter) {
    into.add(node.typeParameter.name.text);
  }
}

function leftmostIdentifier(entityName) {
  let cur = entityName;
  while (ts.isQualifiedName(cur)) {
    cur = cur.left;
  }
  return cur;
}

function collectTypeRefs(rootNode) {
  const refs = new Set();
  function visit(node, bound) {
    let nextBound = bound;
    if (
      ts.isInterfaceDeclaration(node) ||
      ts.isTypeAliasDeclaration(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node) ||
      ts.isFunctionTypeNode(node) ||
      ts.isConstructorTypeNode(node) ||
      ts.isCallSignatureDeclaration(node) ||
      ts.isConstructSignatureDeclaration(node) ||
      ts.isMethodSignature(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isMappedTypeNode(node) ||
      ts.isConditionalTypeNode(node)
    ) {
      const local = new Set(bound);
      collectBoundTypeParams(node, local);
      if (local.size !== bound.size) {
        nextBound = local;
      }
    }

    if (ts.isConditionalTypeNode(node)) {
      visit(node.checkType, nextBound);
      visit(node.extendsType, nextBound);
      const trueBound = new Set(nextBound);
      (function findInfer(n) {
        if (ts.isInferTypeNode(n)) {
          trueBound.add(n.typeParameter.name.text);
        }
        ts.forEachChild(n, findInfer);
      })(node.extendsType);
      visit(node.trueType, trueBound);
      visit(node.falseType, nextBound);
      return;
    }

    if (ts.isTypeReferenceNode(node)) {
      const id = leftmostIdentifier(node.typeName);
      if (!nextBound.has(id.text)) {
        refs.add(id.text);
      }
      if (node.typeArguments) {
        for (const arg of node.typeArguments) {
          visit(arg, nextBound);
        }
      }
      return;
    }

    if (ts.isTypeQueryNode(node)) {
      const id = leftmostIdentifier(node.exprName);
      if (!nextBound.has(id.text)) {
        refs.add(id.text);
      }
      return;
    }

    if (ts.isExpressionWithTypeArguments(node)) {
      if (ts.isIdentifier(node.expression) && !nextBound.has(node.expression.text)) {
        refs.add(node.expression.text);
      }
      if (node.typeArguments) {
        for (const arg of node.typeArguments) {
          visit(arg, nextBound);
        }
      }
      return;
    }

    if (ts.isComputedPropertyName(node) && ts.isIdentifier(node.expression)) {
      refs.add(node.expression.text);
      return;
    }

    ts.forEachChild(node, (child) => visit(child, nextBound));
  }
  visit(rootNode, new Set());
  return refs;
}

function rewriteDeclaration(node, selfRename, refRenames, isValue) {
  const transformer = (context) => {
    const { factory } = context;

    function visitTypeNode(n, bound) {
      let nextBound = bound;
      if (
        ts.isInterfaceDeclaration(n) ||
        ts.isTypeAliasDeclaration(n) ||
        ts.isFunctionDeclaration(n) ||
        ts.isClassDeclaration(n) ||
        ts.isFunctionTypeNode(n) ||
        ts.isConstructorTypeNode(n) ||
        ts.isCallSignatureDeclaration(n) ||
        ts.isConstructSignatureDeclaration(n) ||
        ts.isMethodSignature(n) ||
        ts.isMethodDeclaration(n) ||
        ts.isMappedTypeNode(n) ||
        ts.isConditionalTypeNode(n)
      ) {
        const local = new Set(bound);
        collectBoundTypeParams(n, local);
        if (local.size !== bound.size) {
          nextBound = local;
        }
      }

      if (ts.isConditionalTypeNode(n)) {
        const checkType = visitTypeNode(n.checkType, nextBound);
        const extendsType = visitTypeNode(n.extendsType, nextBound);
        const trueBound = new Set(nextBound);
        (function findInfer(inner) {
          if (ts.isInferTypeNode(inner)) {
            trueBound.add(inner.typeParameter.name.text);
          }
          ts.forEachChild(inner, findInfer);
        })(n.extendsType);
        const trueType = visitTypeNode(n.trueType, trueBound);
        const falseType = visitTypeNode(n.falseType, nextBound);
        return factory.updateConditionalTypeNode(n, checkType, extendsType, trueType, falseType);
      }

      if (ts.isTypeReferenceNode(n)) {
        const renameEntity = (entity) => {
          if (ts.isIdentifier(entity)) {
            const replacement = !nextBound.has(entity.text)
              ? refRenames.get(entity.text)
              : undefined;
            return replacement ? factory.createIdentifier(replacement) : entity;
          }
          return factory.updateQualifiedName(entity, renameEntity(entity.left), entity.right);
        };
        const typeName = renameEntity(n.typeName);
        const typeArguments = n.typeArguments
          ? factory.createNodeArray(n.typeArguments.map((arg) => visitTypeNode(arg, nextBound)))
          : undefined;
        return factory.updateTypeReferenceNode(n, typeName, typeArguments);
      }

      if (ts.isTypeQueryNode(n)) {
        const renameEntity = (entity) => {
          if (ts.isIdentifier(entity)) {
            const replacement = !nextBound.has(entity.text)
              ? refRenames.get(entity.text)
              : undefined;
            return replacement ? factory.createIdentifier(replacement) : entity;
          }
          return factory.updateQualifiedName(entity, renameEntity(entity.left), entity.right);
        };
        return factory.updateTypeQueryNode(n, renameEntity(n.exprName), n.typeArguments);
      }

      if (ts.isExpressionWithTypeArguments(n)) {
        const expr =
          ts.isIdentifier(n.expression) &&
          !nextBound.has(n.expression.text) &&
          refRenames.has(n.expression.text)
            ? factory.createIdentifier(refRenames.get(n.expression.text))
            : n.expression;
        const typeArguments = n.typeArguments
          ? factory.createNodeArray(n.typeArguments.map((arg) => visitTypeNode(arg, nextBound)))
          : undefined;
        return factory.updateExpressionWithTypeArguments(n, expr, typeArguments);
      }

      if (ts.isComputedPropertyName(n) && ts.isIdentifier(n.expression)) {
        const replacement = refRenames.get(n.expression.text);
        if (replacement) {
          return factory.updateComputedPropertyName(n, factory.createIdentifier(replacement));
        }
        return n;
      }

      return ts.visitEachChild(n, (child) => visitTypeNode(child, nextBound), context);
    }

    return (root) => {
      const stripped = ts.canHaveModifiers(root)
        ? (ts.getModifiers(root) ?? []).filter(
            (m) =>
              m.kind !== ts.SyntaxKind.ExportKeyword && m.kind !== ts.SyntaxKind.DefaultKeyword,
          )
        : [];
      const hasDeclare = stripped.some((m) => m.kind === ts.SyntaxKind.DeclareKeyword);
      const modifiers =
        isValue && !hasDeclare
          ? [factory.createModifier(ts.SyntaxKind.DeclareKeyword), ...stripped]
          : stripped;

      if (ts.isInterfaceDeclaration(root)) {
        const name = selfRename ? factory.createIdentifier(selfRename) : root.name;
        const body = visitTypeNode(root, new Set());
        return factory.updateInterfaceDeclaration(
          body,
          modifiers,
          name,
          body.typeParameters,
          body.heritageClauses,
          body.members,
        );
      }
      if (ts.isTypeAliasDeclaration(root)) {
        const name = selfRename ? factory.createIdentifier(selfRename) : root.name;
        const body = visitTypeNode(root, new Set());
        return factory.updateTypeAliasDeclaration(
          body,
          modifiers,
          name,
          body.typeParameters,
          body.type,
        );
      }
      if (ts.isFunctionDeclaration(root)) {
        const name = selfRename && root.name ? factory.createIdentifier(selfRename) : root.name;
        const body = visitTypeNode(root, new Set());
        return factory.updateFunctionDeclaration(
          body,
          modifiers,
          body.asteriskToken,
          name,
          body.typeParameters,
          body.parameters,
          body.type,
          body.body,
        );
      }
      if (ts.isVariableStatement(root)) {
        const declList = root.declarationList;
        const newDecls = declList.declarations.map((decl) => {
          const name =
            selfRename && ts.isIdentifier(decl.name)
              ? factory.createIdentifier(selfRename)
              : decl.name;
          const type = decl.type ? visitTypeNode(decl.type, new Set()) : undefined;
          return factory.updateVariableDeclaration(
            decl,
            name,
            decl.exclamationToken,
            type,
            decl.initializer,
          );
        });
        return factory.updateVariableStatement(
          root,
          modifiers,
          factory.updateVariableDeclarationList(declList, newDecls),
        );
      }
      if (ts.isClassDeclaration(root)) {
        const name = selfRename && root.name ? factory.createIdentifier(selfRename) : root.name;
        const body = visitTypeNode(root, new Set());
        return factory.updateClassDeclaration(
          body,
          modifiers,
          name,
          body.typeParameters,
          body.heritageClauses,
          body.members,
        );
      }
      if (ts.isEnumDeclaration(root)) {
        const name = selfRename ? factory.createIdentifier(selfRename) : root.name;
        return factory.updateEnumDeclaration(root, modifiers, name, root.members);
      }
      return visitTypeNode(root, new Set());
    };
  };

  const result = ts.transform(node, [transformer]);
  const transformed = result.transformed[0];
  result.dispose();
  return transformed;
}

function bundleSdkDeclarations(entryPath, outFilePath) {
  const compilerOptions = {
    target: ts.ScriptTarget.ES2023,
    lib: ['lib.es2023.d.ts'],
    module: ts.ModuleKind.NodeNext,
    moduleResolution: ts.ModuleResolutionKind.NodeNext,
    strict: true,
    noUncheckedIndexedAccess: true,
    noImplicitOverride: true,
    noFallthroughCasesInSwitch: true,
    verbatimModuleSyntax: true,
    erasableSyntaxOnly: true,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    isolatedModules: true,
    skipLibCheck: true,
    declaration: true,
    emitDeclarationOnly: true,
    noEmit: false,
    types: ['node'],
  };

  const packagesDir = path.resolve(pkgDir, '..');
  const rootEntries = [
    path.resolve(entryPath),
    path.join(packagesDir, 'core', 'src', 'index.ts'),
    path.join(packagesDir, 'checker', 'src', 'index.ts'),
    path.join(packagesDir, 'diff', 'src', 'index.ts'),
    path.join(packagesDir, 'playbooks', 'src', 'index.ts'),
  ];
  const program = ts.createProgram(rootEntries, compilerOptions);
  const emitted = new Map();
  const emitResult = program.emit(
    undefined,
    (fileName, data) => {
      emitted.set(toPosix(fileName), normalizeLf(data));
    },
    undefined,
    true,
  );
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .concat(emitResult.diagnostics)
    .filter((d) => d.category === ts.DiagnosticCategory.Error);
  if (diagnostics.length > 0) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => pkgDir,
      getCanonicalFileName: (f) => f,
      getNewLine: () => '\n',
    });
    throw new Error(`Failed to emit SDK declarations:\n${formatted}`);
  }

  const emittedByStem = new Map();
  for (const key of emitted.keys()) {
    emittedByStem.set(stripTsExt(key), key);
  }

  function resolveModuleKey(specifier, fromDtsPath) {
    const containingFile = fromDtsPath.replace(/\.d\.ts$/, '.ts');
    const resolved = ts.resolveModuleName(specifier, containingFile, compilerOptions, ts.sys);
    const resolvedFile = resolved.resolvedModule?.resolvedFileName;
    if (!resolvedFile) {
      return undefined;
    }
    const candidate = existsSync(resolvedFile) ? realpathSync(resolvedFile) : resolvedFile;
    return (
      emittedByStem.get(stripTsExt(toPosix(candidate))) ??
      emittedByStem.get(stripTsExt(toPosix(resolvedFile)))
    );
  }

  const modules = new Map();
  for (const [key, content] of emitted) {
    const sf = ts.createSourceFile(key, content, ts.ScriptTarget.ES2023, true, ts.ScriptKind.TS);
    const declarations = new Map();
    const imports = new Map();
    const exports = new Map();
    const exportStars = [];

    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
        const targetKey = resolveModuleKey(stmt.moduleSpecifier.text, key);
        if (!targetKey || !stmt.importClause?.namedBindings) continue;
        if (ts.isNamedImports(stmt.importClause.namedBindings)) {
          for (const el of stmt.importClause.namedBindings.elements) {
            imports.set(el.name.text, {
              moduleKey: targetKey,
              exportName: el.propertyName?.text ?? el.name.text,
            });
          }
        }
        continue;
      }

      if (ts.isExportDeclaration(stmt)) {
        if (stmt.moduleSpecifier && ts.isStringLiteral(stmt.moduleSpecifier)) {
          const targetKey = resolveModuleKey(stmt.moduleSpecifier.text, key);
          if (!targetKey) continue;
          if (!stmt.exportClause) {
            exportStars.push(targetKey);
          } else if (ts.isNamedExports(stmt.exportClause)) {
            for (const el of stmt.exportClause.elements) {
              exports.set(el.name.text, {
                moduleKey: targetKey,
                exportName: el.propertyName?.text ?? el.name.text,
                isTypeOnly: Boolean(stmt.isTypeOnly || el.isTypeOnly),
              });
            }
          }
        } else if (stmt.exportClause && ts.isNamedExports(stmt.exportClause)) {
          for (const el of stmt.exportClause.elements) {
            const localName = el.propertyName?.text ?? el.name.text;
            exports.set(el.name.text, {
              localName,
              isTypeOnly: Boolean(stmt.isTypeOnly || el.isTypeOnly),
            });
          }
        }
        continue;
      }

      if (
        ts.isInterfaceDeclaration(stmt) ||
        ts.isTypeAliasDeclaration(stmt) ||
        ts.isClassDeclaration(stmt) ||
        ts.isEnumDeclaration(stmt)
      ) {
        const name = stmt.name?.text;
        if (!name) continue;
        const existing = declarations.get(name);
        if (existing) {
          existing.nodes.push(stmt);
        } else {
          declarations.set(name, {
            nodes: [stmt],
            sourceFile: sf,
            isValue: isValueDeclaration(stmt),
          });
        }
        if (hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) {
          exports.set(name, { localName: name, isTypeOnly: !isValueDeclaration(stmt) });
        }
      } else if (ts.isFunctionDeclaration(stmt) && stmt.name) {
        const name = stmt.name.text;
        const existing = declarations.get(name);
        if (existing) {
          existing.nodes.push(stmt);
        } else {
          declarations.set(name, {
            nodes: [stmt],
            sourceFile: sf,
            isValue: true,
          });
        }
        if (hasModifier(stmt, ts.SyntaxKind.ExportKeyword)) {
          exports.set(name, { localName: name, isTypeOnly: false });
        }
      } else if (ts.isVariableStatement(stmt)) {
        const isExported = hasModifier(stmt, ts.SyntaxKind.ExportKeyword);
        for (const decl of stmt.declarationList.declarations) {
          if (!ts.isIdentifier(decl.name)) continue;
          const name = decl.name.text;
          declarations.set(name, {
            nodes: [stmt],
            sourceFile: sf,
            isValue: true,
          });
          if (isExported) {
            exports.set(name, { localName: name, isTypeOnly: false });
          }
        }
      }
    }

    modules.set(key, { key, sf, declarations, imports, exports, exportStars });
  }

  function resolveSymbol(moduleKey, exportName, visited = new Set()) {
    const visitKey = `${moduleKey}::${exportName}`;
    if (visited.has(visitKey)) return undefined;
    visited.add(visitKey);
    const mod = modules.get(moduleKey);
    if (!mod) return undefined;

    const exp = mod.exports.get(exportName);
    if (exp) {
      if (exp.localName !== undefined) {
        if (mod.declarations.has(exp.localName)) {
          return { moduleKey, declName: exp.localName };
        }
        const imp = mod.imports.get(exp.localName);
        if (imp) {
          return resolveSymbol(imp.moduleKey, imp.exportName, visited);
        }
      } else {
        return resolveSymbol(exp.moduleKey, exp.exportName, visited);
      }
    }

    for (const starKey of mod.exportStars) {
      const found = resolveSymbol(starKey, exportName, visited);
      if (found) return found;
    }

    if (mod.declarations.has(exportName)) {
      return { moduleKey, declName: exportName };
    }
    return undefined;
  }

  const entryKey = emittedByStem.get(stripTsExt(toPosix(entryPath)));
  if (!entryKey) {
    throw new Error(`Entry declaration was not emitted for ${entryPath}`);
  }
  const entryMod = modules.get(entryKey);

  const declId = (mKey, dName) => `${mKey}::${dName}`;
  const publicExports = [];
  const usedNames = new Set();
  const assignedNames = new Map();
  const reachable = new Map();
  const queue = [];

  function registerSymbol(target, preferredName) {
    const id = declId(target.moduleKey, target.declName);
    if (assignedNames.has(id)) return assignedNames.get(id);
    const mod = modules.get(target.moduleKey);
    const decl = mod?.declarations.get(target.declName);
    if (!decl) {
      throw new Error(`Declaration not found for ${id}`);
    }
    let name = preferredName ?? target.declName;
    if (usedNames.has(name)) {
      let suffix = 2;
      while (usedNames.has(`${name}_${suffix}`)) {
        suffix += 1;
      }
      name = `${name}_${suffix}`;
    }
    usedNames.add(name);
    assignedNames.set(id, name);
    reachable.set(id, { ...target, decl, assignedName: name });
    queue.push(id);
    return name;
  }

  // Reserve exact public export names from sdk.ts first.
  for (const [exportName, expInfo] of entryMod.exports) {
    const target = resolveSymbol(entryKey, exportName);
    if (!target) {
      throw new Error(`Could not resolve SDK export '${exportName}'`);
    }
    const mod = modules.get(target.moduleKey);
    const decl = mod?.declarations.get(target.declName);
    if (!decl) {
      throw new Error(`Missing declaration for SDK export '${exportName}'`);
    }
    const isTypeOnly = expInfo.isTypeOnly || !decl.isValue;
    const assignedName = registerSymbol(target, exportName);
    publicExports.push({ exportName, assignedName, isTypeOnly });
  }

  // Transitively collect all referenced internal declarations.
  while (queue.length > 0) {
    const id = queue.shift();
    const item = reachable.get(id);
    const mod = modules.get(item.moduleKey);
    const refs = new Set();
    for (const node of item.decl.nodes) {
      for (const refName of collectTypeRefs(node)) {
        refs.add(refName);
      }
    }
    const refRenames = new Map();

    for (const refName of refs) {
      let target;
      const imp = mod.imports.get(refName);
      if (imp) {
        target = resolveSymbol(imp.moduleKey, imp.exportName);
      } else if (mod.declarations.has(refName)) {
        target = { moduleKey: item.moduleKey, declName: refName };
      }
      if (!target) continue;
      const assigned = registerSymbol(target);
      if (assigned !== refName) {
        refRenames.set(refName, assigned);
      }
    }
    item.refRenames = refRenames;
  }

  const printer = ts.createPrinter({ removeComments: false, newLine: ts.NewLineKind.LineFeed });
  const chunks = [];
  for (const item of reachable.values()) {
    const selfRename = item.assignedName !== item.declName ? item.assignedName : undefined;
    for (const node of item.decl.nodes) {
      const transformed = rewriteDeclaration(node, selfRename, item.refRenames, item.decl.isValue);
      const printed = printer.printNode(ts.EmitHint.Unspecified, transformed, item.decl.sourceFile);
      chunks.push(printed.trim());
    }
  }

  const valueExports = publicExports
    .filter((e) => !e.isTypeOnly)
    .sort((a, b) => a.exportName.localeCompare(b.exportName))
    .map((e) =>
      e.assignedName === e.exportName ? e.exportName : `${e.assignedName} as ${e.exportName}`,
    );
  const typeExports = publicExports
    .filter((e) => e.isTypeOnly)
    .sort((a, b) => a.exportName.localeCompare(b.exportName))
    .map((e) =>
      e.assignedName === e.exportName ? e.exportName : `${e.assignedName} as ${e.exportName}`,
    );

  const header = [
    '/**',
    ' * Self-contained TypeScript declarations for the CrawlVet SDK (`crawlvet`).',
    ' * Generated during `packages/cli/build.mjs` — zero internal workspace imports.',
    ' */',
  ].join('\n');

  const exportLines = [];
  if (valueExports.length > 0) {
    exportLines.push(`export {\n  ${valueExports.join(',\n  ')},\n};`);
  }
  if (typeExports.length > 0) {
    exportLines.push(`export type {\n  ${typeExports.join(',\n  ')},\n};`);
  }

  const output = normalizeLf(`${header}\n\n${chunks.join('\n\n')}\n\n${exportLines.join('\n')}\n`)
    .replace(/(\btype RawResponse = \{[\s\S]*?\bbody:\s*)Buffer;/, '$1Uint8Array;')
    .replace(
      /\btype Transport = \(url: URL, opts: TransportOptions\) => Promise<RawResponse>;/,
      [
        'interface SdkUrlLike {',
        '    readonly href: string;',
        '    readonly protocol: string;',
        '    readonly host: string;',
        '    readonly hostname: string;',
        '    readonly port: string;',
        '    readonly pathname: string;',
        '    readonly search: string;',
        '    readonly hash: string;',
        '    readonly origin: string;',
        '    toString(): string;',
        '}',
        '',
        'type Transport = (url: SdkUrlLike, opts: TransportOptions) => Promise<RawResponse>;',
      ].join('\n'),
    );
  writeFileSync(outFilePath, output, 'utf8');
  assertSdkDeclarations(outFilePath, output);
  return output;
}

export async function runBuild() {
  rmSync(distDir, { recursive: true, force: true });
  rmSync(schemasOutDir, { recursive: true, force: true });

  await build({
    absWorkingDir: pkgDir,
    entryPoints: ['src/bin.ts'],
    outfile: 'dist/bin.js',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    banner: { js: '#!/usr/bin/env node' },
    external,
    legalComments: 'none',
    logLevel: 'info',
  });

  await build({
    absWorkingDir: pkgDir,
    entryPoints: ['src/sdk.ts'],
    outfile: 'dist/sdk.js',
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external,
    legalComments: 'none',
    logLevel: 'info',
  });

  const binPath = path.join(distDir, 'bin.js');
  const binText = normalizeFileToLf(binPath);
  assertBinShebang(binPath, binText);
  normalizeFileToLf(path.join(distDir, 'sdk.js'));
  bundleSdkDeclarations(path.join(pkgDir, 'src', 'sdk.ts'), path.join(distDir, 'sdk.d.ts'));

  mkdirSync(schemasOutDir, { recursive: true });
  for (const file of schemaFiles) {
    const schemaText = normalizeLf(readFileSync(path.join(repoSchemasDir, file), 'utf8'));
    if (schemaText.includes('\r')) {
      throw new Error(`CR byte remained after LF normalization: ${file}`);
    }
    writeFileSync(path.join(schemasOutDir, file), schemaText, 'utf8');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runBuild();
}
