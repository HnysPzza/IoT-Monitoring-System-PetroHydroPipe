import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { queryKeys } from '../../../shared/services/queryClient.js'
import { getSessionGeneration } from '../../../shared/services/sessionRefresh.js'
import {
  calculatePipeTonnage,
  getAutoTonnageStatus,
  getBulkAutoTonnageStatus,
  isRecordManualTonnage,
  parsePositiveDimension,
  parsePositivePipeNumber,
  parsePositiveTonnage,
} from './productionUtils.js'

const EMPTY_EDIT_FORM = {
  customer: '',
  diameter: '',
  thickness: '',
  length: '',
  pipeNumber: '',
  tonnage: '',
  tonnageMode: 'auto',
  invalidFields: {},
}

const EMPTY_BULK_FORM = {
  customer: '',
  diameter: '',
  thickness: '',
  length: '',
  tonnage: '',
  tonnageMode: 'auto',
  invalidFields: {},
}

function updateInvalidFields(prevMap, field, isInvalid) {
  const hasField = Boolean(prevMap?.[field])
  if (isInvalid === hasField) return prevMap || {}
  const next = { ...(prevMap || {}) }
  if (isInvalid) {
    next[field] = true
  } else {
    delete next[field]
  }
  return next
}

function hasInvalidFields(invalidFields, fields) {
  if (!invalidFields) return false
  return fields ? fields.some((field) => Boolean(invalidFields[field])) : Object.keys(invalidFields).length > 0
}

function parseFiniteOrFallback(raw, fallback) {
  if (raw === undefined) return fallback
  if (raw === null || raw === '') return null
  const num = Number(raw)
  return Number.isFinite(num) ? num : fallback
}

function invalidateProductionDependents(queryClient) {
  void queryClient.invalidateQueries({ queryKey: queryKeys.production.all })
  void queryClient.invalidateQueries({ queryKey: queryKeys.analytics.all })
  void queryClient.invalidateQueries({ queryKey: queryKeys.reports.all })
  void queryClient.invalidateQueries({ queryKey: queryKeys.audit.all })
  void queryClient.invalidateQueries({ queryKey: queryKeys.overview.all })
}

function applySummaryDelta(setSummary, specifiedDelta, tonnageDelta) {
  if (specifiedDelta === 0 && tonnageDelta === 0) return
  setSummary((prev) => ({
    ...prev,
    specifiedCount: Math.max(0, (prev.specifiedCount ?? 0) + specifiedDelta),
    unspecifiedCount: Math.max(0, (prev.unspecifiedCount ?? 0) - specifiedDelta),
    totalTonnage: Math.max(0, Math.round(((prev.totalTonnage ?? 0) + tonnageDelta) * 10000) / 10000),
  }))
}

function validateBulkForm(bulkForm) {
  if (hasInvalidFields(bulkForm.invalidFields)) {
    return { error: 'Enter valid positive numbers before applying.', spec: null }
  }
  const customer = bulkForm.customer.trim() || undefined
  const parsedD = parsePositiveDimension(bulkForm.diameter, 'Diameter')
  const parsedT = parsePositiveDimension(bulkForm.thickness, 'Thickness')
  const parsedL = parsePositiveDimension(bulkForm.length, 'Length')
  const isManual = bulkForm.tonnageMode === 'manual'
  const parsedTons = isManual ? parsePositiveTonnage(bulkForm.tonnage) : { value: null, error: null }
  const firstError = parsedD.error || parsedT.error || parsedL.error || parsedTons.error
  if (firstError) return { error: firstError, spec: null }

  const spec = {}
  if (customer !== undefined) spec.customer = customer
  if (parsedD.value !== null) spec.diameter = parsedD.value
  if (parsedT.value !== null) spec.thickness = parsedT.value
  if (parsedL.value !== null) spec.length = parsedL.value
  if (isManual && parsedTons.value !== null) spec.tonnage = parsedTons.value

  if (Object.keys(spec).length === 0) {
    return { error: 'Provide at least one specification field to update.', spec: null }
  }
  return { error: null, spec }
}

function validateEditForm(editForm) {
  if (hasInvalidFields(editForm.invalidFields)) {
    return { error: 'Enter valid positive numbers before saving.', values: null }
  }
  const customer = editForm.customer?.trim() || null
  const parsedD = parsePositiveDimension(editForm.diameter, 'Diameter')
  const parsedT = parsePositiveDimension(editForm.thickness, 'Thickness')
  const parsedL = parsePositiveDimension(editForm.length, 'Length')
  const parsedPipe = parsePositivePipeNumber(editForm.pipeNumber)
  const isManual = editForm.tonnageMode === 'manual'
  const parsedTons = isManual ? parsePositiveTonnage(editForm.tonnage) : { value: null, error: null }
  const firstError = parsedD.error || parsedT.error || parsedL.error || parsedPipe.error || parsedTons.error
  if (firstError) return { error: firstError, values: null }

  const explicitTonnage = isManual ? parsedTons.value : null
  const displayTonnage = explicitTonnage ?? calculatePipeTonnage(parsedD.value, parsedT.value, parsedL.value)
  return {
    error: null,
    values: {
      customer,
      diameter: parsedD.value,
      thickness: parsedT.value,
      length: parsedL.value,
      pipeNumber: parsedPipe.value,
      explicitTonnage,
      displayTonnage,
      isManualTonnage: explicitTonnage !== null,
    },
  }
}

export function useProductionMutations({
  token,
  user,
  queryClient,
  queryKey,
  records,
  updateFn,
  batchUpdateFn,
  selectedIds,
  onClearSelection,
  onRefetch,
  setError,
  setConflictNotice,
  setAnnouncement,
}) {
  const identityRef = useRef(`${user?.id || ''}:${user?.role || ''}`)
  useLayoutEffect(() => {
    identityRef.current = `${user?.id || ''}:${user?.role || ''}`
  }, [user?.id, user?.role])

  const mountedRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  const [editingRecordId, setEditingRecordId] = useState(null)
  const [editForm, setEditForm] = useState(EMPTY_EDIT_FORM)
  const [flashingRecordId, setFlashingRecordId] = useState(null)
  const [bulkForm, setBulkForm] = useState(EMPTY_BULK_FORM)
  const [isConfirmingBulk, setIsConfirmingBulk] = useState(false)
  const [isApplyingBulk, setIsApplyingBulk] = useState(false)
  const [savingRecordIds, setSavingRecordIds] = useState(() => new Set())
  const [flashingRecordIds, setFlashingRecordIds] = useState(() => new Set())

  const flashTimeoutRef = useRef(null)
  const bulkApplyingRef = useRef(false)
  const savingIdsRef = useRef(new Set())
  const lastSavedSpecRef = useRef(null)

  useEffect(() => () => {
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current)
  }, [])

  const setRecords = (update) => queryClient.setQueryData(
    queryKey,
    (current) => (current
      ? { ...current, records: typeof update === 'function' ? update(current.records || []) : update }
      : current),
    { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
  )

  const setSummary = (update) => queryClient.setQueryData(
    queryKey,
    (current) => (current
      ? { ...current, summary: typeof update === 'function' ? update(current.summary || {}) : update }
      : current),
    { updatedAt: queryClient.getQueryState(queryKey)?.dataUpdatedAt },
  )

  const resetBulkConfirm = useCallback(() => {
    setIsConfirmingBulk(false)
  }, [])

  const resetBulkEditor = useCallback(() => {
    setIsConfirmingBulk(false)
    setBulkForm(EMPTY_BULK_FORM)
  }, [])

  const resetEditorState = useCallback(() => {
    setIsConfirmingBulk(false)
    setBulkForm(EMPTY_BULK_FORM)
    setEditingRecordId(null)
    setEditForm(EMPTY_EDIT_FORM)
  }, [])

  const selectedRecords = selectedIds.size > 0
    ? records.filter((r) => selectedIds.has(r.id || r.sensorEventId))
    : []

  const inlineHasBadDimension = hasInvalidFields(editForm.invalidFields, ['diameter', 'thickness', 'length'])
  const inlineAutoTonnageStatus = inlineHasBadDimension
    ? { tonnage: null, reason: 'Enter a valid positive number.' }
    : getAutoTonnageStatus(editForm.diameter, editForm.thickness, editForm.length)
  const displayedEditTonnage =
    editForm.tonnageMode === 'manual'
      ? editForm.tonnage
      : (inlineAutoTonnageStatus.tonnage !== null ? String(inlineAutoTonnageStatus.tonnage) : '')
  const inlineAutoTonnagePlaceholder =
    editForm.tonnageMode === 'manual' && editForm.tonnage === '' && inlineAutoTonnageStatus.tonnage !== null
      ? String(inlineAutoTonnageStatus.tonnage)
      : ''
  const inlineAutoTonnageHint = editForm.tonnageMode === 'auto' ? inlineAutoTonnageStatus.reason : null

  const bulkHasBadDimension = hasInvalidFields(bulkForm.invalidFields, ['diameter', 'thickness', 'length'])
  const bulkAutoTonnageStatus = bulkHasBadDimension
    ? { tonnage: null, varies: false, reason: 'Enter a valid positive number.' }
    : getBulkAutoTonnageStatus(bulkForm, selectedRecords)
  const displayedBulkTonnage =
    bulkForm.tonnageMode === 'manual'
      ? bulkForm.tonnage
      : (bulkAutoTonnageStatus.tonnage !== null ? String(bulkAutoTonnageStatus.tonnage) : '')
  const bulkAutoTonnageHint = bulkForm.tonnageMode === 'auto' ? bulkAutoTonnageStatus.reason : null
  const bulkTonnageVaries = bulkForm.tonnageMode === 'auto' && bulkAutoTonnageStatus.varies

  const handleBulkCustomerChange = (value) => {
    setBulkForm((prev) => ({ ...prev, customer: value }))
  }

  const handleBulkDimensionChange = (field, value, badInput = false) => {
    setBulkForm((prev) => ({
      ...prev,
      [field]: value,
      tonnage: '',
      tonnageMode: 'auto',
      invalidFields: updateInvalidFields(
        updateInvalidFields(prev.invalidFields, 'tonnage', false),
        field,
        Boolean(badInput),
      ),
    }))
  }

  const handleBulkTonnageChange = (value, badInput = false) => {
    setBulkForm((prev) => ({
      ...prev,
      tonnage: value,
      tonnageMode: 'manual',
      invalidFields: updateInvalidFields(prev.invalidFields, 'tonnage', Boolean(badInput)),
    }))
  }

  const handleRepeatLastSpec = () => {
    const lastSpec =
      lastSavedSpecRef.current ||
      records.find(
        (r) =>
          r.isSpecified ||
          Boolean(
            (r.customer && String(r.customer).trim()) ||
            r.diameter != null ||
            r.thickness != null ||
            r.length != null ||
            r.tonnage != null,
          ),
      )
    if (!lastSpec) return
    const isManual = isRecordManualTonnage(lastSpec)
    setBulkForm({
      customer: lastSpec.customer || '',
      diameter: lastSpec.diameter !== null && lastSpec.diameter !== undefined ? String(lastSpec.diameter) : '',
      thickness: lastSpec.thickness !== null && lastSpec.thickness !== undefined ? String(lastSpec.thickness) : '',
      length: lastSpec.length !== null && lastSpec.length !== undefined ? String(lastSpec.length) : '',
      tonnage: isManual && lastSpec.tonnage != null ? String(lastSpec.tonnage) : '',
      tonnageMode: isManual ? 'manual' : 'auto',
      invalidFields: {},
    })
  }

  const handleBulkApplyClick = () => {
    const { error: validationError } = validateBulkForm(bulkForm)
    if (validationError) {
      setError(validationError)
      return
    }
    setError(null)
    setIsConfirmingBulk(true)
  }

  const handleBulkKeyDown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleBulkApplyClick()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (isConfirmingBulk) {
        setIsConfirmingBulk(false)
      } else {
        resetBulkEditor()
        onClearSelection()
      }
    }
  }

  const handleConfirmBulkApply = async () => {
    if (bulkApplyingRef.current) return
    const { error: validationError, spec: appliedSpec } = validateBulkForm(bulkForm)
    if (validationError) {
      setIsConfirmingBulk(false)
      setError(validationError)
      return
    }

    bulkApplyingRef.current = true
    const sessionGeneration = getSessionGeneration()
    const identity = identityRef.current
    const isCurrentSession = () => mountedRef.current && identityRef.current === identity && sessionGeneration === getSessionGeneration()
    setIsConfirmingBulk(false)
    setIsApplyingBulk(true)
    setError(null)

    const targetIds = Array.from(selectedIds)
    const targetSet = new Set(targetIds)
    const prevById = new Map(
      records
        .filter((r) => targetSet.has(r.id || r.sensorEventId))
        .map((r) => [r.id || r.sensorEventId, r]),
    )

    const newCustomer = appliedSpec.customer
    const newDiameter = appliedSpec.diameter
    const newThickness = appliedSpec.thickness
    const newLength = appliedSpec.length
    const explicitBulkTonnage = appliedSpec.tonnage

    void queryClient.cancelQueries({ queryKey, exact: true })
    let newlySpecifiedCount = 0
    let tonnageDelta = 0
    setRecords((prev) =>
      prev.map((r) => {
        const id = r.id || r.sensorEventId
        if (!targetSet.has(id)) return r
        const effCustomer = newCustomer !== undefined ? newCustomer : r.customer
        const effDiameter = newDiameter !== undefined ? newDiameter : r.diameter
        const effThickness = newThickness !== undefined ? newThickness : r.thickness
        const effLength = newLength !== undefined ? newLength : r.length
        const effTonnage =
          explicitBulkTonnage !== undefined
            ? explicitBulkTonnage
            : newDiameter !== undefined || newThickness !== undefined || newLength !== undefined
              ? calculatePipeTonnage(effDiameter, effThickness, effLength)
              : (r.tonnage ?? calculatePipeTonnage(effDiameter, effThickness, effLength))
        const effIsManualTonnage =
          explicitBulkTonnage !== undefined
            ? true
            : newDiameter !== undefined || newThickness !== undefined || newLength !== undefined
              ? false
              : isRecordManualTonnage(r)
        const prevRowTonnage = r.tonnage != null && Number.isFinite(Number(r.tonnage)) ? Number(r.tonnage) : 0
        tonnageDelta += (effTonnage ?? 0) - prevRowTonnage
        const isNowSpecified = Boolean(
          (effCustomer && effCustomer.trim() !== '') ||
          effDiameter != null ||
          effThickness != null ||
          effLength != null ||
          effTonnage != null ||
          r.pipeNumber != null,
        )
        if (!r.isSpecified && isNowSpecified) {
          newlySpecifiedCount++
        }
        return {
          ...r,
          customer: effCustomer,
          diameter: effDiameter,
          thickness: effThickness,
          length: effLength,
          tonnage: effTonnage,
          isManualTonnage: effIsManualTonnage,
          isSpecified: isNowSpecified,
          specStatus: isNowSpecified ? 'specified' : 'unspecified',
        }
      }),
    )

    applySummaryDelta(setSummary, newlySpecifiedCount, tonnageDelta)

    setFlashingRecordIds(new Set(targetIds))
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current)
    flashTimeoutRef.current = setTimeout(() => {
      setFlashingRecordIds(new Set())
    }, 500)

    try {
      await batchUpdateFn(token, {
        sensorEventIds: targetIds,
        appliedSpec,
      })
      if (sessionGeneration === getSessionGeneration()) {
        invalidateProductionDependents(queryClient)
      }
      if (!isCurrentSession()) return

      lastSavedSpecRef.current = {
        customer: newCustomer || '',
        diameter: newDiameter ?? null,
        thickness: newThickness ?? null,
        length: newLength ?? null,
        tonnage: explicitBulkTonnage ?? calculatePipeTonnage(newDiameter, newThickness, newLength),
        isManualTonnage: explicitBulkTonnage !== undefined,
      }
      onClearSelection()
      setBulkForm(EMPTY_BULK_FORM)
      setAnnouncement(`Applied specifications to ${targetIds.length} cuts.`)
    } catch (err) {
      if (!isCurrentSession()) {
        if (sessionGeneration === getSessionGeneration()) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.production.all })
        }
        return
      }
      setRecords((prev) => prev.map((r) => prevById.get(r.id || r.sensorEventId) || r))
      applySummaryDelta(setSummary, -newlySpecifiedCount, -tonnageDelta)
      setError(err.message || 'Unable to update production specifications.')
    } finally {
      bulkApplyingRef.current = false
      if (mountedRef.current) setIsApplyingBulk(false)
    }
  }

  const handleStartEdit = (record) => {
    const rowId = record.id || record.sensorEventId
    setEditingRecordId(rowId)
    setConflictNotice(null)
    setError(null)
    const isManual = isRecordManualTonnage(record)
    setEditForm({
      customer: record.customer ?? '',
      diameter: record.diameter !== null && record.diameter !== undefined ? String(record.diameter) : '',
      thickness: record.thickness !== null && record.thickness !== undefined ? String(record.thickness) : '',
      length: record.length !== null && record.length !== undefined ? String(record.length) : '',
      pipeNumber: record.pipeNumber !== null && record.pipeNumber !== undefined ? String(record.pipeNumber) : '',
      tonnage: isManual && record.tonnage != null ? String(record.tonnage) : '',
      tonnageMode: isManual ? 'manual' : 'auto',
      invalidFields: {},
    })
  }

  const handleCancel = () => {
    setEditingRecordId(null)
    setError(null)
    setEditForm(EMPTY_EDIT_FORM)
  }

  const handleInputChange = (e) => {
    const { name, value, validity } = e.target
    const badInput = Boolean(validity?.badInput)
    setEditForm((prev) => {
      const nextInvalid = updateInvalidFields(prev.invalidFields, name, badInput)
      if (name === 'tonnage') {
        return { ...prev, tonnage: value, tonnageMode: 'manual', invalidFields: nextInvalid }
      }
      if (name === 'diameter' || name === 'thickness' || name === 'length') {
        return {
          ...prev,
          [name]: value,
          tonnage: '',
          tonnageMode: 'auto',
          invalidFields: updateInvalidFields(nextInvalid, 'tonnage', false),
        }
      }
      return { ...prev, [name]: value, invalidFields: nextInvalid }
    })
  }

  const handleSave = async (record) => {
    const rowId = record.id || record.sensorEventId
    if (savingIdsRef.current.has(rowId)) return
    const { error: validationError, values } = validateEditForm(editForm)
    if (validationError) {
      setError(validationError)
      return
    }

    savingIdsRef.current.add(rowId)
    setSavingRecordIds((prev) => new Set(prev).add(rowId))
    const sessionGeneration = getSessionGeneration()
    const identity = identityRef.current
    const isCurrentSession = () => mountedRef.current && identityRef.current === identity && sessionGeneration === getSessionGeneration()
    const savedEditForm = { ...editForm }
    setEditingRecordId(null)
    setError(null)

    const {
      customer: newCustomer,
      diameter: newDiameter,
      thickness: newThickness,
      length: newLength,
      pipeNumber: newPipeNumber,
      explicitTonnage,
      displayTonnage,
      isManualTonnage: optimisticManualTonnage,
    } = values

    const isNowSpecified = Boolean(
      newCustomer ||
        newDiameter != null ||
        newThickness != null ||
        newLength != null ||
        newPipeNumber != null ||
        displayTonnage != null,
    )
    const wasSpecified = Boolean(record.isSpecified)
    const specifiedDelta = !wasSpecified && isNowSpecified ? 1 : wasSpecified && !isNowSpecified ? -1 : 0

    void queryClient.cancelQueries({ queryKey, exact: true })
    setRecords((prev) =>
      prev.map((r) => {
        if ((r.id || r.sensorEventId) === rowId) {
          return {
            ...r,
            customer: newCustomer,
            diameter: newDiameter,
            thickness: newThickness,
            length: newLength,
            pipeNumber: newPipeNumber,
            tonnage: displayTonnage,
            isManualTonnage: optimisticManualTonnage,
            isSpecified: isNowSpecified,
            specStatus: isNowSpecified ? 'specified' : 'unspecified',
          }
        }
        return r
      }),
    )

    const prevRecordTonnage = record.tonnage != null && Number.isFinite(Number(record.tonnage)) ? Number(record.tonnage) : 0
    const tonnageDelta = (displayTonnage ?? 0) - prevRecordTonnage
    applySummaryDelta(setSummary, specifiedDelta, tonnageDelta)

    setFlashingRecordId(rowId)
    if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current)
    flashTimeoutRef.current = setTimeout(() => {
      setFlashingRecordId(null)
    }, 500)

    const payload = {
      customer: newCustomer,
      diameter: newDiameter,
      thickness: newThickness,
      length: newLength,
      pipeNumber: newPipeNumber,
      tonnage: explicitTonnage,
    }

    const rollbackRow = () => {
      setRecords((prev) => prev.map((r) => ((r.id || r.sensorEventId) === rowId ? record : r)))
      applySummaryDelta(setSummary, -specifiedDelta, -tonnageDelta)
    }

    try {
      const response = await updateFn(
        token,
        rowId,
        payload,
        record.updatedAt,
      )
      let resolvedSpec = null
      if (isCurrentSession() && response?.spec) {
        const updatedDiameter = parseFiniteOrFallback(response.spec.diameter, newDiameter)
        const updatedThickness = parseFiniteOrFallback(response.spec.thickness, newThickness)
        const updatedLength = parseFiniteOrFallback(response.spec.length, newLength)
        const rawResponsePipe = response.spec.pipe_number !== undefined
          ? response.spec.pipe_number
          : response.spec.pipeNumber
        const updatedPipeNumber = parseFiniteOrFallback(rawResponsePipe, newPipeNumber)
        const updatedTonnage = response.spec.tonnage !== undefined
          ? parseFiniteOrFallback(response.spec.tonnage, displayTonnage)
          : calculatePipeTonnage(updatedDiameter, updatedThickness, updatedLength)
        const updatedIsManualTonnage =
          typeof response.spec.isManualTonnage === 'boolean'
            ? response.spec.isManualTonnage
            : optimisticManualTonnage

        resolvedSpec = {
          customer: response.spec.customer !== undefined ? response.spec.customer : newCustomer,
          diameter: updatedDiameter,
          thickness: updatedThickness,
          length: updatedLength,
          pipeNumber: updatedPipeNumber,
          tonnage: updatedTonnage,
          isManualTonnage: updatedIsManualTonnage,
          updatedAt: response.spec.updatedAt || response.spec.updated_at || record.updatedAt,
        }

        setRecords((prev) =>
          prev.map((r) => ((r.id || r.sensorEventId) === rowId ? { ...r, ...resolvedSpec } : r)),
        )

        const reconciliationDelta = (updatedTonnage ?? 0) - (displayTonnage ?? 0)
        if (reconciliationDelta !== 0) {
          applySummaryDelta(setSummary, 0, reconciliationDelta)
        }
      }
      if (sessionGeneration === getSessionGeneration()) {
        invalidateProductionDependents(queryClient)
      }
      if (!isCurrentSession()) return
      if (isNowSpecified) {
        lastSavedSpecRef.current = {
          customer: (resolvedSpec ? resolvedSpec.customer : newCustomer) ?? '',
          diameter: resolvedSpec ? resolvedSpec.diameter : newDiameter,
          thickness: resolvedSpec ? resolvedSpec.thickness : newThickness,
          length: resolvedSpec ? resolvedSpec.length : newLength,
          tonnage: resolvedSpec ? resolvedSpec.tonnage : displayTonnage,
          isManualTonnage: resolvedSpec ? resolvedSpec.isManualTonnage : optimisticManualTonnage,
        }
      }
      setAnnouncement(`Specification updated for cut at ${record.recordedAt || record.timestamp}.`)
    } catch (err) {
      if (!isCurrentSession()) {
        if (sessionGeneration === getSessionGeneration()) {
          void queryClient.invalidateQueries({ queryKey: queryKeys.production.all })
        }
        return
      }
      const isConflict =
        err?.status === 409 ||
        err?.code === 'PRODUCTION_SPEC_CONFLICT' ||
        (err?.message && /modified by another user/i.test(err.message))

      if (isConflict) {
        rollbackRow()
        setConflictNotice('Production specification was modified by another user.')
        onRefetch({ silent: true })
      } else {
        rollbackRow()
        setEditingRecordId(rowId)
        setEditForm(savedEditForm)
        setError(err.message || 'Unable to update production specification.')
      }
    } finally {
      savingIdsRef.current.delete(rowId)
      if (mountedRef.current) {
        setSavingRecordIds((prev) => {
          if (!prev.has(rowId)) return prev
          const next = new Set(prev)
          next.delete(rowId)
          return next
        })
      }
    }
  }

  const handleInputKeyDown = (e, record) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      handleSave(record)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      handleCancel()
    }
  }

  return {
    bulkAutoTonnageHint,
    bulkForm,
    bulkTonnageVaries,
    displayedBulkTonnage,
    displayedEditTonnage,
    editForm,
    editingRecordId,
    flashingRecordId,
    flashingRecordIds,
    handleBulkApplyClick,
    handleBulkCustomerChange,
    handleBulkDimensionChange,
    handleBulkKeyDown,
    handleBulkTonnageChange,
    handleCancel,
    handleConfirmBulkApply,
    handleInputChange,
    handleInputKeyDown,
    handleRepeatLastSpec,
    handleSave,
    handleStartEdit,
    inlineAutoTonnageHint,
    inlineAutoTonnagePlaceholder,
    isApplyingBulk,
    isConfirmingBulk,
    resetBulkConfirm,
    resetBulkEditor,
    resetEditorState,
    savingRecordIds,
  }
}
