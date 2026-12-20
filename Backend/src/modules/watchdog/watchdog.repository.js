const { getSupabaseClient } = require('../../database/client')

const SAFE_UPSTREAM_CODE = /^[A-Za-z0-9_-]{1,48}$/
const FETCH_CAUSE_CODE = /Caused by:[^\n]*\(([A-Z][A-Z0-9_]{2,47})\)(?:\r?\n|$)/

function extractUpstreamCode(error, status) {
  if (typeof error?.code === 'string' && SAFE_UPSTREAM_CODE.test(error.code)) {
    return error.code
  }
  if (status === 0) {
    const match = typeof error?.details === 'string' ? error.details.match(FETCH_CAUSE_CODE) : null
    return match ? match[1] : 'FETCH_FAILED'
  }
  return undefined
}

function createWatchdogError(code, message, { status, error: upstreamError } = {}) {
  const error = new Error(message)
  error.code = code
  if (Number.isInteger(status) && status >= 0 && status <= 599) {
    error.upstreamStatus = status
  }
  const upstreamCode = extractUpstreamCode(upstreamError, status)
  if (upstreamCode) {
    error.upstreamCode = upstreamCode
  }
  return error
}

function withAbort(query, signal) {
  return signal && typeof query.abortSignal === 'function' ? query.abortSignal(signal) : query
}

async function evaluateCycle({ evaluatedAt, mode, staleAfterSeconds, signal }) {
  let query = getSupabaseClient().rpc('evaluate_watchdog_cycle', {
    p_evaluated_at: evaluatedAt,
    p_mode: mode,
    p_stale_after_seconds: staleAfterSeconds,
  })
  query = withAbort(query, signal)
  const { data, error, status } = await query.single()

  if (error) {
    throw createWatchdogError('WATCHDOG_CYCLE_QUERY_FAILED', 'Unable to evaluate the sensor watchdog cycle.', {
      status,
      error,
    })
  }
  return data
}

module.exports = {
  evaluateCycle,
}
