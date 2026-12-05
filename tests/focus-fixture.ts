import { MarkdownView, TFile, type App, type WorkspaceLeaf } from 'obsidian';

/** Public workspace/vault event contract double; focus and DOM remain real. */
export function focusFixture() {
  type Listener = (...args: any[]) => void;
  const events = new Map<string, Set<Listener>>();
  const on = (name: string, listener: Listener) => {
    const listeners = events.get(name) ?? new Set<Listener>(); events.set(name, listeners); listeners.add(listener);
    return { name, listener };
  };
  const offref = (ref: { name: string; listener: Listener }) => events.get(ref.name)?.delete(ref.listener);
  const emit = (name: string, ...args: unknown[]) => { for (const listener of events.get(name) ?? []) listener(...args); };
  const files = new Map<string, TFile>(), views: MarkdownView[] = [];
  let active: MarkdownView | null = null;
  let staleFileReads = 0;
  const app = {
    workspace: {
      on, offref, trigger: emit,
      iterateAllLeaves(callback: (leaf: { view: MarkdownView }) => void) { for (const view of views) callback({ view }); },
      getActiveViewOfType() { return active; },
      getActiveFile() { staleFileReads++; return [...files.values()][0] ?? null; }
    },
    vault: { on, offref, getAbstractFileByPath(path: string) { return files.get(path) ?? null; } }
  } as unknown as App;
  const note = (doc: Document, path: string) => {
    const file = Object.assign(new TFile(), { path, extension: 'md' }); files.set(path, file);
    const view = new MarkdownView({} as WorkspaceLeaf); view.file = file;
    view.containerEl = doc.createElement('section'); view.containerEl.tabIndex = -1;
    const input = doc.createElement('textarea'); view.containerEl.append(input); doc.body.append(view.containerEl);
    views.push(view);
    return { view, input, file };
  };
  return { app, note, files, views, emit, active(view: MarkdownView | null) { active = view; },
    listeners: () => [...events.values()].reduce((sum, set) => sum + set.size, 0), staleFileReads: () => staleFileReads };
}
