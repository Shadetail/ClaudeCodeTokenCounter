import type { EngineInterface, Register, SessionCost, SessionUsage } from 'claude-code'

// One read of the transcript copies at most this many bytes (the API's limit
// is 4 MiB to a read).
const CHUNK = 2 * 1024 * 1024

// The status line as last sent, so an unchanged one sends nothing.
let shown: string | undefined

// Input tokens the last response was answered over; undefined before one.
let tokens: number | undefined

// What the session has cost so far, as /cost totals it: an estimate at API
// list prices. Undefined where the host keeps no ledger.
let cost: SessionCost | undefined

// The transcript as read so far: which file, how many of its bytes, the
// unfinished last line, and the id of every model response met in it.
let path = ''
let offset = 0
let tail = ''
let requests = new Set<string>()

// One count runs at a time; a call that arrives meanwhile asks for one more
// pass and waits on the same promise.
let counting: Promise<void> | undefined
let isStale = false

/** 842 -> "842", 326400 -> "326k", 1234000 -> "1.2M". */
function format(n: number): string {
  if (n >= 999_500) {
    return `${(n / 1_000_000).toFixed(1)}M`
  }

  return n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`
}

/**
 * 3.4249 -> "$3.42"; with a model in it that this build has no price for,
 * which /cost then prices at another model's rates, "~$3.42".
 */
function price({ usd, hasUnknownPrice }: SessionCost): string {
  return `${hasUnknownPrice ? '~' : ''}$${usd.toFixed(2)}`
}

function forget(transcript: string) {
  path = transcript
  offset = 0
  tail = ''
  requests = new Set()
}

/**
 * Notes the model response a transcript line belongs to. A response is
 * written as one line per block, all under one message id, so the ids count
 * the requests the main conversation was billed for.
 */
function note(line: string) {
  if (!line.includes('"type":"assistant"')) {
    return
  }

  try {
    const entry = JSON.parse(line)
    const message = entry.message ?? {}
    const isRequest =
      entry.type === 'assistant' &&
      entry.isSidechain !== true &&
      entry.isApiErrorMessage !== true &&
      message.model !== '<synthetic>' &&
      typeof message.id === 'string'

    if (isRequest) {
      requests.add(message.id)
    }
  } catch {
    // A line cut short or not JSON: no response to count.
  }
}

/** Reads what the transcript gained since the last read. */
async function readNew($: EngineInterface) {
  const { transcriptPath } = await $.session.info()

  if (transcriptPath !== path) {
    forget(transcriptPath)
  }

  if (path === '') {
    return
  }

  const { size } = await $.fs.stat(path)

  if (size < offset) {
    forget(path)
  }

  while (offset < size) {
    const length = Math.min(CHUNK, size - offset)
    // A chunk's edge may cut a character in two, which reads as U+FFFD on
    // either side: the line still parses, and the ids are ASCII.
    const text = await $.fs.read(path, { offset, length })
    offset += length

    const lines = (tail + text).split('\n')
    tail = lines.pop() ?? ''
    lines.forEach(note)
  }
}

async function drain($: EngineInterface) {
  try {
    do {
      isStale = false
      // A failed pass must still yield to a refresh queued during the read.
      await readNew($).catch(() => {})
    } while (isStale)
  } finally {
    counting = undefined
  }
}

/** Resolves once the transcript is read up to now, whoever started the read. */
function count($: EngineInterface): Promise<void> {
  if (counting) {
    isStale = true
  } else {
    counting = drain($)
  }

  return counting
}

function show($: EngineInterface) {
  const parts: string[] = []

  if (tokens !== undefined) {
    parts.push(format(tokens))
  }

  if (requests.size > 0) {
    parts.push(`${requests.size}t`)
  }

  // Nothing is priced before the first response, and a bare $0.00 says
  // nothing, so the cost waits until it rounds to a cent.
  if (cost !== undefined && cost.usd >= 0.005) {
    parts.push(price(cost))
  }

  const text = parts.join(' - ')

  if (text === shown) {
    return
  }

  $.ui.status(text === '' ? undefined : text)
  shown = text
}

/** Counts again, then shows the window's fill and the cost as `usage` has them. */
async function update($: EngineInterface, usage: Pick<SessionUsage, 'context' | 'cost'>) {
  tokens = usage.context.tokens
  cost = usage.cost
  await count($)
  show($)
}

async function refresh($: EngineInterface) {
  await update($, await $.session.usage())
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await refresh($).catch(() => {})

    return result
  })

  // After each main-thread turn, with the figures pushed.
  on('session.measure', async ($, e, next) => {
    await update($, e).catch(() => {})

    return next(e)
  })

  // Mid-turn: a tool call follows a response, so read again as it starts and
  // as it ends, without holding the call up.
  on('tool.call', async ($, e, next) => {
    refresh($).catch(() => {})
    const result = await next(e)
    refresh($).catch(() => {})

    return result
  })
}
