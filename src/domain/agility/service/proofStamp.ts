/**
 * Texto da faixa carimbada na foto do comprovante (puro, sem Intl: o Hermes do app não o garante).
 */

export interface StampInput {
  capturedAt: Date
  coords: { latitude: number; longitude: number; accuracy?: number } | null
  driverName: string | null
  notasFiscais: Array<string | null | undefined>
}

const MAX_NF_VISIVEIS = 3

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** `dd/MM/yyyy HH:mm:ss (UTC±H[:MM])` no fuso do aparelho. */
export function formatStampTime(d: Date): string {
  // getTimezoneOffset é positivo a oeste de UTC (UTC-3 => 180).
  const offset = -d.getTimezoneOffset()
  const sinal = offset < 0 ? '-' : '+'
  const abs = Math.abs(offset)
  const horas = Math.floor(abs / 60)
  const minutos = abs % 60
  const utc = `UTC${sinal}${horas}${minutos ? `:${pad2(minutos)}` : ''}`
  const data = `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`
  const hora = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
  return `${data} ${hora} (${utc})`
}

function normalizeNf(nf: string | null | undefined): string {
  // "NF", "NF-e", "NFe", "nfe:" — o `e` opcional some junto com o prefixo.
  return (nf ?? '').trim().replace(/^nf(-?e)?[\s.\-º°:]*/i, '').trim()
}

function buildDocLine(notasFiscais: StampInput['notasFiscais']): string | null {
  const vistas: string[] = []
  for (const nf of notasFiscais) {
    const n = normalizeNf(nf)
    if (n && !vistas.includes(n)) vistas.push(n)
  }
  if (vistas.length === 0) return null
  const resto = vistas.length - MAX_NF_VISIVEIS
  const lista = vistas.slice(0, MAX_NF_VISIVEIS).join(', ')
  return `DOC: NF ${lista}${resto > 0 ? ` +${resto}` : ''}`
}

export function buildStampLines(input: StampInput): string[] {
  const { capturedAt, coords, driverName, notasFiscais } = input

  const gps = coords
    ? `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}${
        typeof coords.accuracy === 'number' ? ` (±${Math.round(coords.accuracy)} m)` : ''
      }`
    : 'GPS indisponível'

  const nome = driverName?.trim()
  const linhas = [
    `AGILITY · ${formatStampTime(capturedAt)}`,
    gps,
    `Motorista: ${nome ? nome : 'não identificado'}`,
  ]
  const doc = buildDocLine(notasFiscais)
  if (doc) linhas.push(doc)
  return linhas
}

/** Redimensiona só o lado maior (o outro acompanha a proporção). `null` quando já cabe em `max`. */
export function longSideResize(
  width: number,
  height: number,
  max = 1024
): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= max) return null
  return width >= height ? { width: max } : { height: max }
}
