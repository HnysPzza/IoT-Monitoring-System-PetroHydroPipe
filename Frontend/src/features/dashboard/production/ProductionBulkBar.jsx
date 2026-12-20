import { useEffect, useRef } from 'react'
import { Check, Copy, X } from 'lucide-react'
import { sanitizePastedNumericText } from './productionUtils.js'

export default function ProductionBulkBar({
  selectedCount,
  bulkForm,
  displayedTonnage,
  tonnageVaries,
  autoTonnageHint,
  isConfirmingBulk,
  isApplyingBulk,
  onDeselectAll,
  onCustomerChange,
  onDimensionChange,
  onTonnageChange,
  onKeyDown,
  onRepeatLastSpec,
  onApplyClick,
  onConfirmApply,
  onCancelConfirm,
}) {
  const bulkConfirmRef = useRef(null)

  const handleBulkNumericPaste = (e, onValueChange) => {
    const cleaned = sanitizePastedNumericText(e.clipboardData?.getData('text') || '')
    if (cleaned === null) return
    e.preventDefault()
    onValueChange(cleaned)
  }

  useEffect(() => {
    if (isConfirmingBulk && bulkConfirmRef.current) {
      bulkConfirmRef.current.focus()
    }
  }, [isConfirmingBulk])

  return (
    <section
      className="production-bulk-strip"
      role="region"
      aria-label="Bulk specification editor"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && isConfirmingBulk) {
          e.preventDefault()
          onCancelConfirm()
        }
      }}
    >
      <div className="production-bulk-header">
        <div className="production-bulk-indicator">
          <span className="production-bulk-count tabular-data">
            {selectedCount} {selectedCount === 1 ? 'cut' : 'cuts'} selected
          </span>
        </div>
        <button
          type="button"
          className="production-deselect-btn"
          onClick={onDeselectAll}
          aria-label="Deselect all cuts"
        >
          <X size={14} strokeWidth={1.75} aria-hidden="true" />
          <span>Deselect all</span>
        </button>
      </div>

      {isConfirmingBulk ? (
        <div ref={bulkConfirmRef} tabIndex={-1} className="production-bulk-confirmation" role="alert">
          <span>
            Apply specifications to {selectedCount} {selectedCount === 1 ? 'cut' : 'cuts'}? Blank fields will keep their current values.
          </span>
          <div className="production-confirm-buttons">
            <button
              type="button"
              className="production-bulk-apply-btn"
              onClick={onConfirmApply}
              disabled={isApplyingBulk}
            >
              {isApplyingBulk ? 'Applying...' : 'Confirm'}
            </button>
            <button
              type="button"
              className="production-tool-btn production-confirm-cancel-btn"
              onClick={onCancelConfirm}
              disabled={isApplyingBulk}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <div className="production-bulk-fields">
          <input
            type="text"
            className="production-bulk-input"
            placeholder="Customer / Client"
            aria-label="Bulk customer"
            value={bulkForm.customer}
            maxLength={100}
            onChange={(e) => onCustomerChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className="dimension-input-wrapper production-dimension-wrapper">
            <input
              type="number"
              inputMode="decimal"
              placeholder="Diameter (OD)"
              aria-label="Bulk diameter"
              step="any"
              min="0"
              value={bulkForm.diameter}
              onChange={(e) => onDimensionChange('diameter', e.target.value, e.target.validity?.badInput)}
              onPaste={(e) => handleBulkNumericPaste(e, (val) => onDimensionChange('diameter', val, false))}
              onKeyDown={onKeyDown}
            />
            <span className="unit-suffix production-unit-badge" aria-hidden="true">mm</span>
          </div>
          <div className="dimension-input-wrapper production-dimension-wrapper">
            <input
              type="number"
              inputMode="decimal"
              placeholder="Thickness"
              aria-label="Bulk thickness"
              step="any"
              min="0"
              value={bulkForm.thickness}
              onChange={(e) => onDimensionChange('thickness', e.target.value, e.target.validity?.badInput)}
              onPaste={(e) => handleBulkNumericPaste(e, (val) => onDimensionChange('thickness', val, false))}
              onKeyDown={onKeyDown}
            />
            <span className="unit-suffix production-unit-badge" aria-hidden="true">mm</span>
          </div>
          <div className="dimension-input-wrapper production-dimension-wrapper">
            <input
              type="number"
              inputMode="decimal"
              placeholder="Length"
              aria-label="Bulk length"
              step="any"
              min="0"
              value={bulkForm.length}
              onChange={(e) => onDimensionChange('length', e.target.value, e.target.validity?.badInput)}
              onPaste={(e) => handleBulkNumericPaste(e, (val) => onDimensionChange('length', val, false))}
              onKeyDown={onKeyDown}
            />
            <span className="unit-suffix production-unit-badge" aria-hidden="true">mm</span>
          </div>
          <div className="dimension-input-wrapper production-dimension-wrapper">
            <input
              type="number"
              inputMode="decimal"
              placeholder={tonnageVaries ? 'Auto (varies)' : 'Tons'}
              aria-label="Bulk tonnage"
              step="0.0001"
              min="0"
              title={
                autoTonnageHint ||
                (tonnageVaries
                  ? 'Tonnage will auto-calculate per selected cut'
                  : bulkForm.tonnageMode === 'manual'
                    ? 'Manual tonnage override (clear to auto-calculate)'
                    : 'Auto-calculated from dimensions')
              }
              value={displayedTonnage}
              onChange={(e) => onTonnageChange(e.target.value, e.target.validity?.badInput)}
              onPaste={(e) => handleBulkNumericPaste(e, (val) => onTonnageChange(val, false))}
              onKeyDown={onKeyDown}
            />
            <span className="unit-suffix production-unit-badge" aria-hidden="true">t</span>
          </div>

          <div className="production-bulk-tools">
            <button
              type="button"
              className="production-tool-btn"
              title="Repeat last saved specification"
              aria-label="Repeat last saved specification"
              onClick={onRepeatLastSpec}
            >
              <Copy size={15} strokeWidth={1.75} aria-hidden="true" />
            </button>

            <button
              type="button"
              className="production-bulk-apply-btn"
              onClick={onApplyClick}
              disabled={isApplyingBulk}
            >
              <Check size={14} strokeWidth={2} aria-hidden="true" />
              <span>Apply to {selectedCount} {selectedCount === 1 ? 'cut' : 'cuts'}</span>
            </button>
          </div>
          {autoTonnageHint ? (
            <p className="production-tonnage-hint production-bulk-tonnage-hint" role="status">
              {autoTonnageHint}
            </p>
          ) : null}
        </div>
      )}
    </section>
  )
}
