import assert from 'node:assert/strict'
import test from 'node:test'
import { formatPriceInput, handlePriceBeforeInput, handlePriceDeletion, updatePrice } from '../src/services/product-price-input.js'
import { normalizePrice } from '../src/services/product-validation.js'

test('formata a digitação em centavos e permite limpar ou colar valores formatados', () => {
  for (const [input, expected] of [['', ''], ['1', '0,01'], ['12', '0,12'], ['1234', '12,34'], ['R$ 1.234,56', '1234,56'], ['000000', '0,00']]) {
    assert.equal(formatPriceInput(input), expected)
  }
})

test('preserva valores acima do limite para a validação rejeitá-los', () => {
  assert.equal(normalizePrice(formatPriceInput('9999999999')), '99999999.99')
  assert.equal(normalizePrice(formatPriceInput('10000000000')), null)
})

test('mantém a edição da máscara e permite apagar dígitos junto à vírgula', () => {
  const form = { cost_price: '' }
  const input = {
    value: '1234', selectionStart: 4, selectionEnd: 4,
    setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end },
  }
  updatePrice(form, 'cost_price', input)
  assert.equal(form.cost_price, '12,34')
  assert.equal(input.selectionStart, 5)
  input.setSelectionRange(3, 3)
  handlePriceDeletion({ target: input, key: 'Backspace' })
  assert.deepEqual([input.selectionStart, input.selectionEnd], [1, 3])
  input.setSelectionRange(3, 3)
  let prevented = false
  handlePriceBeforeInput(form, 'cost_price', {
    target: input, inputType: 'deleteContentBackward', cancelable: true, preventDefault() { prevented = true },
  })
  assert.equal(prevented, true)
  assert.equal(form.cost_price, '1,34')
})
