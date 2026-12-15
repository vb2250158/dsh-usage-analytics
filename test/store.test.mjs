import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, isAbsolute } from 'node:path'
import { AnalyticsStore } from '../lib/store.js'

const at = Date.parse('2026-10-06T12:00:00+08:00')

function invocation(seq, name, time = at) {
  return {
    seq, time, type: 'user/message',
    data: {
      role: 'user', id: 'message-' + seq,
      source: { kind: 'skill-invocation', name, form: 'instructions' },
      content: [{ type: 'text', text: 'PRIVATE_SKILL_BODY' }],
    },
  }
}

function session(id, events, inheritedEventCount = 0) {
  return {
    header: { id, createdAt: at, isSeeded: inheritedEventCount > 0 },
    revision: 'revision-1', inheritedEventCount, events,
  }
}

function persistenceFor(initial = []) {
  const entries = new Map(initial.map(item => [item.header.id, item]))
  const observations = { lists: 0, opens: [], reads: [], closed: [] }
  const persistence = {
    async withReadScope(callback, options) {
      options?.signal?.throwIfAborted()
      const snapshots = await persistence.list()
      return callback({ consistency: 'live', observedAt: Date.now(), snapshots, omittedSourceCount: persistence.omittedSourceCount ?? 0,
        async read(id, readOptions) {
          readOptions?.signal?.throwIfAborted()
          const handle = await persistence.open(id, 'read')
          try { return { meta: handle.header, inheritedEventCount: handle.inheritedEventCount, events: (await handle.read()).events } }
          finally { await handle.close() }
        },
      })
    },
    async list() {
      observations.lists += 1
      if (persistence.listError) throw persistence.listError
      return [...entries.values()].map(({ header, revision, replayCacheKey, sizeBytes }) => ({ header, revision, replayCacheKey, sizeBytes }))
    },
    async open(id, access) {
      assert.equal(access, 'read')
      const item = entries.get(id)
      assert.ok(item, 'the read handle addresses a listed session')
      observations.opens.push(id)
      let closed = false
      return {
        id, header: item.header, access,
        inheritedEventCount: item.inheritedEventCount,
        async read(offset = 0) {
          assert.equal(closed, false)
          observations.reads.push({ id, offset })
          if (item.readError) throw item.readError
          return { eventState: 'owned', events: item.events.filter(event => event.seq >= offset) }
        },
        async close() {
          if (!closed) observations.closed.push(id)
          closed = true
        },
      }
    },
  }
  return { persistence, entries, observations }
}

async function fixture(t, initial = []) {
  const tempBase = tmpdir()
  const tempRoot = await mkdtemp(join(tempBase, 'dsh-skill-store-test-'))
  const displacement = relative(tempBase, tempRoot)
  assert.ok(displacement && !displacement.startsWith('..') && !isAbsolute(displacement))
  const source = persistenceFor(initial)
  const messages = []
  const options = {
    persistence: source.persistence, dataDir: tempRoot, flushRefreshMs: 1000,
    foldConcurrency: 2, logger: { warn: (...args) => messages.push(args) },
  }
  const store = new AnalyticsStore(options)
  t.after(async () => {
    store.dispose()
    if (store.refreshPromise) await store.refreshPromise
    await store.persistPromise
    await rm(tempRoot, { recursive: true, force: true })
  })
  return { ...source, store, options, tempRoot, messages }
}

test('first scan counts only each fork own tail and unchanged refreshes do not repeat invocations', async t => {
  const parentEvents = [invocation(0, 'review'), invocation(1, 'design')]
  const parent = session('parent', parentEvents)
  const fork = session('fork', [...parentEvents, invocation(2, 'review')], parentEvents.length)
  const f = await fixture(t, [parent, fork])
  await f.store.load()
  assert.equal(f.store.built, false)
  assert.deepEqual(await f.store.refresh(), { folded: 2, skipped: 0, failed: 0, stale: false })
  assert.deepEqual(f.observations.reads, [{ id: 'parent', offset: 0 }, { id: 'fork', offset: 0 }])
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 3)
  assert.equal(f.store.snapshot().skillUsage.rows.find(row => row.name === 'review').sessionCount, 2)

  assert.deepEqual(await f.store.refresh(), { folded: 0, skipped: 2, failed: 0, stale: false })
  assert.equal(f.observations.reads.length, 2)
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 3)

  fork.events.push(invocation(3, 'review', at + 1))
  fork.revision = 'revision-2'
  await f.store.refresh()
  assert.deepEqual(f.observations.reads.at(-1), { id: 'fork', offset: 0 })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 4)
  await f.store.refresh({ force: true })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 4)
  assert.deepEqual(f.observations.reads.slice(-2), [{ id: 'parent', offset: 0 }, { id: 'fork', offset: 0 }])
  assert.equal(f.observations.closed.length, f.observations.opens.length)
})

test('a refused migration is retried only after a revision change or an explicit rebuild', async t => {
  const legacy = session('legacy', [invocation(0, 'legacy-skill')])
  legacy.readError = new Error('unsupported legacy turn format')
  legacy.readError.name = 'SessionFormatUnsupportedError'
  const healthy = session('healthy', [invocation(0, 'review')])
  legacy.sizeBytes = healthy.sizeBytes = 1024
  const f = await fixture(t, [legacy, healthy])

  assert.deepEqual(await f.store.refresh({ background: true }), { folded: 1, skipped: 0, failed: 1, stale: true })
  assert.deepEqual(await f.store.refresh({ background: true }), { folded: 0, skipped: 1, failed: 1, stale: true })
  assert.deepEqual(await f.store.refresh(), { folded: 0, skipped: 1, failed: 1, stale: true })
  assert.equal(f.observations.opens.filter(id => id === 'legacy').length, 1)
  assert.equal(f.messages.length, 1)
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 1)

  await f.store.refresh({ force: true })
  assert.equal(f.observations.opens.filter(id => id === 'legacy').length, 2)
  assert.equal(f.messages.length, 2)

  legacy.revision = 'revision-2'
  delete legacy.readError
  assert.deepEqual(await f.store.refresh({ background: true }), { folded: 1, skipped: 1, failed: 0, stale: false })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 2)
  assert.equal(f.observations.closed.length, f.observations.opens.length)
})

test('a failed read closes its handle and marks counts stale until that tail is retried', async t => {
  const item = session('s1', [invocation(0, 'review')])
  const f = await fixture(t, [item])
  await f.store.refresh()
  item.events.push(invocation(1, 'design'))
  item.revision = 'revision-2'
  item.readError = new Error('session read failed')

  assert.deepEqual(await f.store.refresh(), { folded: 0, skipped: 0, failed: 1, stale: true })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 1)
  assert.equal(f.observations.closed.length, 2)
  assert.equal(f.store.folds.get('s1').revision, 'revision-1')
  assert.equal(f.store.built, false)
  delete item.readError
  assert.deepEqual(await f.store.refresh(), { folded: 1, skipped: 0, failed: 0, stale: false })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 2)
  assert.deepEqual(f.observations.reads.slice(-2), [{ id: 's1', offset: 0 }, { id: 's1', offset: 0 }])
})

test('a failed session listing preserves known counts and reports a stale scan', async t => {
  const f = await fixture(t, [session('s1', [invocation(0, 'review')])])
  await f.store.refresh()
  f.persistence.listError = new Error('catalog unavailable')
  assert.deepEqual(await f.store.refresh(), { stale: true, failed: 1, error: 'Session listing failed' })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 1)
  assert.equal(f.observations.opens.length, 1)
  assert.ok(f.messages.some(args => args.join(' ').includes('catalog unavailable')))
})

test('deleting a session removes its counts and watermark from subsequent snapshots and cache', async t => {
  const f = await fixture(t, [session('s1', [invocation(0, 'review')]), session('s2', [invocation(0, 'design')])])
  await f.store.refresh()
  f.entries.delete('s2')
  assert.deepEqual(await f.store.refresh(), { folded: 0, skipped: 1, failed: 0, stale: false })
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 1)
  assert.equal(f.store.snapshot().skillUsage.sessionCount, 1)
  assert.equal(f.store.folds.has('s2'), false)
  assert.deepEqual(JSON.parse(await readFile(join(f.tempRoot, 'agg.json'), 'utf8')).sessions.map(item => item.id), ['s1'])
})

test('reload reads logs again even if a different persistence instance repeats a revision token', async t => {
  const f = await fixture(t, [session('s1', [invocation(0, 'review')])])
  await f.store.refresh()
  const replacement = persistenceFor([session('s1', [invocation(0, 'review'), invocation(1, 'design')])])
  const reopened = new AnalyticsStore({ ...f.options, persistence: replacement.persistence })
  t.after(async () => {
    reopened.dispose()
    if (reopened.refreshPromise) await reopened.refreshPromise
    await reopened.persistPromise
  })
  await reopened.load()
  assert.equal(reopened.snapshot().skillUsage.totalCalls, 1)
  assert.equal(reopened.built, false)
  assert.equal(reopened.folds.size, 0)
  await reopened.refresh()
  assert.deepEqual(replacement.observations.reads, [{ id: 's1', offset: 0 }])
  assert.equal(reopened.snapshot().skillUsage.totalCalls, 2)
})

test('an opaque revision change rebuilds replaced prefixes and removes obsolete invocations', async t => {
  const item = session('s1', [invocation(0, 'old'), invocation(1, 'obsolete')])
  const f = await fixture(t, [item])
  await f.store.refresh()
  item.events = [invocation(0, 'replacement')]
  item.revision = 'replaced-file'
  await f.store.refresh()
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 1)
  assert.deepEqual(f.store.snapshot().skillUsage.rows.map(row => row.name), ['replacement'])
  assert.equal(f.store.folds.get('s1').seq, 1)
})

test('unchanged and empty changed sources avoid derived-cache writes', async t => {
  const item = session('empty', [])
  const f = await fixture(t, [item])
  await f.store.refresh()
  const original = await readFile(join(f.tempRoot, 'agg.json'), 'utf8')
  let writes = 0
  const persist = f.store.persist.bind(f.store)
  f.store.persist = async options => { writes += 1; return persist(options) }
  await f.store.refresh()
  assert.equal(f.observations.reads.length, 1)
  item.revision = 'different-physical-empty-source'
  assert.deepEqual(await f.store.refresh(), { folded: 0, skipped: 0, failed: 0, stale: false })
  assert.equal(writes, 0)
  assert.equal(await readFile(join(f.tempRoot, 'agg.json'), 'utf8'), original)
  assert.equal(f.store.folds.get('empty').revision, item.revision)
})

test('a failed replacement preserves the previous row and reports its earlier observation time', async t => {
  const item = session('s1', [invocation(0, 'old')])
  const f = await fixture(t, [item])
  await f.store.refresh()
  const row = f.store.sessions.get('s1')
  const observedAt = f.store.observedAt
  item.revision = 'changed-prefix'
  item.events = [invocation(0, 'new')]
  item.readError = new Error('source changed while reading')
  assert.equal((await f.store.refresh()).stale, true)
  assert.equal(f.store.sessions.get('s1'), row)
  assert.equal(f.store.observedAt, observedAt)
  delete item.readError
  await f.store.refresh()
  assert.deepEqual(f.store.snapshot().skillUsage.rows.map(row => row.name), ['new'])
})

test('unreadable selected headers preserve missing rows until a complete discovery confirms deletion', async t => {
  const healthy = session('healthy', [invocation(0, 'design')])
  const f = await fixture(t, [session('old', [invocation(0, 'review')]), healthy])
  await f.store.refresh()
  const observedAt = f.store.observedAt
  f.entries.delete('old')
  f.persistence.omittedSourceCount = 1
  healthy.events.push(invocation(1, 'healthy-new'))
  healthy.revision = 'healthy-appended'
  assert.equal((await f.store.refresh()).stale, true)
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 3)
  assert.equal(f.store.observedAt, observedAt)
  assert.ok(f.store.snapshot().skillUsage.rows.some(row => row.name === 'healthy-new'))
  f.persistence.omittedSourceCount = 0
  assert.equal((await f.store.refresh()).stale, false)
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 2)
})

test('the lifecycle final write works after disposal and persists metadata without skill bodies', async t => {
  const f = await fixture(t, [session('s1', [invocation(0, 'review')])])
  await f.store.refresh()
  await rm(join(f.tempRoot, 'agg.json'))
  const callsBeforeDisposal = f.observations.lists
  f.store.dispose()
  await f.store.refresh({ force: true })
  assert.equal(f.observations.lists, callsBeforeDisposal)
  await f.store.persist({ final: true })
  const serialized = await readFile(join(f.tempRoot, 'agg.json'), 'utf8')
  assert.equal(JSON.parse(serialized).sessions[0].skillInvocations.length, 1)
  assert.equal(serialized.includes('PRIVATE_SKILL_BODY'), false)
})

test('a persisted row can only skip a new service read with the same durable key', async t => {
  const item = { ...session('legacy', [invocation(0, 'one')]), replayCacheKey: 'file-and-child-v1' }
  const f = await fixture(t, [item])
  await f.store.refresh()
  const second = new AnalyticsStore(f.options)
  item.revision = 'next-instance-1'
  assert.deepEqual(await second.refresh(), { folded: 0, skipped: 1, failed: 0, stale: false })
  assert.equal(second.snapshot().skillUsage.totalCalls, 1)
  assert.equal(f.observations.reads.length, 1)
  item.revision = 'next-instance-2'
  item.replayCacheKey = 'new-child'
  item.events.push(invocation(1, 'two'))
  assert.equal((await second.refresh({ background: true })).folded, 1)
  assert.equal(second.snapshot().skillUsage.totalCalls, 2)
  delete item.replayCacheKey
  const third = new AnalyticsStore(f.options)
  await third.refresh()
  assert.equal(f.observations.reads.length, 3)
  assert.deepEqual(JSON.parse(await readFile(join(f.tempRoot, 'agg.json'), 'utf8')).sourceKeys, {})
})

test('bounded background passes admit new events before small archives and leave large archives to demand', async t => {
  const archive = { ...session('archive', [invocation(0, 'old')]), sizeBytes: 5000000 }
  const small = { ...session('small', [invocation(0, 'small')]), sizeBytes: 1000 }
  const changed = { ...session('new', [invocation(0, 'new')]), sizeBytes: 5000000 }
  const f = await fixture(t, [archive, small, changed])
  f.store.backgroundSessionLimit = 1
  f.store.scheduleRefreshSoon('new')
  const background = await f.store.refresh({ background: true })
  assert.equal(background.deferred, 2)
  assert.equal(background.stale, true)
  assert.deepEqual(f.observations.opens, ['new'])
  await f.store.refresh({ background: true })
  assert.deepEqual(f.observations.opens, ['new', 'small'])
  const stillDeferred = await f.store.refresh({ background: true })
  assert.equal(stillDeferred.deferred, 1)
  assert.equal(f.store.observedAt, 0)
  const full = await f.store.refresh()
  assert.equal(full.stale, false)
  assert.deepEqual(f.observations.opens, ['new', 'small', 'archive'])
  assert.equal(f.store.snapshot().skillUsage.totalCalls, 3)
})

test('a foreground refresh racing bounded maintenance completes the remaining rows', async t => {
  const f = await fixture(t, Array.from({ length: 6 }, (_, n) => ({ ...session('s' + n, [invocation(0, 'x')]), sizeBytes: 100 })))
  f.store.backgroundSessionLimit = 1
  await f.store.load()
  const background = f.store.refresh({ background: true })
  const demanded = f.store.refresh()
  assert.equal((await background).deferred, 5)
  assert.equal((await demanded).stale, false)
  assert.equal(f.observations.reads.length, 6)
})
