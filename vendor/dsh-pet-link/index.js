/**
 * Host half of dsh-pet-link.
 *
 * The desktop pet cannot reach the Host on its own: DSH Desktop keeps its
 * authentication cookie inside the renderer process, and every route under
 * `/api` refuses a request without it. This half opens a tiny, token-guarded
 * mailbox on loopback outside that prefix, so the pet can list workspaces and
 * ask for a brand-new Session.
 *
 * Creating the Session happens *here*, on the Host, through `sessionController`.
 * It deliberately does not go through `uiWorkspace.openWorkspace` any more:
 * that path needs a live renderer, and closing the GUI used to take the pet's
 * only way of talking to DSH with it. The browser half is now a courtesy that
 * merely scrolls the GUI to the Session we already created.
 *
 * Named exports only: a default export makes the Loader collapse the namespace.
 */
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export const name = 'dsh-pet-link'

/** Route prefix; deliberately outside `/api`, which the connection service owns. */
const ROUTE = '/pet-link'
const TOKEN_FILE = process.env.DSH_PET_LINK_HANDOFF ?? join(homedir(), '.dsh', 'pet-link.json')
/**
 * Where dsh-session-memory keeps its files, resolved the same way that plugin
 * resolves it. The pet is a separate process and cannot see this Host's
 * environment, so the path has to travel in the hand-off file; without it the
 * pet would write to `~/.dsh/session-memory` while the plugin reads
 * `~/.dsh/profiles/<profile>/session-memory` and never see the entry.
 */
const MEMORY_DIR =
  process.env.DSH_SESSION_MEMORY_DIR ??
  join(process.env.DSH_PROFILE_DIR ?? join(homedir(), '.dsh'), 'session-memory')
const MAX_BODY_BYTES = 8 * 1024
/** How often a missing hand-off file is re-published. */
const REFRESH_MS = 3000
/** Prompts carry a wall clock; the pet always runs on the machine's own zone. */
const CLIENT_TIME_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone

/** Length-checked, constant-time comparison for the shared secret. */
function tokenMatches(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

/** Whether the peer is this machine. */
function isLoopback(req) {
  const address = req.socket?.remoteAddress ?? ''
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': body.length,
    'cache-control': 'no-store',
  })
  res.end(body)
}

/** Read one small JSON body; rejects anything oversized or malformed. */
async function readJson(req) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('body too large'), { status: 413 })
    chunks.push(chunk)
  }
  if (size === 0) return {}
  try {
    const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    return parsed !== null && typeof parsed === 'object' ? parsed : {}
  } catch {
    throw Object.assign(new Error('body is not JSON'), { status: 400 })
  }
}

/**
 * Cancellation token for one Session call.
 *
 * `sessionController.prompt` and `list` are `@Remote` methods whose second
 * parameter is an AbortSignal; they call `signal.throwIfAborted()` before doing
 * any work, so omitting it throws `Cannot read properties of undefined
 * (reading 'throwIfAborted')` instead of prompting. A plain timeout signal is
 * enough here: nothing on this side ever cancels a prompt mid-flight.
 */
function callSignal(ms = 30000) {
  return AbortSignal.timeout(ms)
}

/** Human-readable text for anything the Session service may throw. */
function messageOf(error) {
  const code = error?.rpcError?.code ?? error?.code
  const text = error?.message ?? String(error)
  return code === undefined ? text : `${code}: ${text}`
}

/**
 * Flatten one history record into the text a bubble can show.
 *
 * The pet only wants prose: `assistant/message` and `user/message` carry a
 * `content` array of parts, and everything else (tool calls, stream chunks,
 * request headers) is noise there. Returning `null` for those keeps the reply
 * payload small — a single turn can easily log a few hundred events.
 *
 * @param record - one `SessionHistoryRecord`.
 * @returns role, sequence and joined text, or `null` when there is nothing to say.
 */
function recordText(record) {
  const event = record?.event
  if (event === null || typeof event !== 'object') return null
  if (event.type !== 'assistant/message' && event.type !== 'user/message') return null
  const content = event.data?.message?.content
  if (!Array.isArray(content)) return null
  const parts = []
  for (const part of content) {
    if (part?.type === 'text' && typeof part.text === 'string' && part.text.trim() !== '') parts.push(part.text)
  }
  if (parts.length === 0) return null
  return {
    role: event.type === 'assistant/message' ? 'assistant' : 'user',
    seq: event.seq,
    text: parts.join('\n'),
  }
}

/**
 * Reduce one committed event to the little the pet needs to pick a face.
 *
 * A running turn logs a few hundred events; only the handful that say *what is
 * happening right now* matter here, so everything else collapses to `null`.
 *
 * @param event - one committed Session event.
 * @returns the activity slice, or `null` when the event says nothing about it.
 */
function activityOf(event) {
  if (event === null || typeof event !== 'object') return null
  const type = event.type
  const seq = event.seq
  if (type === 'turn/start') return { seq, type }
  if (type === 'tool/call') {
    return { seq, type, name: typeof event.data?.name === 'string' ? event.data.name : null }
  }
  if (type === 'tool/result') {
    return { seq, type, name: null, isError: event.data?.message?.isError === true }
  }
  if (type === 'assistant/message') return { seq, type }
  if (type === 'turn/end') {
    const reason = event.data?.reason
    const kind = typeof reason === 'string' ? reason : typeof reason?.kind === 'string' ? reason.kind : null
    return { seq, type, reason: kind }
  }
  return null
}

/**
 * @param ctx - Host context that owns the web server and the workspace registry.
 */
export function apply(ctx) {
  const token = randomBytes(24).toString('base64url')
  /** One outstanding navigation hint; the Client half takes it and clears it. */
  let pending = null

  ctx.inject(['webServer', 'workspaceRegistry'], (scoped) => {
    const webServer = scoped.webServer
    const registry = scoped.workspaceRegistry
    if (webServer === undefined || registry === undefined) return

    /** Resolved lazily: the Session service activates on its own schedule. */
    const sessions = () => {
      try {
        return scoped.get('sessionController')
      } catch {
        return undefined
      }
    }

    /** The listener binds after activation, so the origin may not exist yet. */
    const currentOrigin = () => {
      try {
        return webServer.getOrigin()
      } catch {
        return undefined
      }
    }

    // Publish the address and secret for the pet process. The file is the
    // only hand-off: no HTTP endpoint hands out the token. It is rewritten on
    // a timer because anything that deletes it (a crash, a cleaner, a stale
    // run) would otherwise leave the pet unable to reach a healthy Host.
    scoped.effect(() => {
      let boot
      let beat
      let published
      const publish = () => {
        const origin = currentOrigin()
        if (origin === undefined) {
          boot = setTimeout(publish, 500)
          return
        }
        if (origin === published) return
        mkdir(dirname(TOKEN_FILE), { recursive: true })
          .then(() => writeFile(TOKEN_FILE, JSON.stringify({ origin, token, pid: process.pid, memoryDir: MEMORY_DIR, updatedAt: Date.now() }, null, 2), 'utf8'))
          .then(() => { published = origin })
          .catch((error) => { console.warn('dsh-pet-link: could not publish the hand-off file:', error) })
      }
      publish()
      beat = setInterval(() => {
        if (published !== undefined && !existsSync(TOKEN_FILE)) published = undefined
        publish()
      }, REFRESH_MS)
      return () => {
        if (boot !== undefined) clearTimeout(boot)
        clearInterval(beat)
        // A stale file would let the pet talk to a dead port; removing it also
        // signals "DSH is not running" to the pet.
        if (published !== undefined) void rm(TOKEN_FILE, { force: true }).catch(() => {})
      }
    }, 'dsh-pet-link: hand-off file')

    /**
     * @param path - exact pathname to claim.
     * @param method - the only method this route answers.
     * @param handler - receives the request, returns `{status?, body}`.
     */
    const route = (path, method, handler) => {
      scoped.effect(() => webServer.register({
        kind: 'exact',
        path,
        handler: async (req, res) => {
          try {
            if (!isLoopback(req)) return sendJson(res, 403, { ok: false, error: 'loopback-only' })
            if ((req.method ?? 'GET') !== method) return sendJson(res, 405, { ok: false, error: 'method-not-allowed' })
            const result = await handler(req)
            sendJson(res, result.status ?? 200, result.body)
          } catch (error) {
            sendJson(res, error?.status ?? 500, { ok: false, error: messageOf(error) })
          }
        },
      }), `dsh-pet-link: route ${path}`)
    }

    /** Require the shared secret on every pet-facing endpoint. */
    const guarded = (handler) => async (req) => {
      const given = req.headers?.['x-pet-token']
      if (!tokenMatches(typeof given === 'string' ? given : '', token)) {
        return { status: 401, body: { ok: false, error: 'unauthorized' } }
      }
      return handler(req)
    }

    /** The pet's liveness probe; it also proves the plugin is active. */
    route(`${ROUTE}/ping`, 'GET', async () => ({
      body: { ok: true, name, version: '2.1.2', canCreate: sessions() !== undefined },
    }))

    route(`${ROUTE}/workspaces`, 'GET', guarded(async () => ({
      body: {
        ok: true,
        workspaces: registry.list().map((workspace) => ({
          id: String(workspace.id),
          title: workspace.title,
          path: workspace.path,
          sessionCount: workspace.sessionIds.length,
        })),
      },
    })))

    /**
     * Create a real Session on the Host and, when text is given, prompt it.
     *
     * `sessionController.create` is the same call the GUI makes; the difference
     * is that nothing here needs a renderer, a focused window, or a navigation
     * grant, so the pet keeps working while DSH sits in the background.
     */
    route(`${ROUTE}/open`, 'POST', guarded(async (req) => {
      const body = await readJson(req)
      const workspaceId = typeof body.workspaceId === 'string' ? body.workspaceId : undefined
      if (workspaceId === undefined) return { status: 400, body: { ok: false, error: 'workspaceId is required' } }
      if (!registry.list().some((workspace) => String(workspace.id) === workspaceId)) {
        return { status: 404, body: { ok: false, error: 'workspace/not-found' } }
      }
      const controller = sessions()
      if (controller === undefined) return { status: 503, body: { ok: false, error: 'sessionController/unavailable' } }

      const agentPreset = typeof body.agentPreset === 'string' && body.agentPreset !== '' ? body.agentPreset : undefined
      let created
      try {
        created = await controller.create({ workspaceId, ...(agentPreset === undefined ? {} : { agentPreset }) })
      } catch (error) {
        return { status: 500, body: { ok: false, error: 'create failed — ' + messageOf(error) } }
      }

      const sessionId = created.sessionId
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      // The pet waits for the reply after this cut, so hand it over up front.
      let cursorBefore = null
      if (text !== '') {
        try {
          const state = await controller.state({ sessionId }, callSignal())
          cursorBefore = state?.cursor ?? null
        } catch {
          // A missing baseline only costs one redundant message in the bubble.
        }
        try {
          await controller.prompt({
            requestId: randomBytes(12).toString('hex'),
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text }],
            ...(CLIENT_TIME_ZONE === undefined ? {} : { clientTimeZone: CLIENT_TIME_ZONE }),
          }, callSignal())
        } catch (error) {
          return { status: 500, body: { ok: false, error: 'prompt failed — ' + messageOf(error), sessionId } }
        }
      }

      // Tell the GUI (if one is open) to show this Session. Best effort: the
      // Session already exists and the prompt is already queued either way.
      pending = { sessionId, workspaceId, at: Date.now() }
      return { body: { ok: true, sessionId, sent: text !== '', preset: created.agentPreset ?? null, cursorBefore } }
    }))

    /**
     * Send one line into an existing Session.
     *
     * The pet remembers the Session it created, so a follow-up lands in the
     * same conversation instead of spawning a new one per keystroke.
     */
    route(`${ROUTE}/say`, 'POST', guarded(async (req) => {
      const body = await readJson(req)
      const text = typeof body.text === 'string' ? body.text.trim() : ''
      if (text === '') return { status: 400, body: { ok: false, error: 'text is required' } }
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
      const controller = sessions()
      if (controller === undefined) return { status: 503, body: { ok: false, error: 'sessionController/unavailable' } }
      if (sessionId === undefined) return { status: 400, body: { ok: false, error: 'sessionId is required' } }
      // The pet waits for the reply after this cut, so hand it over up front.
      let cursorBefore = null
      try {
        const state = await controller.state({ sessionId }, callSignal())
        cursorBefore = state?.cursor ?? null
      } catch {
        // A missing baseline only costs one redundant message in the bubble.
      }
      try {
        await controller.prompt({
          requestId: randomBytes(12).toString('hex'),
          sessionId,
          mode: 'queue',
          content: [{ type: 'text', text }],
          ...(CLIENT_TIME_ZONE === undefined ? {} : { clientTimeZone: CLIENT_TIME_ZONE }),
        }, callSignal())
      } catch (error) {
        return { status: 500, body: { ok: false, error: 'prompt failed — ' + messageOf(error) } }
      }
      return { body: { ok: true, sessionId, cursorBefore } }
    }))

    /**
     * Wait for the assistant to answer, then hand back only its prose.
     *
     * The pet shows the reply in a speech bubble, so it needs text, not the raw
     * event log. `sessionController.wait` is the right primitive: it blocks
     * until the Session goes quiet (or the deadline passes) and returns the
     * assistant records after `afterSeq`, so a reply that already landed is
     * still delivered instead of being missed by a naive poll.
     *
     * `reason` is passed through untouched: `input-required` means the turn is
     * parked on an approval the pet cannot answer, and `timeout` with no
     * messages means "still working, ask again".
     */
    route(`${ROUTE}/reply`, 'POST', guarded(async (req) => {
      const body = await readJson(req)
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
      if (sessionId === undefined) return { status: 400, body: { ok: false, error: 'sessionId is required' } }
      const controller = sessions()
      if (controller === undefined) return { status: 503, body: { ok: false, error: 'sessionController/unavailable' } }
      const timeoutMs = Number.isFinite(body.timeoutMs) ? Math.max(1000, Math.min(120000, Math.round(body.timeoutMs))) : 25000
      const afterSeq = Number.isFinite(body.afterSeq) ? Math.round(body.afterSeq) : undefined

      let value
      try {
        value = await controller.wait({
          sessionId,
          timeoutMs,
          maxMessages: 8,
          ...(afterSeq === undefined ? {} : { afterSeq }),
        }, callSignal(timeoutMs + 5000))
      } catch (error) {
        return { status: 500, body: { ok: false, error: 'wait failed — ' + messageOf(error) } }
      }

      const records = Array.isArray(value?.output?.records) ? value.output.records : []
      const messages = records.map(recordText).filter((item) => item !== null && item.role === 'assistant')
      return {
        body: {
          ok: true,
          reason: value?.reason ?? 'timeout',
          running: value?.state?.running === true,
          active: value?.state?.active === true,
          cursor: value?.state?.cursor ?? null,
          truncated: value?.output?.truncated === true,
          messages,
        },
      }
    }))

    /**
     * What is this Session doing *right now*?
     *
     * `/reply` only speaks when the turn is over, which leaves the pet frozen
     * for the whole time a long task runs. This endpoint is the cheap poll the
     * pet runs meanwhile: it reads the tail of the log and reports the newest
     * `turn/start`, `tool/call`, `tool/result` and `turn/end`, which is enough
     * to tell "thinking" from "running a command" from "wrote a file".
     *
     * Read-only by construction: `events` never activates or observes the
     * Session, so polling this cannot keep a closed Session alive.
     */
    route(`${ROUTE}/activity`, 'POST', guarded(async (req) => {
      const body = await readJson(req)
      const sessionId = typeof body.sessionId === 'string' && body.sessionId !== '' ? body.sessionId : undefined
      if (sessionId === undefined) return { status: 400, body: { ok: false, error: 'sessionId is required' } }
      const controller = sessions()
      if (controller === undefined) return { status: 503, body: { ok: false, error: 'sessionController/unavailable' } }
      const afterSeq = Number.isFinite(body.afterSeq) ? Math.round(body.afterSeq) : -1

      let page
      try {
        page = await controller.events({ address: { kind: 'session', sessionId }, maxMessages: 40 }, callSignal(15000))
      } catch (error) {
        return { status: 500, body: { ok: false, error: 'events failed — ' + messageOf(error) } }
      }

      const records = Array.isArray(page?.records) ? page.records : []
      const items = []
      for (const record of records) {
        const slice = activityOf(record?.event)
        if (slice !== null && slice.seq > afterSeq) items.push(slice)
      }
      // Newest wins: the pet only draws one face, so the tail is the whole answer.
      const latest = items.length === 0 ? null : items[items.length - 1]
      return {
        body: {
          ok: true,
          cursor: page?.cursor ?? null,
          latest,
          // The whole tail lets the pet distinguish "tool failed" from "tool ran".
          recent: items.slice(-6),
        },
      }
    }))

    /**
     * Which Sessions are alive right now, newest first.
     *
     * Lets the pet resume the conversation it started after a restart instead
     * of silently opening a second one.
     */
    route(`${ROUTE}/sessions`, 'GET', guarded(async () => {
      const controller = sessions()
      if (controller === undefined) return { status: 503, body: { ok: false, error: 'sessionController/unavailable' } }
      let value
      try {
        value = await controller.list({}, callSignal())
      } catch (error) {
        return { status: 500, body: { ok: false, error: messageOf(error) } }
      }
      const items = Array.isArray(value?.items) ? value.items : []
      return {
        body: {
          ok: true,
          sessions: items.slice(0, 20).map((item) => ({
            sessionId: String(item.sessionId),
            cwd: item.cwd ?? null,
            // 会话标题来自 `title` 投影，列表行的 hints 里就有，不必再开一次会话
            title: typeof item.projections?.values?.title === 'string' ? item.projections.values.title : null,
            running: item.running === true,
            blank: item.blank === true,
            updatedAt: item.updatedAt ?? null,
          })),
        },
      }
    }))

    // Read-and-clear: the browser half polls this. It carries no secret because
    // the page cannot read the hand-off file, and a cross-origin page cannot
    // read this response either, so the worst case is a dropped request.
    route(`${ROUTE}/pending`, 'GET', async () => {
      const request = pending
      pending = null
      return { body: { ok: true, request: request === null ? null : { sessionId: request.sessionId, workspaceId: request.workspaceId, at: request.at } } }
    })
  })
}

/** Exposed so a test harness can locate the hand-off file. */
export { TOKEN_FILE }