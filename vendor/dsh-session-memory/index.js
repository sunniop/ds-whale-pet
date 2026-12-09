/**
 * dsh-session-memory
 *
 * Per-conversation memory for DeepSeek Harness.
 *
 * Each session owns one JSON file keyed by its exact session id, so a memory
 * written in one conversation never appears in another. Stored entries are
 * rendered into that session's prompt, and the agent reads and writes them
 * through three tools.
 *
 * Storage is plain files: no database, no daemon, no extra dependency.
 */

import { mkdirSync, readFileSync, renameSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

/** Upper bound on stored entries per session; the oldest are dropped first. */
const MAX_ENTRIES = 200
/** Upper bound on the characters rendered into one prompt. */
const MAX_RENDER_CHARS = 4000
/** Prompt section order: after the core rules, before late reminders. */
const SECTION_ORDER = 8700
const SECTION_NAME = 'session-memory'

const STORE_DIR =
  process.env.DSH_SESSION_MEMORY_DIR ||
  join(process.env.DSH_PROFILE_DIR || join(homedir(), '.dsh'), 'session-memory')

export const name = 'session-memory'
export const inject = ['tools', 'systemPrompt']

// ---------------------------------------------------------------- storage

/** Session ids are already filename-safe; sanitize anyway. */
function fileOf(sessionId) {
  return join(STORE_DIR, String(sessionId).replace(/[^A-Za-z0-9._-]/g, '_') + '.json')
}

function emptyRecord(sessionId) {
  return { sessionId: String(sessionId), entries: [], nextId: 1 }
}

function readRecord(sessionId) {
  if (!sessionId) return emptyRecord('')
  try {
    const parsed = JSON.parse(readFileSync(fileOf(sessionId), 'utf8'))
    if (!parsed || !Array.isArray(parsed.entries)) return emptyRecord(sessionId)
    return {
      sessionId: String(sessionId),
      entries: parsed.entries.filter(
        (entry) => entry && typeof entry.id === 'number' && typeof entry.text === 'string',
      ),
      nextId: Number.isInteger(parsed.nextId) ? parsed.nextId : parsed.entries.length + 1,
    }
  } catch {
    return emptyRecord(sessionId)
  }
}

/** Write through a temporary file so an interrupted run cannot truncate the store. */
function writeRecord(record) {
  mkdirSync(STORE_DIR, { recursive: true })
  const file = fileOf(record.sessionId)
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify(record, null, 2), 'utf8')
  renameSync(temp, file)
}

function addEntry(sessionId, text) {
  const record = readRecord(sessionId)
  const entry = { id: record.nextId, text: text.trim(), createdAt: new Date().toISOString() }
  record.nextId += 1
  record.entries.push(entry)
  if (record.entries.length > MAX_ENTRIES) {
    record.entries = record.entries.slice(record.entries.length - MAX_ENTRIES)
  }
  writeRecord(record)
  return { entry, total: record.entries.length }
}

function forgetEntries(sessionId, id) {
  const record = readRecord(sessionId)
  const before = record.entries.length
  if (id === 'all') record.entries = []
  else record.entries = record.entries.filter((entry) => entry.id !== id)
  const removed = before - record.entries.length
  if (removed > 0) writeRecord(record)
  return { removed, total: record.entries.length }
}

// ---------------------------------------------------------------- rendering

function renderEntries(entries) {
  if (entries.length === 0) return ''
  const kept = []
  let used = 0
  // Walk newest to oldest so a tight budget keeps the most recent notes.
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const line = `- [#${entries[index].id}] ${entries[index].text}`
    if (used + line.length > MAX_RENDER_CHARS) break
    kept.push(line)
    used += line.length + 1
  }
  kept.reverse()

  const lines = [
    '## Session memory',
    '',
    'Notes this conversation saved earlier. They belong to this session only.',
    '',
    ...kept,
  ]
  if (kept.length < entries.length) {
    lines.push('', `(${entries.length - kept.length} older entries omitted; read them with memory_list.)`)
  }
  return lines.join('\n')
}

function memoryBlock(sessionId) {
  return renderEntries(readRecord(sessionId).entries)
}

/** Resolve the assembling session from the prompt-assembly context. */
function sessionIdOf(context) {
  const agent = context?.agent
  return agent?.id ?? agent?.session?.id ?? context?.session?.id
}

function textBlocks(text) {
  return [{ type: 'text', text }]
}

function summarizeEntries(entries) {
  if (entries.length === 0) return 'No memories stored in this session yet.'
  const body = entries.map((entry) => `#${entry.id} (${entry.createdAt}) ${entry.text}`).join('\n')
  return `${entries.length} ${entries.length === 1 ? 'memory' : 'memories'} in this session:\n\n${body}`
}

function requireSession(exec, toolName) {
  const sessionId = exec?.agent?.id
  if (!sessionId) throw new Error(`${toolName} needs a session context`)
  return sessionId
}

// ---------------------------------------------------------------- plugin

export function apply(ctx) {
  // ---- tools

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'memory_save',
        description:
          "Save one durable note to this conversation's own memory. Use it for decisions, constraints, " +
          'and facts worth keeping across turns. The note is visible only in this session.',
        parameters: {
          type: 'object',
          properties: {
            text: {
              type: 'string',
              description: 'One self-contained note. State the fact and, when it matters, the reason.',
            },
          },
          required: ['text'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: { id: { type: 'number' }, total: { type: 'number' } },
          },
          render(_args, value) {
            const stored = value ?? {}
            return textBlocks(`Saved as #${stored.id}. This session now holds ${stored.total} memories.`)
          },
        },
        async execute(args, exec) {
          const sessionId = requireSession(exec, 'memory_save')
          const text = typeof args?.text === 'string' ? args.text.trim() : ''
          if (!text) throw new Error('text must be a non-empty string')
          const { entry, total } = addEntry(sessionId, text)
          return { id: entry.id, total }
        },
      }),
    'session-memory.save()',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'memory_list',
        description: 'List every memory stored in this conversation. Returns nothing from other sessions.',
        parameters: { type: 'object', properties: {}, additionalProperties: false },
        output: {
          schema: {
            type: 'object',
            properties: {
              count: { type: 'number' },
              entries: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'number' },
                    text: { type: 'string' },
                    createdAt: { type: 'string' },
                  },
                },
              },
            },
          },
          render(_args, value) {
            return textBlocks(summarizeEntries(value?.entries ?? []))
          },
        },
        async execute(_args, exec) {
          const entries = readRecord(requireSession(exec, 'memory_list')).entries
          return { count: entries.length, entries }
        },
      }),
    'session-memory.list()',
  )

  ctx.effect(
    () =>
      ctx.tools.register({
        name: 'memory_forget',
        description:
          'Delete memories from this conversation. Pass an id from memory_list to drop one entry, ' +
          'or "all" to clear the session.',
        parameters: {
          type: 'object',
          properties: {
            id: {
              type: 'string',
              description: 'Entry id as shown by memory_list, or "all" to clear every memory in this session.',
            },
          },
          required: ['id'],
          additionalProperties: false,
        },
        output: {
          schema: {
            type: 'object',
            properties: { removed: { type: 'number' }, total: { type: 'number' } },
          },
          render(_args, value) {
            const result = value ?? {}
            return textBlocks(
              `Removed ${result.removed ?? 0}. This session now holds ${result.total ?? 0} memories.`,
            )
          },
        },
        async execute(args, exec) {
          const sessionId = requireSession(exec, 'memory_forget')
          const raw = args?.id
          const target = raw === 'all' ? 'all' : Number.parseInt(String(raw), 10)
          if (target !== 'all' && !Number.isInteger(target)) {
            throw new Error('id must be an entry number or "all"')
          }
          return forgetEntries(sessionId, target)
        },
      }),
    'session-memory.forget()',
  )

  // ---- prompt injection
  //
  // The global section is the fallback for assemblies that carry a session in
  // their context. The per-agent section registered below carries the same name
  // and shadows it, so a live agent always reads its own store.

  ctx.effect(
    () =>
      ctx.systemPrompt.section({
        name: SECTION_NAME,
        order: SECTION_ORDER,
        interpolate: false,
        text: (context) => memoryBlock(sessionIdOf(context)),
      }),
    'session-memory.fallback()',
  )

  const agentDisposers = new Map()

  ctx.effect(() => {
    const stop = ctx.on('agent/created', function onAgentCreated(payload) {
      const agent = payload?.agent
      const sessionId = agent?.id
      const agentCtx = agent?.ctx ?? this?.ctx
      if (!sessionId || !agentCtx || typeof agentCtx.effect !== 'function') return

      const key = String(sessionId)
      const previous = agentDisposers.get(key)
      if (previous) previous()

      const dispose = agentCtx.effect(
        () =>
          agentCtx.systemPrompt.section({
            name: SECTION_NAME,
            order: SECTION_ORDER,
            interpolate: false,
            text: () => memoryBlock(sessionId),
          }),
        'session-memory.agent()',
      )
      agentDisposers.set(key, dispose)
    })

    return () => {
      stop()
      for (const dispose of agentDisposers.values()) {
        try {
          dispose()
        } catch {
          // already released with its agent
        }
      }
      agentDisposers.clear()
    }
  }, 'session-memory.agents()')
}

// ---------------------------------------------------------------- maintenance

/** List the session stores currently on disk. */
export function listStoredSessions() {
  try {
    return readdirSync(STORE_DIR).filter((entry) => entry.endsWith('.json'))
  } catch {
    return []
  }
}

/** Delete one session's store. */
export function removeStoredSession(sessionId) {
  try {
    unlinkSync(fileOf(sessionId))
    return true
  } catch {
    return false
  }
}
