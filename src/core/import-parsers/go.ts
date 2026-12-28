import path from 'node:path';

import type { ScanResult } from '../../types/index.js';
import { readTextFile } from '../../utils/fs.js';
import type { ImportEdge } from '../import-graph.js';

export function clearGoModulePathCacheForTesting(): void {
  // Retained for source compatibility; module paths are read from the current file.
}

export async function parseGoImports(rootPath: string, scan: ScanResult): Promise<ImportEdge[]> {
  const targets = await buildGoPackageTargets(rootPath, scan);
  if (targets.size === 0) return [];
  const goFiles = scan.files.filter((file) => file.endsWith('.go'));
  const fileEdges = await Promise.all(goFiles.map((file) => readGoEdges(rootPath, file, targets)));
  return fileEdges.flat();
}

export async function extractGoImportEdgesForFile(
  rootPath: string,
  file: string,
  scan: ScanResult,
  modulePathOverride?: string,
): Promise<ImportEdge[]> {
  if (!file.endsWith('.go')) return [];
  const targets = await buildGoPackageTargets(rootPath, scan, modulePathOverride);
  return readGoEdges(rootPath, file, targets);
}

async function readGoEdges(
  rootPath: string,
  file: string,
  targets: Map<string, string>,
): Promise<ImportEdge[]> {
  const content = await readTextFile(path.join(rootPath, file));
  return content === undefined ? [] : extractGoImportEdges(content, file, targets);
}

// Associate each package with its nearest module, including nested sibling modules.
// Ambiguous duplicate module/package paths are intentionally left unresolved.
async function buildGoPackageTargets(
  rootPath: string,
  scan: ScanResult,
  rootOverride?: string,
): Promise<Map<string, string>> {
  const modules = new Map<string, string>();
  const moduleFiles = scan.files.filter((file) => path.posix.basename(file) === 'go.mod');
  await Promise.all(
    moduleFiles.map(async (file) => {
      const content = await readTextFile(path.join(rootPath, file));
      const name = content?.match(/^module\s+(\S+)/m)?.[1];
      if (name) modules.set(path.posix.dirname(file), name.replace(/^"|"$/g, ''));
    }),
  );
  if (rootOverride !== undefined) modules.set('.', rootOverride);
  const targets = new Map<string, string>();
  const ambiguous = new Set<string>();
  for (const [dir, file] of buildGoPackageRepresentatives(scan.files)) {
    let ancestor = dir;
    while (ancestor !== '.' && !modules.has(ancestor)) ancestor = path.posix.dirname(ancestor);
    const name = modules.get(ancestor);
    if (name === undefined) continue;
    const relative = path.posix.relative(ancestor, dir);
    const importPath = relative ? name + '/' + relative : name;
    if (targets.has(importPath)) ambiguous.add(importPath);
    targets.set(importPath, file);
  }
  for (const name of ambiguous) targets.delete(name);
  return targets;
}

function buildGoPackageRepresentatives(files: string[]): Map<string, string> {
  const representatives = new Map<string, string>();
  const filesByDir = new Map<string, string[]>();

  for (const file of files.filter((entry) => entry.endsWith('.go'))) {
    const dir = path.posix.dirname(file);
    const dirFiles = filesByDir.get(dir) ?? [];
    dirFiles.push(file);
    filesByDir.set(dir, dirFiles);
  }

  for (const [dir, dirFiles] of filesByDir.entries()) {
    representatives.set(dir, chooseGoPackageRepresentative(dir, dirFiles));
  }

  return representatives;
}

function chooseGoPackageRepresentative(dir: string, files: string[]): string {
  const sortedFiles = [...files].sort((left, right) => left.localeCompare(right));
  const dirName = path.posix.basename(dir);
  const sameNameFile = sortedFiles.find((file) => path.posix.basename(file) === `${dirName}.go`);

  if (sameNameFile !== undefined) {
    return sameNameFile;
  }

  return sortedFiles.find((file) => !file.endsWith('_test.go')) ?? sortedFiles[0]!;
}

function extractGoImportEdges(
  content: string,
  fromFile: string,
  packageTargets: Map<string, string>,
): ImportEdge[] {
  const imports = extractGoImportSpecifiers(content);
  const edges: ImportEdge[] = [];
  const seen = new Set<string>();

  for (const importPath of imports) {
    const target = packageTargets.get(importPath);
    if (target === undefined || target === fromFile || seen.has(target)) {
      continue;
    }

    seen.add(target);
    edges.push({ from: fromFile, to: target, specifiers: [importPath] });
  }

  return edges;
}

function extractGoImportSpecifiers(content: string): string[] {
  const imports: string[] = [];

  for (const match of content.matchAll(/import\s+"([^"]+)"/g)) {
    imports.push(match[1]!);
  }

  for (const block of content.matchAll(/import\s*\(([\s\S]*?)\)/g)) {
    for (const match of block[1]!.matchAll(/"([^"]+)"/g)) {
      imports.push(match[1]!);
    }
  }

  return [...new Set(imports)];
}
