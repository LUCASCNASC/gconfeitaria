export function normalizeQuantity(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,9})(?:[.,](\d{1,3}))?$/.exec(value.trim())
  if (!match) return null
  const thousandths = BigInt(match[1]) * 1000n + BigInt((match[2] || '').padEnd(3, '0'))
  if (thousandths === 0n) return null
  return `${BigInt(match[1])}.${(match[2] || '').padEnd(3, '0')}`
}

export function ingredientCents(price, quantity, conversionFactor) {
  const normalized = normalizeQuantity(quantity)
  const normalizedFactor = normalizeQuantity(conversionFactor)
  if (!normalized || typeof price !== 'string' || !/^\d{1,8}\.\d{2}$/.test(price) ||
      !normalizedFactor) return null
  // Integer arithmetic rounds each ingredient line to cents without floating-point drift.
  const cents = BigInt(price.replace('.', ''))
  const thousandths = BigInt(normalized.replace('.', ''))
  const denominator = BigInt(normalizedFactor.replace('.', ''))
  return (2n * cents * thousandths + denominator) / (2n * denominator)
}

export function formatCents(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`
}

export function normalizeMarkup(value) {
  if (typeof value !== 'string') return null
  const match = /^(\d{1,10000})(?:[.,](\d{1,2}))?$/.exec(value.trim())
  if (!match) return null
  return `${match[1].replace(/^0+(?=\d)/, '')}.${(match[2] || '').padEnd(2, '0')}`
}

export function saleCents(costCents, markup) {
  const normalized = normalizeMarkup(markup)
  if (costCents === null || !normalized) return null
  // Markup is stored as hundredths of a percent, so 10000 represents 100%.
  const basisPoints = BigInt(normalized.replace('.', ''))
  return (costCents * (10000n + basisPoints) * 2n + 10000n) / 20000n
}
