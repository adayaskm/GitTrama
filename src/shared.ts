// Funções puras usadas tanto pelo processo principal quanto pela interface.
export function suggestFolder(url: string): string {
  const last = url.trim().replace(/[\\/]+$/, '').split(/[\\/:]/).pop() ?? ''
  return last.replace(/\.git$/i, '') || 'repositorio'
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return '?'
  const first = parts[0][0] ?? ''
  const last = parts.length > 1 ? parts.at(-1)![0] ?? '' : parts[0][1] ?? ''
  return (first + last).toUpperCase()
}

export function hue(value: string): number {
  let hash = 0
  for (let index = 0; index < value.length; index++) hash = (hash * 31 + value.charCodeAt(index)) | 0
  return Math.abs(hash) % 360
}

export function relativeDate(iso: string, now = Date.now()): string {
  const time = Date.parse(iso)
  if (!Number.isFinite(time)) return ''
  const minutes = Math.round((now - time) / 60000)
  if (minutes < 1) return 'agora'
  if (minutes < 60) return 'há ' + minutes + ' min'
  const hours = Math.round(minutes / 60)
  if (hours < 24) return 'há ' + hours + ' h'
  const days = Math.round(hours / 24)
  if (days < 30) return 'há ' + days + (days === 1 ? ' dia' : ' dias')
  return iso.slice(0, 10)
}
