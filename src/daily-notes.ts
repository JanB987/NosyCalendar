import { moment, normalizePath, type TFile, type Vault } from 'obsidian';
import { isRecord } from './unknown';
import type Moment from 'moment';

// Obsidian exports the callable Moment factory with a namespace type.
const localMoment = moment as unknown as typeof Moment;

interface DailyNotePaths { folder: string; format: string }
const defaultPaths: DailyNotePaths = { folder: '', format: 'YYYY-MM-DD' };

async function readDailyNotePaths(vault: Vault): Promise<DailyNotePaths | null> {
  const path = normalizePath(`${vault.configDir}/daily-notes.json`);
  try {
    if (!await vault.adapter.exists(path)) return defaultPaths;
    const value: unknown = JSON.parse(await vault.adapter.read(path));
    if (!isRecord(value) || (value.folder != null && typeof value.folder !== 'string')
      || (value.format != null && typeof value.format !== 'string')) return null;
    return { folder: value.folder ?? '', format: value.format || defaultPaths.format };
  } catch {
    return null;
  }
}

export class DailyNoteResolver {
  private paths: DailyNotePaths | null = null;
  private generation = 0;
  private listeners = new Set<() => void>();
  private creating = new Map<string, Promise<TFile>>();

  constructor(private vault: Vault, private pattern = '') {}

  async refresh(): Promise<void> {
    const generation = ++this.generation;
    const override = this.pattern.replace(/\.md$/i, '');
    const paths = override ? { folder: '', format: override } : await readDailyNotePaths(this.vault);
    if (generation !== this.generation || (paths?.folder === this.paths?.folder && paths?.format === this.paths?.format)) return;
    this.paths = paths;
    this.notifyChange();
  }

  setPattern(pattern: string): Promise<void> {
    this.pattern = pattern.trim();
    return this.refresh();
  }

  expectedPath(date: Date): string | null {
    if (!this.paths) return null;
    const { folder, format } = this.paths;
    // FullCalendar supplies the displayed day as a local Date.
    const name = localMoment(date).format(format);
    if (!name) return null;
    const path = normalizePath(`${folder}/${name.toLowerCase().endsWith('.md') ? name : name + '.md'}`);
    return path.split('/').some(part => part === '.' || part === '..') ? null : path;
  }

  getOrCreate(path: string): Promise<TFile> {
    const existing = this.vault.getFileByPath(path);
    if (existing) return Promise.resolve(existing);
    const pending = this.creating.get(path);
    if (pending) return pending;
    const creation = this.createNote(path).finally(() => this.creating.delete(path));
    this.creating.set(path, creation);
    return creation;
  }

  private async createNote(path: string): Promise<TFile> {
    let folder = '';
    for (const part of path.split('/').slice(0, -1)) {
      folder = folder ? `${folder}/${part}` : part;
      if (this.vault.getFolderByPath(folder)) continue;
      try {
        await this.vault.createFolder(folder);
      } catch (error) {
        // Another note or Obsidian may have created the same folder meanwhile.
        if (!this.vault.getFolderByPath(folder)) throw error;
      }
    }

    let file: TFile;
    try {
      file = this.vault.getFileByPath(path) ?? await this.vault.create(path, '');
    } catch (error) {
      const existing = this.vault.getFileByPath(path);
      if (!existing) throw error;
      file = existing;
    }
    this.notifyChange();
    return file;
  }

  href(path: string): string {
    return `obsidian://open?vault=${encodeURIComponent(this.vault.getName())}&file=${encodeURIComponent(path)}`;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  notifyChange(): void {
    for (const listener of this.listeners) listener();
  }
}
