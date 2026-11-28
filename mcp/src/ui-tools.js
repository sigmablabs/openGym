/* IronWill's in-chat log page (MCP Apps, SEP-1865; IronWill fork addition).
   `show_workout` opens today's session (preview_session's numbers) as a small app inside ChatGPT or
   Claude. The page (ui/log.html) logs sets on the device and saves the finished workout with
   log_workout through the host, then asks the assistant to review it in the same chat.
   The resource URI carries a hash of the page: hosts such as ChatGPT cache UI by URI. */
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js'
import { previewSession, isoDate } from './tools.js'
import { currentProfile, localUid } from './state.js'

const HTML = readFileSync(new URL('./ui/log.html', import.meta.url), 'utf8')
export const UI_URI = `ui://ironwill/log-${createHash('sha256').update(HTML).digest('hex').slice(0, 12)}.html`
export const UI_MIME = 'text/html;profile=mcp-app'

/** The full app's address, for the page's "Open the full app" link. */
const appUrl = () => ((process.env.ORIGIN || '').replace(/\/+$/, '') + String(process.env.BASE_PATH || '').replace(/\/+$/, '')) || null

/** The session as a few lines the assistant can talk about (the page shows the rest). */
function summary(p) {
  if (!p || p.rest_day || !p.exercises?.length) return `No routine is scheduled for ${p?.date || 'today'} (rest day). The IronWill log page is open but empty.`
  const lines = p.exercises.map(e => {
    const work = e.opening_sets.filter(s => s.phase === 'work')
    const sets = work.length ? `${work.length} × ${work[0].label}` : e.planned?.summary || ''
    return `- ${e.name}: ${sets}${e.prescription?.why ? ` (${e.prescription.why})` : ''}`
  })
  return [`${p.routine_name}, ${p.date} (${p.unit}). Opened in the IronWill log page above; the user logs there and you'll get a message when they finish.`, ...lines].join('\n')
}

/** The page as a resource read, under whichever address was asked for. */
const contents = uri => ({
  contents: [{
    uri, mimeType: UI_MIME, text: HTML,
    _meta: {
      ui: { prefersBorder: true },
      'openai/widgetDescription': 'The user\'s workout for today, which they log set by set. It saves the finished workout itself.',
      'openai/widgetPrefersBorder': true,
    },
  }],
})

/* ---- Drafts: the log page's in-progress workout, so it continues on another device ----
   One small JSON file per profile under MCP_DRAFT_DIR (default ./data/drafts, git-ignored), keyed
   by date and routine. The newest save wins, timed by this server's clock, so devices whose clocks
   disagree still agree on which is newer. A draft is two days old at most, and cleared once the
   workout is saved. Only the log page calls these tools (MCP Apps visibility "app"). */
const DRAFT_DIR = process.env.MCP_DRAFT_DIR || path.join(process.cwd(), 'data', 'drafts')
const DRAFT_MAX_AGE = 2 * 24 * 3600 * 1000
const draftUid = () => { const p = currentProfile(); const id = p?.user?.id || localUid?.(); return id ? String(id).replace(/[^a-zA-Z0-9_-]/g, '') : null }
const draftFile = uid => path.join(DRAFT_DIR, uid + '.json')
function readDrafts(uid) {
  try {
    const all = JSON.parse(readFileSync(draftFile(uid), 'utf8')) || {}
    const now = Date.now()
    for (const k of Object.keys(all)) if (!(now - (all[k]?.updated || 0) < DRAFT_MAX_AGE)) delete all[k]
    return all
  } catch { return {} }
}
function writeDrafts(uid, all) {
  mkdirSync(DRAFT_DIR, { recursive: true, mode: 0o700 })
  const f = draftFile(uid), tmp = f + '.' + process.pid + '.tmp'
  writeFileSync(tmp, JSON.stringify(all), { mode: 0o600 })
  renameSync(tmp, f)   // whole file or none, as the api's own writes
}
const draftKey = (date, rid) => date + '|' + rid
const setSchema = z.object({ w: z.number().min(0).max(2000).nullable().optional(), r: z.number().int().min(0).max(1000).nullable().optional(),
  sec: z.number().min(0).max(86400).nullable().optional(), done: z.boolean().optional() })
const appOnly = { ui: { visibility: ['app'] } }
const json = obj => ({ content: [{ type: 'text', text: JSON.stringify(obj) }], structuredContent: obj })

export function registerUi(server, { around = fn => fn(), allowed = () => true } = {}) {
  server.registerResource('IronWill log', UI_URI, {
    mimeType: UI_MIME,
    description: 'The IronWill log page: today\'s workout, logged set by set inside the conversation.',
  }, async () => contents(UI_URI))
  // Any earlier version's address answers with the current page. A chat app keeps the tool list
  // (and so the page address) it fetched when the conversation started: without this, every
  // update would leave those apps reading an address that no longer exists, an empty frame
  // (seen in the Claude phone app). New addresses still bust caches keyed by URI (ChatGPT).
  server.registerResource('IronWill log (earlier versions)',
    new ResourceTemplate('ui://ironwill/log-{version}.html', { list: undefined }),
    { mimeType: UI_MIME, description: 'The current IronWill log page, for an address from an earlier version.' },
    async uri => contents(uri.href))

  if (allowed('get_log_draft')) server.registerTool('get_log_draft', {
    title: 'Log page draft',
    description: 'For the IronWill log page only: the sets of a workout in progress, saved from another device. Not for the assistant.',
    inputSchema: { date: isoDate(), routine_id: z.string().min(1).max(80) },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: appOnly,
  }, async ({ date, routine_id }) => {
    const uid = draftUid(); if (!uid) return json({ draft: null })
    return json({ draft: readDrafts(uid)[draftKey(date, routine_id)] || null, now: Date.now() })
  })
  if (allowed('save_log_draft')) server.registerTool('save_log_draft', {
    title: 'Save log page draft',
    description: 'For the IronWill log page only: keeps the sets of the workout in progress so it can continue on another device; clear removes it once saved. Not for the assistant.',
    inputSchema: { date: isoDate(), routine_id: z.string().min(1).max(80), start: z.number().min(0).optional(),
      sets: z.array(z.array(setSchema).max(40)).max(40).optional(), clear: z.boolean().optional() },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    _meta: appOnly,
  }, async ({ date, routine_id, start, sets, clear }) => {
    const uid = draftUid(); if (!uid) return json({ saved: false })
    const all = readDrafts(uid), key = draftKey(date, routine_id)
    if (clear) { delete all[key]; writeDrafts(uid, all); return json({ cleared: true }) }
    if (!sets) return json({ saved: false, problem: 'sets or clear' })
    const updated = Date.now()
    all[key] = { start: start || 0, sets, updated }
    writeDrafts(uid, all)
    return json({ saved: true, updated })
  })

  if (!allowed('show_workout')) return
  server.registerTool('show_workout', {
    title: 'Show workout',
    description: 'Open the IronWill log page in this conversation, on the session a routine will start with (today\'s scheduled routine unless routine_id or date says otherwise): exercises, sets and targets after the progression policy, each with its reason. The user ticks sets there; when they finish, the page saves the workout (log_workout) and posts a message asking you to review it. Use it whenever the user is about to train or asks for their workout. Clients without in-chat apps get the same plan as text.',
    inputSchema: {
      routine_id: z.string().min(1).optional().describe('Routine to open. Defaults to the routine scheduled for `date`.'),
      date: isoDate().optional().describe('YYYY-MM-DD. Defaults to today.'),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
    _meta: {
      ui: { resourceUri: UI_URI }, 'ui/resourceUri': UI_URI,
      'openai/outputTemplate': UI_URI, 'openai/widgetAccessible': true,
      'openai/toolInvocation/invoking': 'Opening your workout…', 'openai/toolInvocation/invoked': 'Workout ready',
    },
  }, async params => {
    try {
      const preview = await around(() => previewSession.handler(params || {}))
      if (process.env.MCP_LOG_CALLS) console.error(`[tool] show_workout ok: ${preview?.routine_name || 'rest day'}`)
      return { content: [{ type: 'text', text: summary(preview) }], structuredContent: { preview, app_url: appUrl() } }
    } catch (err) {
      return { isError: true, content: [{ type: 'text', text: `${err.code || 'ERROR'}: ${err.message}` }] }
    }
  })
}
