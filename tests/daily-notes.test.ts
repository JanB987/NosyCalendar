import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TFile, type Vault } from 'obsidian';
import { DailyNoteResolver } from '../src/daily-notes';

const day = new Date(2026, 10, 23);
function fixture(content?: string | Error) {
  const files = new Set<string>();
  const accesses: string[] = [];
  const folders = new Set<string>();
  const creations: {path:string; body:string}[] = [];
  const vault = {
    configDir: '.custom-obsidian',
    getName: () => 'Test Vault',
    adapter: {
      exists: (path: string) => {
        accesses.push(path);
        return Promise.resolve(content !== undefined);
      },
      read: () => content instanceof Error ? Promise.reject(content) : Promise.resolve(content)
    },
    getFileByPath: (path: string) => files.has(path) ? Object.assign(new TFile(), { path }) : null,
    getFolderByPath: (path: string) => folders.has(path) ? { path } : null,
    createFolder: async (path: string) => {
      if (folders.has(path)) throw new Error('Folder already exists');
      folders.add(path);
      return { path };
    },
    create: async (path: string, body: string) => {
      const parent = path.slice(0, Math.max(path.lastIndexOf('/'), 0));
      if (parent && !folders.has(parent)) throw new Error('Parent folder is missing');
      if (files.has(path)) throw new Error('File already exists');
      files.add(path);
      creations.push({ path, body });
      return Object.assign(new TFile(), { path });
    }
  } as unknown as Vault;
  const resolver = new DailyNoteResolver(vault);
  return { vault, files, folders, creations, accesses, resolver };
}

test('daily notes use the vault config directory and format the displayed local date', async () => {
  const { files, accesses, resolver } = fixture(JSON.stringify({ folder: 'Daily notes #1', format: 'YYYY/MM/[Log ]DD-MM-YYYY' }));
  const path = 'Daily notes #1/2026/11/Log 23-11-2026.md';
  files.add('2026-11-23.md');
  await resolver.refresh();
  assert.deepEqual(accesses, ['.custom-obsidian/daily-notes.json']);
  assert.equal(resolver.expectedPath(day), path);
  files.add(path);
  assert.equal((await resolver.getOrCreate(path)).path, path);
  assert.equal(resolver.href(path), 'obsidian://open?vault=Test%20Vault&file=Daily%20notes%20%231%2F2026%2F11%2FLog%2023-11-2026.md');
});

test('missing settings or an empty format use the Daily Notes default', async () => {
  for (const [content, path] of [[undefined, '2026-11-23.md'], ['{"folder":"Journal","format":""}', 'Journal/2026-11-23.md']] as const) {
    const { files, resolver } = fixture(content);
    await resolver.refresh();
    assert.equal(resolver.expectedPath(day), path);
    files.add(path);
    assert.equal((await resolver.getOrCreate(path)).path, path);
  }
});

test('unreadable settings leave dates unlinked until an explicit nested override is supplied', async () => {
  for (const content of ['{', '{"format":42}', new Error('Unavailable')]) {
    const { files, accesses, resolver } = fixture(content);
    const path = 'Journal/Daily/2026/11/2026-11-23.md';
    files.add('2026-11-23.md');
    files.add(path);
    await resolver.refresh();
    assert.equal(resolver.expectedPath(day), null);
    let notifications = 0;
    const unsubscribe = resolver.subscribe(() => notifications++);
    await resolver.setPattern('[Journal]/[Daily]/YYYY/MM/YYYY-MM-DD');
    assert.equal(accesses.length, 1);
    assert.equal(resolver.expectedPath(day), path);
    assert.equal(notifications, 1);
    unsubscribe();
    await resolver.setPattern('');
    assert.equal(resolver.expectedPath(day), null);
    assert.equal(notifications, 1);
  }
});

test('clearing the override restores the configured vault pattern', async () => {
  const { files, resolver } = fixture('{"folder":"Daily"}');
  files.add('Daily/2026-11-23.md');
  files.add('2026/23-11.md');
  await resolver.setPattern('YYYY/DD-MM.md');
  assert.equal(resolver.expectedPath(day), '2026/23-11.md');
  await resolver.setPattern('');
  assert.equal(resolver.expectedPath(day), 'Daily/2026-11-23.md');
});

test('activation creates a missing note and its nested folders only once', async () => {
  const { files, folders, creations, resolver } = fixture('{"folder":"Diary","format":"YYYY/MM/YYYY-MM-DD"}');
  await resolver.refresh();
  const path = resolver.expectedPath(day)!;
  assert.equal(creations.length, 0);
  assert.equal(folders.size, 0);
  const [first, second] = await Promise.all([resolver.getOrCreate(path), resolver.getOrCreate(path)]);
  assert.equal(first, second);
  assert.deepEqual([...folders], ['Diary', 'Diary/2026', 'Diary/2026/11']);
  assert.deepEqual(creations, [{ path, body: '' }]);
  assert.ok(files.has(path));
  assert.equal((await resolver.getOrCreate(path)).path, path);
  assert.equal(creations.length, 1);
});

test('different dates can create notes concurrently in the same nested folder', async () => {
  const { creations, resolver } = fixture('{"folder":"Diary","format":"YYYY/YYYY-MM-DD"}');
  await resolver.refresh();
  const paths = [resolver.expectedPath(day)!, resolver.expectedPath(new Date(2026, 10, 24))!];
  const files = await Promise.all(paths.map(path => resolver.getOrCreate(path)));
  assert.deepEqual(files.map(file => file.path), paths);
  assert.equal(creations.length, 2);
});

test('a concurrent external file creation is opened without overwriting it', async () => {
  const { vault, files, resolver } = fixture();
  await resolver.refresh();
  const path = resolver.expectedPath(day)!;
  vault.create = async () => {
    files.add(path);
    throw new Error('Already exists');
  };
  assert.equal((await resolver.getOrCreate(path)).path, path);
});

test('creation failure is reported and the same date can be retried', async () => {
  const { vault, resolver } = fixture();
  await resolver.refresh();
  const path = resolver.expectedPath(day)!;
  const create = vault.create;
  vault.create = async () => { throw new Error('Read only'); };
  await assert.rejects(resolver.getOrCreate(path), /Read only/);
  vault.create = create;
  assert.equal((await resolver.getOrCreate(path)).path, path);
});
