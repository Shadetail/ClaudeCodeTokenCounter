import { expect, test } from 'claude-code/testing'

const measurement = (
  tokens: number | undefined,
  cost?: { usd: number; hasUnknownPrice?: true },
) => ({
  context: { ...(tokens !== undefined && { tokens }), window: 1_000_000 },
  rateLimits: [],
  ...(cost && { cost }),
  changed: ['context' as const],
})

const assistant = (id: string, extra: object = {}) =>
  JSON.stringify({
    type: 'assistant',
    isSidechain: false,
    message: { id, model: 'claude-fable-5-2' },
    ...extra,
  })

const user = JSON.stringify({
  type: 'user',
  message: { content: 'a line that says "type":"assistant" in passing' },
})

// A response of two blocks, a second response, and three lines that are no
// request of the main conversation's.
const TRANSCRIPT = [
  user,
  assistant('msg_1'),
  assistant('msg_1'),
  assistant('msg_2'),
  assistant('msg_side', { isSidechain: true }),
  assistant('msg_error', { isApiErrorMessage: true }),
  JSON.stringify({ type: 'assistant', message: { id: 'x', model: '<synthetic>' } }),
  '',
].join('\n')

type Body = Extract<Parameters<typeof test>[1], (...args: never[]) => unknown>
type On = Parameters<Body>[1]

/**
 * Stands for the engine: a transcript file, the status lines drawn, and
 * where each read of the file started.
 */
const engine = (on: On, file: { text: string; path?: string; beforeRead?: () => void }) => {
  const lines: (string | undefined)[] = []
  const reads: number[] = []
  const bytes = () => new TextEncoder().encode(file.text)
  on('ui.status', (_, e) => {
    lines.push(e.text)

    return { value: undefined }
  })
  on('session.measure', (_, e) => ({ changed: e.changed }))
  on('session.info', () => ({
    value: { transcriptPath: file.path ?? '/t.jsonl' },
  }))
  on('fs.stat', () => ({
    value: { kind: 'file', size: bytes().length, mtimeMs: 0, isLink: false },
  }))
  on('fs.read', (_, e) => {
    const from = e.offset ?? 0
    reads.push(from)

    file.beforeRead?.()
    const range = bytes().subarray(from, from + (e.length ?? Infinity))
    return { value: new TextDecoder().decode(range) }
  })

  return { lines, reads }
}

test('tokens and requests show as two bare figures', async ($, on) => {
  const file = { text: TRANSCRIPT }
  const { lines } = engine(on, file)

  await $.session.measure(measurement(326_400))
  await $.session.measure(measurement(326_400))

  expect(lines).toEqual(['326k - 2t'])
})

test('the cost follows as dollars and cents, once it comes to a cent', async ($, on) => {
  const { lines } = engine(on, { text: TRANSCRIPT })

  await $.session.measure(measurement(72_000, { usd: 0 }))
  await $.session.measure(measurement(72_000, { usd: 0.004 }))
  await $.session.measure(measurement(72_000, { usd: 3.4249 }))
  await $.session.measure(measurement(72_000, { usd: 12.5, hasUnknownPrice: true }))

  expect(lines).toEqual(['72k - 2t', '72k - 2t - $3.42', '72k - 2t - ~$12.50'])
})

test('a cost-only update works without a transcript and clears when absent', async ($, on) => {
  const { lines, reads } = engine(on, { path: '', text: TRANSCRIPT })

  await $.session.measure({ ...measurement(undefined, { usd: 1 }), changed: ['cost'] })
  await $.session.measure({ ...measurement(undefined), changed: ['cost'] })

  expect(lines).toEqual(['$1.00', undefined])
  expect(reads).toEqual([])
})

test('only what the transcript gained is read, and counted', async ($, on) => {
  const file = { text: TRANSCRIPT }
  const { lines, reads } = engine(on, file)

  await $.session.measure(measurement(210_000))
  const seen = file.text.length
  file.text += `${assistant('msg_3')}\n${assistant('msg_4').slice(0, 20)}`
  await $.session.measure(measurement(212_000))
  file.text += `${assistant('msg_4').slice(20)}\n`
  await $.session.measure(measurement(1_234_000))

  expect(lines).toEqual(['210k - 2t', '212k - 3t', '1.2M - 4t'])
  expect(reads.slice(0, 2)).toEqual([0, seen])
})

test('another transcript, or a shorter one, is counted from its start', async ($, on) => {
  const file: { text: string; path?: string } = { text: TRANSCRIPT }
  const { lines } = engine(on, file)

  await $.session.measure(measurement(842))
  file.text = `${assistant('msg_9')}\n`
  await $.session.measure(measurement(842))
  file.path = '/other.jsonl'
  file.text = TRANSCRIPT
  await $.session.measure(measurement(undefined))

  expect(lines).toEqual(['842 - 2t', '842 - 1t', '2t'])
})

test('a tool call refreshes usage and a failed read does not drop the queued refresh', async ($, on) => {
  let attempts = 0
  const { lines } = engine(on, {
    text: TRANSCRIPT,
    beforeRead() {
      if (++attempts === 1) throw new Error('transcript temporarily unavailable')
    },
  })
  on('tool.call', () => ({ result: {} }))
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { tokens: 51_600, window: 1_000_000, percent: 5 },
      rateLimits: [],
      cost: { usd: 0.284 },
    },
  }))

  await $.tool.call({ tool: 'Bash', command: 'ls' })

  for (let i = 0; i < 500 && lines.length === 0; i++) {
    await Promise.resolve()
  }

  expect(lines).toEqual(['52k - 2t - $0.28'])
  expect(attempts).toEqual(2)
})
