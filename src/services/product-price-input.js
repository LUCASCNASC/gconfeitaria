export function formatPriceInput(value) {
  // Treat typed digits as cents, then insert the decimal separator for display.
  const digits = value.replace(/\D/g, '').replace(/^0+(?=\d)/, '')
  if (!digits) return ''
  const padded = digits.padStart(3, '0')
  return `${padded.slice(0, -2)},${padded.slice(-2)}`
}

export function updatePrice(form, field, input) {
  // Restore the caret by digit position after the formatted value changes length.
  const digitsAfterCursor = input.value.slice(input.selectionStart).replace(/\D/g, '').length
  const formatted = formatPriceInput(input.value)
  let cursor = formatted.length
  let remaining = digitsAfterCursor
  for (let index = formatted.length - 1; index >= 0 && remaining; index--) {
    if (/\d/.test(formatted[index]) && --remaining === 0) cursor = index
  }
  form[field] = formatted
  input.value = formatted
  input.setSelectionRange(cursor, cursor)
}

export function handlePriceDeletion(event) {
  const input = event.target
  const start = input.selectionStart
  if (start !== input.selectionEnd) return
  if (event.key === 'Backspace' && input.value[start - 1] === ',') input.setSelectionRange(start - 2, start)
  if (event.key === 'Delete' && input.value[start] === ',') input.setSelectionRange(start, start + 2)
}

export function handlePriceBeforeInput(form, field, event) {
  const input = event.target
  const cursor = input.selectionStart
  if (!event.cancelable || cursor !== input.selectionEnd) return
  let start
  let end
  if (event.inputType === 'deleteContentBackward' && input.value[cursor - 1] === ',') {
    start = cursor - 2
    end = cursor
  } else if (event.inputType === 'deleteContentForward' && input.value[cursor] === ',') {
    start = cursor
    end = cursor + 2
  } else return
  event.preventDefault()
  input.value = input.value.slice(0, start) + input.value.slice(end)
  input.setSelectionRange(start, start)
  updatePrice(form, field, input)
}
