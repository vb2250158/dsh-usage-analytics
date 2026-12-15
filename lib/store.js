/** Rebuildable metadata cache over read-only DSH persistence handles. */
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { buildSkillUsage, createSessionStats, foldEvents } from './aggregate.js'

// Version 12 pairs derived rows with optional backend-owned replay identities.
const CACHE_VERSION = 12
const PROOF_CHECKPOINT = 64

/** Run a bounded pool without launching background child processes. */
async function mapLimit(items, limit, worker) {
  let next = 0
  const results = new Array(items.length)
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index])
    }
  }))
  return results
}

/** Stored cache is untrusted; invalid rows trigger a log rebuild. */
function validCachedSession(stats) {
  return stats !== null && typeof stats === 'object'
    && typeof stats.id === 'string' && Array.isArray(stats.skillInvocations)
    && stats.skillInvocations.every(item => item !== null && typeof item === 'object'
      && typeof item.name === 'string' && Number.isSafeInteger(item.seq)
      && (item.time === undefined || item.time === null || Number.isFinite(item.time))
      && ['model', 'user'].includes(item.source)
      && ['pending', 'succeeded', 'failed'].includes(item.status))
}

/** Owner of derived counts and persistence watermarks, never of session data. */
export class AnalyticsStore {
  // A deterministic format refusal remains valid only for that live source revision.
  #refusedRevisions = new Map()

  /**
   * @param options - Persistence service, cache directory, refresh settings,
   *   and optional logger. Config resolves all deployment defaults first.
   */
  constructor({ persistence, dataDir, flushRefreshMs, foldConcurrency, backgroundSessionLimit = 4, backgroundArchiveBytes = 1024 * 1024, logger = console }) {
    this.persistence = persistence
    this.dataDir = dataDir
    this.flushRefreshMs = flushRefreshMs
    this.foldConcurrency = foldConcurrency
    this.logger = logger
    this.sessions = new Map()
    this.folds = new Map()
    this.sourceKeys = new Map()
    this.changedSessions = new Set()
    this.failedBackground = new Set()
    this.backgroundSessionLimit = backgroundSessionLimit
    this.backgroundArchiveBytes = backgroundArchiveBytes
    this.unwrittenProofs = 0
    this.built = false
    this.lastScan = undefined
    this.refreshPromise = undefined
    this.persistPromise = Promise.resolve()
    this.refreshTimer = undefined
    this.disposed = false
    this.scanController = undefined
    this.observedAt = 0
    this.dirty = false
  }

  /** Load validated metadata; service-instance revision tokens are never reused. */
  load() {
    this.loadPromise ??= this.loadCache().then(() => { this.loaded = true })
    return this.loadPromise
  }

  async loadCache() {
    try {
      const raw = JSON.parse(await readFile(join(this.dataDir, 'agg.json'), 'utf8'))
      if (![10, 11, CACHE_VERSION].includes(raw?.version) || !Array.isArray(raw.sessions)
        || !raw.sessions.every(validCachedSession)) return
      for (const stats of raw.sessions) {
        // Previous counts can paint immediately while the first service-instance scan rebuilds descriptions.
        if (raw.version === 10) stats.skillCatalog = {}
        else if (!stats.skillCatalog || typeof stats.skillCatalog !== 'object' || Array.isArray(stats.skillCatalog)
          || !Object.values(stats.skillCatalog).every(entry => entry && typeof entry.description === 'string' && Number.isFinite(entry.time))) return
      }
      this.sessions = new Map(raw.sessions.map(stats => [stats.id, stats]))
      this.observedAt = Number.isFinite(raw.observedAt) ? raw.observedAt : 0
      if (raw.version === CACHE_VERSION && raw.sourceKeys && typeof raw.sourceKeys === 'object') {
        for (const [id, key] of Object.entries(raw.sourceKeys)) {
          if (this.sessions.has(id) && typeof key === 'string' && key.length > 0) this.sourceKeys.set(id, key)
        }
      }
    } catch (error) {
      if (error.code !== 'ENOENT') this.logger.warn('[skill-usage] rebuilding unreadable cache:', error.message)
    }
  }

  /**
   * Serialize atomic cache writes, including the final unload write.
   * @param options - Final unload writes may run after disposal begins.
   * @returns Completion of this cache write.
   */
  async persist({ final = false } = {}) {
    if (this.disposed && !final) return
    if (final && !this.dirty && this.unwrittenProofs === 0) {
      try { await stat(join(this.dataDir, 'agg.json')); return }
      catch (error) { if (error.code !== 'ENOENT') { this.logger.warn('[skill-usage] cache inspection failed:', error.message); return } }
    }
    const payload = JSON.stringify({ version: CACHE_VERSION, observedAt: this.observedAt, sessions: [...this.sessions.values()], sourceKeys: Object.fromEntries(this.sourceKeys) })
    this.persistPromise = this.persistPromise.then(async () => {
      try {
        await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
        const target = join(this.dataDir, 'agg.json')
        const temporary = `${target}.${randomUUID()}.tmp`
        await writeFile(temporary, payload, { encoding: 'utf8', flag: 'wx', mode: 0o600 })
        await rename(temporary, target)
        this.dirty = false
        this.unwrittenProofs = 0
      } catch (error) {
        this.logger.warn('[skill-usage] cache write failed:', error.message)
      }
    })
    return this.persistPromise
  }

  /** Stop scheduling; the lifecycle owner then awaits scans and the final write. */
  dispose() {
    this.disposed = true
    this.scanController?.abort()
    clearTimeout(this.refreshTimer)
    this.refreshTimer = undefined
  }

  /**
   * Rebuild changed own-session observations. Concurrent readers share one scan.
   * @param options - Force a complete re-read instead of skipping unchanged revisions.
   * @returns Scan completion metadata; failed rows remain visibly stale.
   */
  async refresh({ force = false, background = false } = {}) {
    if (!this.loaded) await this.load()
    if (this.disposed) return this.lastScan
    if (this.refreshPromise) {
      if ((force && !this.refreshMode.force) || (!background && this.refreshMode.background)) {
        await this.refreshPromise
        return this.refresh({ force, background })
      }
      return this.refreshPromise
    }
    this.refreshMode = { force, background }
    this.refreshPromise = this.scan(force, background).finally(() => { this.refreshPromise = undefined })
    return this.refreshPromise
  }

  /** Schedule bounded maintenance or a user-requested scan. */
  refreshAsync(options = { background: true }) {
    this.refresh(options).catch(error => this.logger.warn('[skill-usage] scan failed:', error.message))
  }

  selectBackground(pending) {
    const recent = [], archive = []
    const retries = new Map()
    for (const row of pending) {
      const id = row.header.id
      if (this.failedBackground.has(id)) retries.set(id, row)
      else if (this.changedSessions.has(id) || this.folds.has(id) || this.sourceKeys.has(id)) recent.push(row)
      else archive.push(row)
    }
    const selected = recent.slice(0, this.backgroundSessionLimit)
    let remainingBytes = this.backgroundArchiveBytes
    for (const row of archive) {
      if (selected.length >= this.backgroundSessionLimit) break
      const bytes = row.sizeBytes ?? this.backgroundArchiveBytes
      if (row.sizeBytes === undefined && remainingBytes === 0) continue
      if (bytes > remainingBytes) continue
      selected.push(row)
      remainingBytes -= bytes
    }
    for (const id of this.failedBackground) {
      if (selected.length >= this.backgroundSessionLimit) break
      const row = retries.get(id)
      if (!row) continue
      const recent = this.changedSessions.has(id) || this.folds.has(id) || this.sourceKeys.has(id)
      const bytes = row.sizeBytes ?? this.backgroundArchiveBytes
      if (!recent && (bytes > remainingBytes || (row.sizeBytes === undefined && !remainingBytes))) continue
      selected.push(row)
      if (!recent) remainingBytes -= bytes
    }
    return selected
  }

  /** Rebuild changed observations within one backend-owned read scope. */
  async scan(force, background) {
    const controller = new AbortController()
    this.scanController = controller
    try {
      return await this.persistence.withReadScope(async scope => {
        const snapshots = scope.snapshots
        const seen = new Set(snapshots.map(snapshot => snapshot.header.id))
        if (scope.omittedSourceCount === 0) {
          for (const id of this.#refusedRevisions.keys()) {
            if (seen.has(id)) continue
            this.#refusedRevisions.delete(id)
            this.failedBackground.delete(id)
          }
        }
        for (const id of this.sessions.keys()) {
          if (!seen.has(id) && scope.omittedSourceCount === 0) { this.sessions.delete(id); this.folds.delete(id); this.sourceKeys.delete(id); this.changedSessions.delete(id); this.failedBackground.delete(id); this.dirty = true }
        }
        let knownRefusals = 0
        const pending = snapshots.filter(snapshot => {
          const id = snapshot.header.id
          const rejectedRevision = this.#refusedRevisions.get(id)
          if (rejectedRevision !== undefined) {
            if (!force && rejectedRevision === snapshot.revision) {
              knownRefusals++
              return false
            }
            if (rejectedRevision !== snapshot.revision) {
              this.#refusedRevisions.delete(id)
              this.failedBackground.delete(id)
            }
          }
          if (force) return true
          if (this.folds.get(id)?.revision === snapshot.revision) { this.changedSessions.delete(id); return false }
          if (snapshot.replayCacheKey === undefined || this.sourceKeys.get(id) !== snapshot.replayCacheKey) return true
          this.folds.set(id, { revision: snapshot.revision, seq: this.sessions.get(id).foldedSeq ?? 0 })
          this.changedSessions.delete(id)
          return false
        })
        const work = background ? this.selectBackground(pending) : pending
        const deferred = pending.length - work.length
        const results = await mapLimit(work, background ? 1 : this.foldConcurrency, async snapshot => {
          const id = snapshot.header.id
          try {
            this.changedSessions.delete(id)
            const read = await scope.read(id, { signal: controller.signal })
            // Unequal opaque revisions do not prove append-only prefix equality.
            // Rebuild into a detached row; a failed read/fold preserves the last successful row.
            const stats = createSessionStats(read.meta)
            const events = read.events.slice(read.inheritedEventCount)
            const seq = events.length ? foldEvents(stats, events) : read.inheritedEventCount
            const previous = this.sessions.get(id)
            const changed = previous === undefined || JSON.stringify(previous) !== JSON.stringify(stats)
            this.sessions.set(id, stats)
            if (changed) this.dirty = true
            if (snapshot.replayCacheKey !== this.sourceKeys.get(id)) {
              if (snapshot.replayCacheKey === undefined) this.sourceKeys.delete(id)
              else this.sourceKeys.set(id, snapshot.replayCacheKey)
              this.unwrittenProofs++
            }
            this.failedBackground.delete(id)
            this.#refusedRevisions.delete(id)
            this.folds.set(id, { revision: snapshot.revision, seq })
            return { folded: events.length > 0, changed, failed: false }
          } catch (error) {
            if (!controller.signal.aborted && snapshot.revision !== undefined && error?.name === 'SessionFormatUnsupportedError') {
              this.#refusedRevisions.set(id, snapshot.revision)
            }
            if (background && !controller.signal.aborted) {
              this.failedBackground.delete(id)
              this.failedBackground.add(id)
            }
            if (!controller.signal.aborted) this.logger.warn(`[skill-usage] session ${id} scan failed:`, error.message)
            return { folded: false, changed: false, failed: true }
          }
        })
        const folded = results.filter(result => result.folded).length
        const failed = results.filter(result => result.failed).length + knownRefusals + scope.omittedSourceCount
        this.built = failed === 0 && deferred === 0
        if (this.built) this.observedAt = scope.observedAt
        if (this.dirty || this.unwrittenProofs >= PROOF_CHECKPOINT || (!background && this.unwrittenProofs > 0)) await this.persist()
        this.lastScan = { folded, skipped: snapshots.length - pending.length - knownRefusals, failed, stale: !this.built, ...(deferred ? { deferred } : {}) }
        return this.lastScan
      }, { signal: controller.signal })
    } catch (error) {
      if (!controller.signal.aborted) this.logger.warn('[skill-usage] session list failed:', error.message)
      this.built = false
      return this.lastScan = { stale: true, failed: 1, error: controller.signal.aborted ? 'Session scan cancelled' : 'Session listing failed' }
    } finally {
      if (this.scanController === controller) this.scanController = undefined
    }
  }

  /** Debounce scans triggered by committed session events. */
  scheduleRefreshSoon(id) {
    if (this.disposed) return
    if (id !== undefined) { this.changedSessions.add(id); this.failedBackground.delete(id) }
    if (this.refreshTimer !== undefined) return
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined
      this.refreshAsync()
    }, this.flushRefreshMs)
  }

  /**
   * Return counts filtered by exact invocation timestamps.
   * @param options - Inclusive from and exclusive to epoch-ms cutoffs.
   * @returns Skill-only statistics with scan generation time.
   */
  snapshot(options = {}) {
    return { generatedAt: Date.now(), skillUsage: buildSkillUsage(this.sessions, options) }
  }
}
