import { MarkdownView, type App } from 'obsidian';

interface FocusDocument {
  interaction: Element | null;
  blurred: boolean;
  dispose: () => void;
}

/** One plugin-wide observer. An active workspace file is never sufficient evidence of focus. */
export class FocusedNoteTracker {
  private documents = new Map<Document, FocusDocument>();
  private calendars = new Set<HTMLElement>();
  private listeners = new Set<(path: string | null) => void>();
  private cleanup: (() => void)[] = [];
  private current: Document | null;
  private pending = false;
  private disposed = false;
  private path: string | null = null;

  constructor(private app: App, private mainDocument: Document | null) {
    this.current = mainDocument;
    const workspace = app.workspace;
    const refresh = () => { this.scanWindows(); this.reconcile(); this.queue(); };
    for (const ref of [workspace.on('active-leaf-change', refresh), workspace.on('file-open', refresh), workspace.on('layout-change', refresh)]) {
      this.cleanup.push(() => workspace.offref(ref));
    }
    const opened = workspace.on('window-open', (_workspaceWindow, win) => { this.watch(win.document); this.queue(); });
    const closed = workspace.on('window-close', (_workspaceWindow, win) => { this.forget(win.document); this.queue(); });
    this.cleanup.push(() => workspace.offref(opened), () => workspace.offref(closed));
    for (const ref of [app.vault.on('rename', () => this.reconcile()), app.vault.on('delete', () => this.reconcile())]) {
      this.cleanup.push(() => app.vault.offref(ref));
    }
    this.scanWindows(); this.reconcile();
  }

  private scanWindows(): void {
    if (this.disposed) return;
    const present = new Set<Document>(this.mainDocument ? [this.mainDocument] : []);
    this.app.workspace.iterateAllLeaves(leaf => present.add(leaf.view.containerEl.ownerDocument));
    for (const root of this.calendars) present.add(root.ownerDocument);
    for (const doc of present) this.watch(doc);
    for (const doc of this.documents.keys()) if (!present.has(doc) || doc.defaultView?.closed) this.forget(doc);
    if (!this.current?.hasFocus()) this.current = [...this.documents.keys()].find(doc => doc.hasFocus() && !this.documents.get(doc)?.blurred) ?? null;
  }

  private watch(doc: Document): void {
    if (this.disposed || this.documents.has(doc)) return;
    const win = doc.defaultView;
    if (!win || win.closed) return;
    const state: FocusDocument = { interaction: null, blurred: false, dispose: () => {} };
    this.documents.set(doc, state);
    const targetElement = (target: EventTarget | null): Element | null => {
      const node = target as Node | null;
      return node?.nodeType === 1 ? node as Element : node?.parentElement ?? null;
    };
    const interact = (event: Event) => {
      this.current = doc; state.interaction = targetElement(event.target);
      // A click on a non-focusable calendar/control must not retain a stale editor activeElement.
      this.reconcile(); this.queue();
    };
    const leave = () => { state.interaction = null; this.setPath(null); this.queue(); };
    const blur = () => { state.blurred = true; if (this.current === doc) this.setPath(null); };
    const focus = () => { state.blurred = false; this.current = doc; this.reconcile(); this.queue(); };
    const visibility = () => { this.reconcile(); this.queue(); };
    for (const name of ['focusin', 'pointerdown', 'keydown']) doc.addEventListener(name, interact, true);
    doc.addEventListener('focusout', leave, true);
    doc.addEventListener('visibilitychange', visibility);
    win.addEventListener('blur', blur); win.addEventListener('focus', focus);
    // Watch top-level modal insertion and dialog visibility, not calendar/editor subtrees.
    // Decoration classes and typing never feed back through this observer.
    const watchDialogs = () => {
      observer.disconnect(); // Release containers removed since the previous observation.
      if (doc.body) observer.observe(doc.body, { childList: true });
      for (const modal of doc.querySelectorAll('.modal-container, [role="dialog"], dialog')) {
        observer.observe(modal, { attributes: true, attributeFilter: ['hidden', 'aria-hidden', 'open', 'style', 'class'] });
      }
    };
    const observer = new win.MutationObserver(() => { watchDialogs(); this.reconcile(); this.queue(); });
    watchDialogs();
    state.dispose = () => {
      for (const name of ['focusin', 'pointerdown', 'keydown']) doc.removeEventListener(name, interact, true);
      doc.removeEventListener('focusout', leave, true);
      doc.removeEventListener('visibilitychange', visibility);
      win.removeEventListener('blur', blur); win.removeEventListener('focus', focus);
      observer.disconnect();
    };
  }

  private forget(doc: Document): void {
    this.documents.get(doc)?.dispose(); this.documents.delete(doc);
    for (const root of this.calendars) if (root.ownerDocument === doc) this.calendars.delete(root);
    if (this.mainDocument === doc) this.mainDocument = null;
    if (this.current === doc) { this.current = null; this.setPath(null); }
  }

  private queue(): void {
    if (this.pending || this.disposed) return;
    this.pending = true;
    queueMicrotask(() => { this.pending = false; if (!this.disposed) this.reconcile(); });
  }

  private modalOpen(doc: Document): boolean {
    for (const modal of doc.querySelectorAll<HTMLElement>('.modal-container, [role="dialog"], dialog[open]')) {
      if (modal.closest('[hidden], [aria-hidden="true"]')) continue;
      let visible = true;
      for (let node: Element | null = modal; node; node = node.parentElement) {
        const style = doc.defaultView!.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') { visible = false; break; }
      }
      if (visible) return true;
    }
    return false;
  }

  private reconcile(): void {
    if (this.disposed) return;
    const doc = this.current;
    const state = doc && this.documents.get(doc);
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const active = doc?.activeElement;
    let path: string | null = null;
    if (doc && state && !state.blurred && !doc.hidden && doc.hasFocus() && view && active &&
      view.containerEl.ownerDocument === doc && view.containerEl.isConnected && view.containerEl.contains(active) &&
      (!state.interaction || !state.interaction.isConnected || view.containerEl.contains(state.interaction)) && !this.modalOpen(doc)) {
      const insideCalendar = [...this.calendars].some(root => root.contains(active) || !!state.interaction && root.contains(state.interaction));
      const file = view.file;
      if (!insideCalendar && file?.extension.toLowerCase() === 'md' && this.app.vault.getAbstractFileByPath(file.path) === file) path = file.path;
    }
    this.setPath(path);
  }

  private setPath(path: string | null): void {
    if (path === this.path) return;
    this.path = path;
    for (const listener of this.listeners) listener(path);
  }

  subscribe(listener: (path: string | null) => void): () => void {
    if (this.disposed) { listener(null); return () => {}; }
    this.listeners.add(listener); listener(this.path);
    return () => this.listeners.delete(listener);
  }

  watchCalendar(root: HTMLElement): () => void {
    if (this.disposed) return () => {};
    this.calendars.add(root); this.watch(root.ownerDocument); this.reconcile();
    return () => { this.calendars.delete(root); if (!this.disposed) { this.scanWindows(); this.reconcile(); } };
  }

  dispose(): void {
    if (this.disposed) return;
    this.setPath(null); this.disposed = true;
    for (const off of this.cleanup.splice(0)) off();
    for (const state of this.documents.values()) state.dispose();
    this.documents.clear(); this.calendars.clear(); this.listeners.clear(); this.current = this.mainDocument = null;
  }
}

/** Mounted segments include every role, continuation and overflow instance. No calendar API calls. */
export class FocusedNoteDecoration {
  private mounted = new Map<HTMLElement, string>();
  private path: string | null = null;
  private unsubscribe: () => void;
  constructor(tracker: FocusedNoteTracker) {
    this.unsubscribe = tracker.subscribe(path => {
      this.path = path;
      for (const [element, file] of this.mounted) element.classList.toggle('nosy-focused-note', file === path);
    });
  }
  mount(element: HTMLElement, path: unknown): void {
    this.unmount(element);
    if (typeof path !== 'string') return;
    this.mounted.set(element, path);
    element.classList.toggle('nosy-focused-note', path === this.path);
  }
  unmount(element: HTMLElement): void { this.mounted.delete(element); element.classList.remove('nosy-focused-note'); }
  dispose(): void {
    this.unsubscribe();
    for (const element of this.mounted.keys()) element.classList.remove('nosy-focused-note');
    this.mounted.clear();
  }
}
