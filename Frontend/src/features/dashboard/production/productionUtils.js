const MANILA_DATE_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const MANILA_DATETIME_FORMATTER = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
})

const STEEL_DENSITY_KG_PER_M3 = 7850
const MAX_SPEC_NUMERIC = 99999999.99
const MAX_PIPE_NUMBER = 2147483647
const THOUSANDS_NUMBER_PATTERN = /^\d{1,3}(,\d{3})+(\.\d+)?$/

export function roundDimension(value) {
  return Math.round(value * 100) / 100
}

export function roundTonnage(value) {
  return Math.round(value * 10000) / 10000
}

function isBlankValue(value) {
  return value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
}

export function sanitizePastedNumericText(raw) {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!THOUSANDS_NUMBER_PATTERN.test(trimmed)) return null
  return trimmed.replace(/,/g, '')
}

export function parsePositiveDimension(raw, label = 'Dimension') {
  if (isBlankValue(raw)) return { value: null, error: null }
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) {
    return { value: null, error: `${label} must be greater than zero.` }
  }
  const rounded = roundDimension(num)
  if (rounded <= 0) {
    return { value: null, error: `${label} must be at least 0.01.` }
  }
  if (rounded > MAX_SPEC_NUMERIC) {
    return { value: null, error: `${label} cannot exceed ${MAX_SPEC_NUMERIC}.` }
  }
  return { value: rounded, error: null }
}

export function parsePositiveTonnage(raw) {
  if (isBlankValue(raw)) return { value: null, error: null }
  const num = Number(raw)
  if (!Number.isFinite(num) || num <= 0) {
    return { value: null, error: 'Tonnage must be greater than zero.' }
  }
  const rounded = roundTonnage(num)
  if (rounded <= 0) {
    return { value: null, error: 'Tonnage must be at least 0.0001 tons.' }
  }
  if (rounded > MAX_SPEC_NUMERIC) {
    return { value: null, error: `Tonnage cannot exceed ${MAX_SPEC_NUMERIC}.` }
  }
  return { value: rounded, error: null }
}

export function parsePositivePipeNumber(raw) {
  if (isBlankValue(raw)) return { value: null, error: null }
  const num = Number(raw)
  if (!Number.isInteger(num) || num <= 0) {
    return { value: null, error: 'Pipe number must be a positive whole number.' }
  }
  if (num > MAX_PIPE_NUMBER) {
    return { value: null, error: `Pipe number cannot exceed ${MAX_PIPE_NUMBER}.` }
  }
  return { value: num, error: null }
}

export const PRODUCTION_EDIT_ROLES = new Set([
  'Admin',
  'Operation Manager',
  'Production Supervisor',
  'Quality Control',
])

export const SPEC_STATUS_OPTIONS = [
  { value: 'all', label: 'All Specifications' },
  { value: 'specified', label: 'Specified' },
  { value: 'unspecified', label: 'Unspecified' },
]

export function getManilaDateInputValue() {
  return MANILA_DATE_FORMATTER.format(new Date())
}

export function parseProductionDate(value) {
  if (!value) return undefined
  const [year, month, day] = String(value).split('-').map(Number)
  if (!year || !month || !day) return undefined
  return new Date(year, month - 1, day)
}

export function formatManilaDateTime(isoString) {
  if (!isoString) return '—'
  const date = new Date(isoString)
  if (isNaN(date.getTime())) return '—'
  return MANILA_DATETIME_FORMATTER.format(date).replace(', ', ' ')
}

export function formatDimension(value) {
  if (value === null || value === undefined || isNaN(Number(value))) return null
  return Number(value).toFixed(2)
}

export function formatTonnage(value) {
  if (value === null || value === undefined || isNaN(Number(value))) return null
  return Number(value).toFixed(4)
}

export function calculatePipeTonnage(diameter, thickness, length) {
  if (diameter == null || thickness == null || length == null) return null
  if (typeof diameter !== 'number' && typeof diameter !== 'string') return null
  if (typeof thickness !== 'number' && typeof thickness !== 'string') return null
  if (typeof length !== 'number' && typeof length !== 'string') return null
  if (typeof diameter === 'string' && diameter.trim() === '') return null
  if (typeof thickness === 'string' && thickness.trim() === '') return null
  if (typeof length === 'string' && length.trim() === '') return null
  const d = Number(diameter)
  const t = Number(thickness)
  const l = Number(length)
  if (!Number.isFinite(d) || !Number.isFinite(t) || !Number.isFinite(l)) return null
  if (d <= 0 || t <= 0 || l <= 0 || d <= t) return null
  const weightKgPerMeter = Math.PI * (d - t) * t * (STEEL_DENSITY_KG_PER_M3 / 1000000)
  const totalWeightTons = (weightKgPerMeter * l) / 1000000
  const rounded = roundTonnage(totalWeightTons)
  return rounded > 0 ? rounded : null
}

export function isRecordManualTonnage(record) {
  if (typeof record?.isManualTonnage === 'boolean') return record.isManualTonnage
  if (isBlankValue(record?.tonnage)) return false
  const stored = Number(record.tonnage)
  if (!Number.isFinite(stored) || stored <= 0) return false
  const auto = calculatePipeTonnage(record.diameter, record.thickness, record.length)
  return auto === null || Math.abs(stored - auto) > 1e-9
}

export function getAutoTonnageStatus(diameter, thickness, length) {
  if (isBlankValue(diameter) || isBlankValue(thickness) || isBlankValue(length)) {
    return { tonnage: null, reason: null }
  }
  const parsedD = parsePositiveDimension(diameter, 'Diameter')
  const parsedT = parsePositiveDimension(thickness, 'Thickness')
  const parsedL = parsePositiveDimension(length, 'Length')
  if (parsedD.error || parsedT.error || parsedL.error) {
    return { tonnage: null, reason: 'Dimensions must be greater than zero.' }
  }
  if (parsedD.value <= parsedT.value) {
    return { tonnage: null, reason: 'OD must exceed thickness for auto-tonnage.' }
  }
  const tonnage = calculatePipeTonnage(parsedD.value, parsedT.value, parsedL.value)
  if (tonnage === null) {
    return { tonnage: null, reason: 'Calculated tonnage is below 0.0001 t (enter length in mm).' }
  }
  return { tonnage, reason: null }
}

export function getBulkAutoTonnageStatus(bulkForm, selectedRecords = []) {
  const hasD = !isBlankValue(bulkForm?.diameter)
  const hasT = !isBlankValue(bulkForm?.thickness)
  const hasL = !isBlankValue(bulkForm?.length)
  if (!hasD && !hasT && !hasL) {
    return { tonnage: null, varies: false, reason: null }
  }
  if (hasD && hasT && hasL) {
    return { ...getAutoTonnageStatus(bulkForm.diameter, bulkForm.thickness, bulkForm.length), varies: false }
  }
  if (
    (hasD && parsePositiveDimension(bulkForm.diameter, 'Diameter').error) ||
    (hasT && parsePositiveDimension(bulkForm.thickness, 'Thickness').error) ||
    (hasL && parsePositiveDimension(bulkForm.length, 'Length').error)
  ) {
    return { tonnage: null, varies: false, reason: 'Dimensions must be greater than zero.' }
  }
  if (!selectedRecords.length) {
    return { tonnage: null, varies: false, reason: null }
  }

  let matchedTonnage = undefined
  let hasAnyComputed = false
  let varies = false
  let firstReason = null

  for (const record of selectedRecords) {
    const status = getAutoTonnageStatus(
      hasD ? bulkForm.diameter : record.diameter,
      hasT ? bulkForm.thickness : record.thickness,
      hasL ? bulkForm.length : record.length,
    )
    if (status.tonnage !== null) {
      hasAnyComputed = true
    }
    if (!firstReason && status.reason) {
      firstReason = status.reason
    }
    if (matchedTonnage === undefined) {
      matchedTonnage = status.tonnage
    } else if (matchedTonnage !== status.tonnage) {
      varies = true
    }
  }

  if (!varies && hasAnyComputed) {
    return { tonnage: matchedTonnage, varies: false, reason: null }
  }
  if (hasAnyComputed) {
    return { tonnage: null, varies: true, reason: firstReason }
  }
  return { tonnage: null, varies: false, reason: firstReason }
}

export function hasInformation(record) {
  if (!record) return false
  if (record.isSpecified) return true
  if (record.customer && String(record.customer).trim() !== '') return true
  if (record.diameter !== null && record.diameter !== undefined && record.diameter !== '' && !isNaN(Number(record.diameter))) return true
  if (record.thickness !== null && record.thickness !== undefined && record.thickness !== '' && !isNaN(Number(record.thickness))) return true
  if (record.length !== null && record.length !== undefined && record.length !== '' && !isNaN(Number(record.length))) return true
  if (record.tonnage !== null && record.tonnage !== undefined && record.tonnage !== '' && !isNaN(Number(record.tonnage))) return true
  if (record.label && String(record.label).trim() !== '') return true
  if (record.size && String(record.size).trim() !== '') return true
  if (record.radius !== null && record.radius !== undefined && record.radius !== '' && !isNaN(Number(record.radius))) return true
  if (record.circumference !== null && record.circumference !== undefined && record.circumference !== '' && !isNaN(Number(record.circumference))) return true
  return false
}
