const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

const backendRoot = path.resolve(__dirname, '../../..')

function loadRepository({ data = { evaluations: [], states: {} }, error = null, status } = {}) {
  const calls = []
  const query = {
    abortSignal(signal) {
      calls.push({ signal })
      return this
    },
    async single() {
      return { data, error, status }
    },
  }
  const clientPath = path.join(backendRoot, 'src', 'database', 'client.js')
  const repositoryPath = path.join(backendRoot, 'src', 'modules', 'watchdog', 'watchdog.repository.js')
  delete require.cache[require.resolve(repositoryPath)]
  require.cache[require.resolve(clientPath)] = {
    id: clientPath,
    filename: clientPath,
    loaded: true,
    exports: {
      getSupabaseClient: () => ({
        rpc(functionName, args) {
          calls.push({ functionName, args })
          return query
        },
      }),
    },
  }
  return { calls, repository: require(repositoryPath) }
}

test('watchdog repository performs exactly one abortable batch RPC per cycle', async () => {
  const data = { evaluations: [], states: {} }
  const { calls, repository } = loadRepository({ data })
  const signal = new AbortController().signal
  const result = await repository.evaluateCycle({
    evaluatedAt: '2026-08-22T04:00:00.000Z', mode: 'observe', staleAfterSeconds: 30, signal,
  })

  assert.equal(result, data)
  assert.deepEqual(calls[0], {
    functionName: 'evaluate_watchdog_cycle',
    args: {
      p_evaluated_at: '2026-08-22T04:00:00.000Z',
      p_mode: 'observe',
      p_stale_after_seconds: 30,
    },
  })
  assert.equal(calls[1].signal, signal)
  assert.equal(calls.filter((call) => call.functionName).length, 1)
})

test('watchdog repository masks batch RPC failures while preserving safe upstream codes', async () => {
  const { repository } = loadRepository({
    status: 503,
    error: { code: '57014', message: 'private database failure', details: 'Key (SECRET_COL)=(val)' },
  })
  await assert.rejects(
    repository.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.message === 'Unable to evaluate the sensor watchdog cycle.'
      && !error.message.includes('private')
      && error.upstreamStatus === 503
      && error.upstreamCode === '57014',
  )
})

test('watchdog repository extracts transport cause code when postgrest fetch fails', async () => {
  const { repository } = loadRepository({
    status: 0,
    error: {
      code: '',
      message: 'TypeError: fetch failed',
      details: 'TypeError: fetch failed\n\nCaused by: Error: read ECONNRESET (ECONNRESET)\n    at TLSWrap.onStreamRead',
      hint: '',
    },
  })
  await assert.rejects(
    repository.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.upstreamStatus === 0
      && error.upstreamCode === 'ECONNRESET',
  )
})

test('watchdog repository falls back to FETCH_FAILED on status 0 without cause code and drops unsafe error codes', async () => {
  const { repository: fetchFailRepo } = loadRepository({
    status: 0,
    error: { code: '', message: 'TypeError: fetch failed', details: '' },
  })
  await assert.rejects(
    fetchFailRepo.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.upstreamStatus === 0
      && error.upstreamCode === 'FETCH_FAILED',
  )

  const { repository: longCodeRepo } = loadRepository({
    status: 0,
    error: {
      code: '',
      message: 'TypeError: fetch failed',
      details: 'TypeError: fetch failed\n\nCaused by: Error: alert internal error (ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR)\n    at TLSSocket',
    },
  })
  await assert.rejects(
    longCodeRepo.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.upstreamStatus === 0
      && error.upstreamCode === 'ERR_SSL_TLSV1_ALERT_INTERNAL_ERROR',
  )

  const { repository: midLineParenRepo } = loadRepository({
    status: 0,
    error: {
      code: '',
      message: 'TypeError: fetch failed',
      details: 'TypeError: fetch failed\n\nCaused by: Error: bad token (SENSITIVE_HINT) rejected\n    at fetch',
    },
  })
  await assert.rejects(
    midLineParenRepo.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.upstreamStatus === 0
      && error.upstreamCode === 'FETCH_FAILED',
  )

  const { repository: unsafeCodeRepo } = loadRepository({
    status: 400,
    error: { code: 'private raw message', message: 'private detail', details: 'Caused by: leak (SECRET_TOKEN)' },
  })
  await assert.rejects(
    unsafeCodeRepo.evaluateCycle({
      evaluatedAt: '2026-08-22T04:00:00.000Z',
      mode: 'observe',
      staleAfterSeconds: 30,
      signal: new AbortController().signal,
    }),
    (error) => error.code === 'WATCHDOG_CYCLE_QUERY_FAILED'
      && error.upstreamStatus === 400
      && error.upstreamCode === undefined,
  )
})
