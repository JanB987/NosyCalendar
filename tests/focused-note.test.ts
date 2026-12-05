import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { FocusedNoteTracker, FocusedNoteDecoration } from '../src/focused-note';
import { focusFixture } from './focus-fixture';

const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
function setup() {
  const main = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  const popout = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  let focused: Document | null = main.window.document;
  for (const dom of [main, popout]) Object.defineProperty(dom.window.document, 'hasFocus', { value: () => focused === dom.window.document });
  const workspace = focusFixture();
  const a = workspace.note(main.window.document, 'one/Same.md'), b = workspace.note(main.window.document, 'two/Same.md');
  const p = workspace.note(popout.window.document, 'popout/Note.md');
  workspace.active(a.view); a.input.focus();
  const tracker = new FocusedNoteTracker(workspace.app, main.window.document);
  const paths: (string | null)[] = []; tracker.subscribe(path => paths.push(path));
  const decoration = new FocusedNoteDecoration(tracker);
  const element = (path: string, doc = main.window.document) => {
    const el = doc.createElement('a'); doc.body.append(el); decoration.mount(el, path); return el;
  };
  const select = (note: typeof a) => { workspace.active(note.view); note.input.focus(); workspace.emit('active-leaf-change'); };
  return { main, popout, workspace, tracker, decoration, a, b, p, paths, element, select,
    focused(doc: Document | null) { focused = doc; },
    close() { decoration.dispose(); tracker.dispose(); main.window.close(); popout.window.close(); } };
}

test('initial focus decorates all roles and full paths across calendars, including later overflow and rolled mounts', () => {
  const f = setup();
  try {
    const a = f.element(f.a.file.path), rolled = f.element(f.a.file.path), other = f.element(f.b.file.path);
    const anotherWindow = f.element(f.a.file.path, f.popout.window.document);
    for (const el of [a, rolled, anotherWindow]) assert.ok(el.classList.contains('nosy-focused-note'));
    assert.equal(other.classList.contains('nosy-focused-note'), false);
    const overflow = f.element(f.a.file.path); assert.ok(overflow.classList.contains('nosy-focused-note'));
    f.select(f.b);
    for (const el of [a, rolled, overflow, anotherWindow]) assert.equal(el.classList.contains('nosy-focused-note'), false);
    assert.ok(other.classList.contains('nosy-focused-note'));
    assert.equal(f.workspace.staleFileReads(), 0);
  } finally { f.close(); }
});

test('calendar pointer focus, non-note panes and focusout clear immediately instead of keeping the last file', async () => {
  const f = setup();
  try {
    const event = f.element(f.a.file.path), calendar = f.main.window.document.createElement('div');
    f.main.window.document.body.append(calendar); const off = f.tracker.watchCalendar(calendar);
    calendar.dispatchEvent(new f.main.window.Event('pointerdown', { bubbles: true }));
    assert.equal(event.classList.contains('nosy-focused-note'), false, 'non-focusable calendar clears before browser focus changes');
    await tick(); assert.equal(event.classList.contains('nosy-focused-note'), false);
    f.b.input.focus(); f.select(f.a); assert.ok(event.classList.contains('nosy-focused-note'));
    f.a.input.blur(); assert.equal(event.classList.contains('nosy-focused-note'), false);
    await tick(); assert.equal(event.classList.contains('nosy-focused-note'), false);
    f.select(f.a); f.workspace.active(null); f.workspace.emit('active-leaf-change');
    assert.equal(event.classList.contains('nosy-focused-note'), false);
    off(); assert.equal(f.workspace.staleFileReads(), 0);
  } finally { f.close(); }
});

test('embedded calendars and visible/reused modals cannot inherit their containing Markdown view focus', async () => {
  const f = setup();
  try {
    const el = f.element(f.a.file.path), embedded = f.main.window.document.createElement('button');
    f.a.view.containerEl.append(embedded); const off = f.tracker.watchCalendar(embedded);
    embedded.focus(); assert.equal(el.classList.contains('nosy-focused-note'), false); off();
    f.select(f.a); assert.ok(el.classList.contains('nosy-focused-note'));
    const modal = f.main.window.document.createElement('div'); modal.setAttribute('role', 'dialog'); f.main.window.document.body.append(modal);
    await tick(); assert.equal(el.classList.contains('nosy-focused-note'), false, 'modal blocks stale editor activeElement');
    modal.hidden = true; await tick(); assert.ok(el.classList.contains('nosy-focused-note'));
    modal.hidden = false; await tick(); assert.equal(el.classList.contains('nosy-focused-note'), false);
    modal.remove(); await tick(); assert.ok(el.classList.contains('nosy-focused-note'));
  } finally { f.close(); }
});

test('same-pane file changes, rename/delete, closed leaves and disconnected containers cannot retain stale paths', async () => {
  const f = setup();
  try {
    const old = f.element(f.a.file.path), next = f.element(f.b.file.path);
    f.a.view.file = f.b.file; f.workspace.emit('file-open'); assert.ok(next.classList.contains('nosy-focused-note'));
    assert.equal(old.classList.contains('nosy-focused-note'), false);
    f.workspace.files.delete(f.b.file.path); f.b.file.path = 'renamed/Same.md'; f.workspace.files.set(f.b.file.path, f.b.file);
    f.workspace.emit('rename', f.b.file); assert.equal(next.classList.contains('nosy-focused-note'), false);
    assert.ok(f.element('renamed/Same.md').classList.contains('nosy-focused-note'));
    f.workspace.files.delete(f.b.file.path); f.workspace.emit('delete', f.b.file); assert.equal(f.paths.at(-1), null);
    f.focused(f.popout.window.document); f.popout.window.dispatchEvent(new f.popout.window.Event('focus')); f.select(f.p);
    assert.equal(f.paths.at(-1), f.p.file.path);
    f.p.view.containerEl.remove(); f.workspace.emit('layout-change'); await tick(); assert.equal(f.paths.at(-1), null);
  } finally { f.close(); }
});

test('two-window initialization and blur/focus/visibility never transfer a stale highlight; closed windows release listeners', async () => {
  const f = setup();
  try {
    f.focused(f.popout.window.document); f.workspace.active(f.p.view); f.p.input.focus();
    const initial = new FocusedNoteTracker(f.workspace.app, f.main.window.document); let path: string | null = null;
    initial.subscribe(value => { path = value; }); assert.equal(path, f.p.file.path); initial.dispose();
    f.popout.window.dispatchEvent(new f.popout.window.Event('focus')); assert.equal(f.paths.at(-1), f.p.file.path);
    f.focused(null); f.popout.window.dispatchEvent(new f.popout.window.Event('blur')); assert.equal(f.paths.at(-1), null);
    await tick(); assert.equal(f.paths.at(-1), null);
    f.focused(f.main.window.document); f.workspace.active(null); f.main.window.dispatchEvent(new f.main.window.Event('focus'));
    assert.equal(f.paths.at(-1), null);
    f.select(f.a); assert.equal(f.paths.at(-1), f.a.file.path);
    Object.defineProperty(f.main.window.document, 'hidden', { configurable: true, value: true });
    f.main.window.document.dispatchEvent(new f.main.window.Event('visibilitychange')); assert.equal(f.paths.at(-1), null);
    f.workspace.views.splice(f.workspace.views.indexOf(f.p.view), 1); f.workspace.emit('window-close', null, f.popout.window.document.defaultView);
    f.popout.window.dispatchEvent(new f.popout.window.Event('focus')); assert.equal(f.paths.at(-1), null);
  } finally { f.close(); }
});

test('unmount, remount and teardown remove decoration/listeners and ignore queued work without calendar/data APIs', async () => {
  const f = setup();
  try {
    const el = f.element(f.a.file.path); f.decoration.unmount(el); assert.equal(el.classList.contains('nosy-focused-note'), false);
    f.decoration.mount(el, f.a.file.path); assert.ok(el.classList.contains('nosy-focused-note'));
    f.decoration.mount(el, undefined); assert.equal(el.classList.contains('nosy-focused-note'), false);
    f.decoration.mount(el, f.a.file.path);
    f.workspace.emit('layout-change'); f.tracker.dispose(); await tick();
    assert.equal(el.classList.contains('nosy-focused-note'), false); assert.equal(f.workspace.listeners(), 0);
    f.select(f.b); assert.equal(el.classList.contains('nosy-focused-note'), false);
    const paths: unknown[] = []; f.tracker.subscribe(path => paths.push(path)); assert.deepEqual(paths, [null]);
  } finally { f.close(); }
});

test('reading-view container focus is valid, but a stale active Markdown view cannot override focus elsewhere', () => {
  const f = setup();
  try {
    const el = f.element(f.a.file.path);
    f.a.view.containerEl.focus(); assert.ok(el.classList.contains('nosy-focused-note'), 'reading view container has genuine pane focus');
    const search = f.main.window.document.createElement('input'); f.main.window.document.body.append(search); search.focus();
    assert.equal(el.classList.contains('nosy-focused-note'), false, 'getActiveViewOfType may be stale until the workspace event');
    f.workspace.emit('layout-change'); assert.equal(el.classList.contains('nosy-focused-note'), false);
  } finally { f.close(); }
});

test('native document/window listeners are removed on window closure and plugin disposal', () => {
  const dom = new JSDOM('<!doctype html><body></body>', { pretendToBeVisual: true });
  const workspace = focusFixture(); workspace.note(dom.window.document, 'Closed.md');
  const tracked = new Set(['focusin','focusout','pointerdown','keydown','visibilitychange','blur','focus']);
  let subscriptions = 0;
  for (const target of [dom.window.document, dom.window]) {
    const add = target.addEventListener.bind(target), remove = target.removeEventListener.bind(target);
    target.addEventListener = ((name: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions) => {
      if (tracked.has(name)) subscriptions++; add(name, listener, options);
    }) as typeof target.addEventListener;
    target.removeEventListener = ((name: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions) => {
      if (tracked.has(name)) subscriptions--; remove(name, listener, options);
    }) as typeof target.removeEventListener;
  }
  const tracker = new FocusedNoteTracker(workspace.app, dom.window.document);
  try {
    assert.equal(subscriptions, 7);
    workspace.views.length = 0; workspace.emit('window-close', null, dom.window.document.defaultView);
    assert.equal(subscriptions, 0);
    assert.equal(Reflect.get(tracker, 'mainDocument'), null);
    tracker.dispose(); assert.equal(subscriptions, 0); assert.equal(workspace.listeners(), 0);
  } finally { tracker.dispose(); dom.window.close(); }
});

test('a hidden modal container does not block its still-focused note through a nested dialog', async () => {
  const f = setup();
  try {
    const el = f.element(f.a.file.path), container = f.main.window.document.createElement('div');
    container.className = 'modal-container'; container.style.display = 'none';
    const dialog = f.main.window.document.createElement('div'); dialog.setAttribute('role', 'dialog');
    container.append(dialog); f.main.window.document.body.append(container); await tick();
    assert.ok(el.classList.contains('nosy-focused-note'));
    container.style.display = 'block'; await tick(); assert.equal(el.classList.contains('nosy-focused-note'), false);
    container.style.display = 'none'; await tick(); assert.ok(el.classList.contains('nosy-focused-note'));
  } finally { f.close(); }
});
