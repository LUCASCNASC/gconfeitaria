// Use the business timezone so the current calendar date does not depend on the server's UTC day.
const formatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
})

export function birthDateError(value, now = new Date()) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : new Date(NaN)
  if (value.startsWith('0000-') || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    return 'Informe uma data de nascimento válida.'
  }
  const parts = Object.fromEntries(formatter.formatToParts(now).map(({ type, value: part }) => [type, part]))
  if (value > `${parts.year}-${parts.month}-${parts.day}`) return 'A data de nascimento não pode estar no futuro. Corrija a data informada.'
  return ''
}
