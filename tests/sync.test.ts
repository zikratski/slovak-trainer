import 'fake-indexeddb/auto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseContent } from '../src/core/content';
import type { ReadingQuestion, ReadingText } from '../src/core/schema';
import { commitAnswer, startRule, submitAnswer } from '../src/data/actions';
import { exportBackup } from '../src/data/backup';
import { getSession, TrainerDb } from '../src/data/db';
import { answerReading } from '../src/data/reading';
import { connectGitHub, type GitHubError, toBase64 } from '../src/data/github';
import {
  getSyncState,
  getToken,
  keepLocal,
  restore,
  saveToken,
  sync,
  unsentCount,
} from '../src/data/sync';
import { isManifestFresh, writeManifest } from '../tools/lib/manifest';
import { content as sample, exercise, toFiles } from './fixtures';

const NOW = new Date('2026-12-16T10:00:00.000Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const TOKEN = 'secret-token';

/** The part of the GitHub API the app uses, kept in memory. */
function fakeGitHub(initial: Record<string, string> = {}) {
  const files = new Map(Object.entries(initial));
  const log: string[] = [];
  let version = 0;
  const shas = new Map([...files.keys()].map((file) => [file, `sha${++version}`]));
  /** Answers the next matching request differently; 'lost' stores the file but drops the answer. */
  const faults: { method: string; match: string; fault: number | 'offline' | 'lost' }[] = [];

  const fetcher = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    const headers = init.headers as Record<string, string>;
    const route = decodeURIComponent(url.pathname).replace('/repos/zikratski/slovak-trainer-data/', '');
    log.push(`${method} ${route}`);
    const index = faults.findIndex((f) => f.method === method && route.includes(f.match));
    const fault = index < 0 ? undefined : faults.splice(index, 1)[0]!.fault;
    if (fault === 'offline') throw new TypeError('Failed to fetch');
    if (typeof fault === 'number') return new Response('{}', { status: fault });
    if (headers.Authorization !== `Bearer ${TOKEN}`) return new Response('{}', { status: 401 });

    if (route.startsWith('commits/')) return new Response(`commit${version}`);
    if (route.startsWith('git/trees/'))
      return Response.json({ tree: [...files.keys()].map((file) => ({ type: 'blob', path: file })) });
    const file = route.replace('contents/', '');
    if (method === 'PUT') {
      const body = JSON.parse(init.body as string) as { content: string; sha?: string };
      if (files.has(file) && !body.sha) return new Response('{}', { status: 422 });
      if (files.has(file) && body.sha !== shas.get(file)) return new Response('{}', { status: 409 });
      files.set(file, Buffer.from(body.content, 'base64').toString('utf8'));
      shas.set(file, `sha${++version}`);
      if (fault === 'lost') throw new TypeError('Failed to fetch');
      return Response.json({ content: { sha: shas.get(file) } });
    }
    const inside = [...files.keys()].filter((name) => name.startsWith(`${file}/`));
    if (inside.length > 0)
      return Response.json(inside.map((name) => ({ type: 'file', path: name, sha: shas.get(name) })));
    if (!files.has(file)) return new Response('{}', { status: 404 });
    return headers.Accept!.includes('raw')
      ? new Response(files.get(file))
      : Response.json({ sha: shas.get(file) });
  }) as typeof fetch;

  const logged = (table: string) =>
    [...files]
      .filter(([name]) => name.startsWith(`logs/${table}/`))
      .flatMap(([, text]) => text.trim().split('\n'));
  return { files, log, faults, logged, github: connectGitHub(TOKEN, fetcher) };
}

function contentFiles(): Record<string, string> {
  const c = sample();
  c.exercises = Array.from({ length: 12 }, (_, i) =>
    exercise({ id: `lok-${i}`, type: 'form', level: 1, lemmas: i % 2 ? ['škola'] : ['volať'] }),
  );
  const files = toFiles(c);
  return {
    'content/manifest.json': JSON.stringify({
      version: 1,
      files: files.map((f) => ({ path: f.path, sha256: 'a', bytes: f.bytes })),
    }),
    ...Object.fromEntries(files.map((f) => [`content/${f.path}`, JSON.stringify(f.json)])),
  };
}

let counter = 0;
const opened: TrainerDb[] = [];
const newPhone = () => {
  const db = new TrainerDb(`sync-${counter++}`);
  opened.push(db);
  return db;
};
let phone: TrainerDb;
beforeEach(() => void (phone = newPhone()));
afterEach(async () => {
  for (const db of opened.splice(0)) await db.delete();
});

async function practise(db: TrainerDb, answers: string[], now = NOW) {
  const content = parseContent(await db.files.toArray());
  await startRule(db, content, 'lok', now);
  for (const answer of answers) {
    await submitAnswer(db, [answer]);
    await commitAnswer(db, content, {}, now);
  }
}

describe('sync', () => {
  it('brings content, then uploads answers and progress', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    expect(await phone.files.count()).toBe(4);
    expect(remote.files.has('state/phone-snapshot.json')).toBe(false);

    await practise(phone, ['škole', 'školu']);
    expect(await unsentCount(phone)).toBe(2);
    await sync(phone, remote.github, { now: later(1) });
    expect(await unsentCount(phone)).toBe(0);
    expect(remote.logged('attempts').map((line) => JSON.parse(line).result).sort()).toEqual([
      'correct',
      'wrong',
    ]);
    expect(remote.logged('attempts').join('')).not.toContain('sent');
    const snapshot = JSON.parse(remote.files.get('state/phone-snapshot.json')!);
    expect(snapshot.ruleStates).toHaveLength(1);
    expect((await getSyncState(phone)).lastSyncAt).toBe(later(1).toISOString());
  });

  it('uploads reading answers and brings them to a new phone', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole']);
    const question: ReadingQuestion = { id: 'q1', type: 'truefalse', statement_sk: 'Áno.', answer: true };
    const text: ReadingText = {
      id: 'park',
      title_sk: 'Park',
      level: 'A1',
      source: 'free',
      body_sk: 'Text.',
      questions: [question],
      createdAt: '2026-12-22',
      version: 1,
      status: 'active',
      track: 'reading',
    };
    await answerReading(phone, text, question, 'true', NOW);
    expect(await unsentCount(phone)).toBe(2);
    await sync(phone, remote.github, { now: later(1) });
    expect(await unsentCount(phone)).toBe(0);
    expect(remote.logged('readings').map((line) => JSON.parse(line).correct)).toEqual([true]);

    const second = newPhone();
    await sync(second, remote.github, { now: later(2) });
    expect(await second.readings.count()).toBe(1);
    expect(await unsentCount(second)).toBe(0);
  });

  it('uses file names that Windows accepts', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole']);
    await sync(phone, remote.github, { now: NOW });
    for (const name of remote.files.keys()) expect(name).not.toMatch(/[<>:"\\|?*]/);
  });

  it('writes nothing when nothing has changed', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole']);
    await sync(phone, remote.github, { now: later(1) });
    remote.log.length = 0;
    await sync(phone, remote.github, { now: later(2) });
    expect(remote.log.filter((line) => line.startsWith('PUT'))).toEqual([]);
    expect(remote.log.filter((line) => line.includes('content/') && !line.includes('manifest')))
      .toEqual([]);
  });

  it('keeps unsent answers while offline and sends them later', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole', 'školu', 'škole']);
    remote.faults.push({ method: 'GET', match: 'commits', fault: 'offline' });
    await expect(sync(phone, remote.github)).rejects.toMatchObject({ kind: 'offline' });
    expect(await unsentCount(phone)).toBe(3);
    await sync(phone, remote.github, { now: later(60) });
    expect(remote.logged('attempts')).toHaveLength(3);
  });

  it('does not upload answers twice when the reply to an upload gets lost', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole', 'školu']);
    remote.faults.push({ method: 'PUT', match: 'logs/attempts', fault: 'lost' });
    await expect(sync(phone, remote.github, { now: later(1) })).rejects.toThrow();
    expect(await unsentCount(phone)).toBe(2);
    await practise(phone, ['škole']);
    await sync(phone, remote.github, { now: later(2) });
    expect(remote.logged('attempts')).toHaveLength(3);
    expect(await unsentCount(phone)).toBe(0);
  });

  it('recovers when the reply to the snapshot gets lost or a commit gets in between', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole']);
    remote.faults.push({ method: 'PUT', match: 'snapshot', fault: 'lost' });
    await expect(sync(phone, remote.github)).rejects.toThrow();
    await practise(phone, ['škole']);
    remote.faults.push({ method: 'PUT', match: 'snapshot', fault: 409 });
    remote.faults.push({ method: 'PUT', match: 'logs/attempts', fault: 409 });
    await sync(phone, remote.github, { now: later(5) });
    expect((await getSyncState(phone)).conflict).toBeUndefined();
    expect(JSON.parse(remote.files.get('state/phone-snapshot.json')!).session.done).toBe(2);
    expect(remote.logged('attempts')).toHaveLength(2);
  });

  it('downloads reports, the newest first, and only once', async () => {
    const remote = fakeGitHub({ ...contentFiles(), 'reports/2026-12-16.md': '# Отчёт' });
    await sync(phone, remote.github, { now: NOW });
    expect((await phone.reports.toArray())[0]!.text).toBe('# Отчёт');
    remote.log.length = 0;
    await sync(phone, remote.github, { now: NOW });
    expect(remote.log).not.toContain('GET contents/reports/2026-12-16.md');
  });

  it('leaves content alone when it comes from the dev server', async () => {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW, withContent: false });
    expect(await phone.files.count()).toBe(0);
  });
});

describe('another phone', () => {
  async function twoPhones() {
    const remote = fakeGitHub(contentFiles());
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole', 'školu']);
    await sync(phone, remote.github, { now: later(1) });
    return { remote, second: newPhone() };
  }

  it('a new phone continues where the old one stopped', async () => {
    const { remote, second } = await twoPhones();
    await sync(second, remote.github, { now: later(2) });
    expect(await second.ruleStates.toArray()).toEqual(await phone.ruleStates.toArray());
    expect((await getSession(second))!.done).toBe(2);
    expect(await second.attempts.count()).toBe(2);
    expect(await unsentCount(second)).toBe(0);
    expect(await second.kv.get('deviceId')).not.toEqual(await phone.kv.get('deviceId'));
  });

  it('asks before one progress replaces the other, and loses no answers', async () => {
    const { remote, second } = await twoPhones();
    await sync(second, remote.github, { now: later(2) });
    await practise(second, ['škole'], later(3));
    await sync(second, remote.github, { now: later(3) });
    const uploaded = remote.files.get('state/phone-snapshot.json');

    await practise(phone, ['škole', 'škole'], later(4));
    await sync(phone, remote.github, { now: later(4) });
    const { conflict } = await getSyncState(phone);
    expect(conflict?.savedAt).toBe(later(3).toISOString());
    expect(remote.files.get('state/phone-snapshot.json')).toBe(uploaded);
    expect(remote.logged('attempts')).toHaveLength(5);

    await keepLocal(phone, conflict!.sha);
    await sync(phone, remote.github, { now: later(5) });
    expect((await getSyncState(phone)).conflict).toBeUndefined();
    expect(JSON.parse(remote.files.get('state/phone-snapshot.json')!).session.done).toBe(4);

    await restore(second, remote.github, later(6));
    expect((await getSession(second))!.done).toBe(4);
    expect(await second.attempts.count()).toBe(5);
  });
});

describe('token', () => {
  it('never gets into the backup, the repository or an error', async () => {
    const remote = fakeGitHub(contentFiles());
    await saveToken(phone, ` ${TOKEN}\n`);
    expect(await getToken(phone)).toBe(TOKEN);
    await sync(phone, remote.github, { now: NOW });
    await practise(phone, ['škole']);
    await sync(phone, remote.github, { now: NOW });
    expect(JSON.stringify(await exportBackup(phone))).not.toContain(TOKEN);
    expect([...remote.files.values()].join('')).not.toContain(TOKEN);
    remote.faults.push({ method: 'GET', match: 'commits', fault: 'offline' });
    const error = await sync(phone, remote.github).catch((cause: GitHubError) => cause);
    expect(String(error) + JSON.stringify(error)).not.toContain(TOKEN);
  });

  it.each([
    [401, 'token'],
    [404, 'access'],
    [403, 'access'],
    [429, 'limit'],
    [500, 'server'],
  ])('HTTP %i means %s', async (status, kind) => {
    const remote = fakeGitHub();
    remote.faults.push({ method: 'GET', match: 'commits', fault: status });
    await expect(sync(phone, remote.github)).rejects.toMatchObject({ kind });
  });

  it('encodes Slovak and Russian text', () => {
    const text = 'ľaď – ошибка '.repeat(5000);
    expect(Buffer.from(toBase64(text), 'base64').toString('utf8')).toBe(text);
  });
});

it('the manifest is fresh only while it matches the files', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'manifest-'));
  mkdirSync(path.join(dir, 'content', 'rules'), { recursive: true });
  const file = path.join(dir, 'content', 'rules', 'x.json');
  writeFileSync(file, '{}');
  expect(isManifestFresh(dir)).toBe(false);
  expect(writeManifest(dir).files.map((f) => f.path)).toEqual(['rules/x.json']);
  expect(isManifestFresh(dir)).toBe(true);
  writeFileSync(file, '{"a":1}');
  expect(isManifestFresh(dir)).toBe(false);
  rmSync(dir, { recursive: true });
});
