import { LinkValue, ListValue, NullValue, StringValue, Value, parseLinktext, type App, type TFile } from 'obsidian';

interface LinkContext { app: App; sourcePath: string }
interface Target { path: string; subpath: string }
const literalContexts = new WeakMap<LinkValue, LinkContext>();
export function rememberLinkLiteral(value: LinkValue, app: App, sourcePath: string): void {
  literalContexts.set(value, { app, sourcePath });
}
const withoutMd = (path: string) => path.replace(/\.md$/i, '').toLowerCase();
const cleanPath = (path: string): string => {
  const parts: string[] = [];
  for (const part of path.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') parts.pop(); else parts.push(part);
  }
  return parts.join('/');
};

/** One refresh/editor pass: no cached identities survive file moves or metadata updates. */
export class ColorComparison {
  private files: TFile[] | null = null;
  private byName = new Map<string, TFile[]>();
  private targets = new WeakMap<LinkValue, Map<string, Target | null>>();
  constructor(private app?: App) {}

  private candidates(path: string): TFile[] {
    if (!this.files) {
      this.files = this.app!.vault.getFiles();
      for (const file of this.files) {
        const name = file.path.slice(file.path.lastIndexOf('/') + 1).toLowerCase();
        for (const key of new Set([name, file.extension.toLowerCase() === 'md' ? withoutMd(name) : name])) {
          const matches = this.byName.get(key) ?? []; matches.push(file); this.byName.set(key, matches);
        }
      }
    }
    return path ? this.byName.get(path.slice(path.lastIndexOf('/') + 1).toLowerCase()) ?? [] : this.files;
  }

  private unambiguous(path: string, file: TFile, sourcePath: string, candidates: TFile[]): boolean {
    if (!path || path.startsWith('.') || path.startsWith('/')) return true;
    const key = withoutMd(cleanPath(path)), target = withoutMd(file.path);
    if (path.includes('/') && key === target) return true; // Explicit vault-relative path.
    const folder = sourcePath.slice(0, sourcePath.lastIndexOf('/') + 1);
    if (withoutMd(cleanPath(folder + path)) === target) return true; // Exact local destination.
    // getFirstLinkpathDest returns a best match, not an ambiguity flag. Never guess between suffix ties.
    return candidates.filter(candidate => {
      const candidatePath = withoutMd(candidate.path);
      return candidatePath === key || candidatePath.endsWith('/' + key);
    }).length <= 1;
  }

  target(value: LinkValue, sourcePath = ''): Target | null {
    const origin = literalContexts.get(value);
    this.app ??= origin?.app;
    if (!this.app || origin && origin.app !== this.app) return null;
    sourcePath = origin?.sourcePath ?? sourcePath;
    let cache = this.targets.get(value);
    if (!cache) { cache = new Map(); this.targets.set(value, cache); }
    if (cache.has(sourcePath)) return cache.get(sourcePath)!;
    cache.set(sourcePath, null);
    const serialized = value.toString();
    if (!serialized.startsWith('[[') || !serialized.endsWith(']]')) return null;
    const inner = serialized.slice(2, -2), alias = inner.lastIndexOf('|');
    const raw = alias < 0 ? inner : inner.slice(0, alias);
    const { path, subpath } = parseLinktext(raw);
    const candidates = this.candidates(path);
    const best = this.app.metadataCache.getFirstLinkpathDest(path, sourcePath);
    const choices = best ? [best, ...candidates.filter(file => file.path !== best.path)] : candidates;
    for (const file of choices) {
      if (!this.unambiguous(path, file, sourcePath, candidates)) continue;
      // Public LinkValue comparison keeps its own source context, including values returned by formulas.
      // A differently spelled, demonstrably resolved probe rules out native raw-text fallback for missing links.
      const probes = [file.path, file.extension.toLowerCase() === 'md' ? file.path.slice(0, -3) : './' + file.path, '/' + file.path];
      for (const probePath of probes) {
        if (probePath + subpath === raw) continue;
        if (this.app.metadataCache.getFirstLinkpathDest(probePath, '')?.path !== file.path) continue;
        const probe = LinkValue.parseFromString(this.app, `[[${probePath}${subpath}]]`, '');
        if (probe && Value.looseEquals(value, probe)) {
          const target = { path: file.path, subpath: subpath.toLowerCase() };
          cache.set(sourcePath, target); return target;
        }
      }
    }
    return null;
  }

  equal(left: Value | null, right: Value | null, sourcePath = '', depth = 0): boolean {
    if (depth > 32) return false;
    left ??= NullValue.value; right ??= NullValue.value;
    if (left instanceof LinkValue || right instanceof LinkValue) {
      if (!(left instanceof LinkValue && right instanceof LinkValue)) return false;
      this.app ??= literalContexts.get(right)?.app ?? literalContexts.get(left)?.app;
      const a = this.target(left, sourcePath), b = this.target(right, sourcePath);
      return Boolean(a && b && a.path === b.path && a.subpath === b.subpath && Value.looseEquals(left, right));
    }
    if (left instanceof ListValue || right instanceof ListValue) {
      if (!(left instanceof ListValue && right instanceof ListValue) || left.length() !== right.length()) return false;
      for (let i = 0; i < left.length(); i++) if (!this.equal(left.get(i), right.get(i), sourcePath, depth + 1)) return false;
      return true;
    }
    return Value.equals(left, right);
  }

  matches(value: Value | null, operand: Value, operator: '=' | 'contains', sourcePath = ''): boolean {
    if (operator === '=') return this.equal(value, operand, sourcePath);
    if (value instanceof ListValue) {
      for (let i = 0; i < value.length(); i++) if (this.equal(value.get(i), operand, sourcePath)) return true;
      return false;
    }
    return value instanceof StringValue && !(value instanceof LinkValue) && operand instanceof StringValue
      && !(operand instanceof LinkValue) && value.toString().includes(operand.toString());
  }
}
