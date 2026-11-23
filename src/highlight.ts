// Realce de sintaxe leve, por linha, sem dependências. Cobre as linguagens mais comuns.
export type Token = { text: string; kind: 'plain' | 'keyword' | 'string' | 'comment' | 'number' | 'tag' | 'attr' }

type Language = { keywords: Set<string>; line: string[]; block?: [string, string]; strings: string[]; markup?: boolean }

const words = (value: string) => new Set(value.split(' '))
const cLike = 'if else for while do switch case default break continue return goto sizeof struct union enum typedef static const volatile extern void int char short long float double unsigned signed bool true false null nullptr'
const languages: Record<string, Language> = {
  js: { keywords: words('const let var function return if else for while do switch case default break continue new delete typeof instanceof in of class extends super this import export from as async await yield try catch finally throw true false null undefined void type interface enum implements private public protected readonly static declare namespace keyof'), line: ['//'], block: ['/*', '*/'], strings: ['"', "'", '`'] },
  py: { keywords: words('def class return if elif else for while in not and or is import from as with try except finally raise pass break continue lambda yield global nonlocal True False None async await assert del self'), line: ['#'], strings: ['"', "'"] },
  c: { keywords: words(cLike + ' include define ifdef ifndef endif pragma class public private protected virtual override template typename namespace using new this throw try catch final auto'), line: ['//'], block: ['/*', '*/'], strings: ['"', "'"] },
  cs: { keywords: words(cLike + ' class public private protected internal virtual override abstract sealed namespace using new this base throw try catch finally var string object async await get set readonly in out ref is as foreach'), line: ['//'], block: ['/*', '*/'], strings: ['"', "'"] },
  java: { keywords: words(cLike + ' class public private protected abstract final interface extends implements package import new this super throw throws try catch finally var instanceof'), line: ['//'], block: ['/*', '*/'], strings: ['"', "'"] },
  go: { keywords: words('func package import return if else for range switch case default break continue go defer chan map struct interface type var const select fallthrough true false nil'), line: ['//'], block: ['/*', '*/'], strings: ['"', '`', "'"] },
  rs: { keywords: words('fn let mut pub use mod struct enum impl trait for in while loop if else match return break continue as ref self Self crate super where async await move unsafe const static true false dyn'), line: ['//'], block: ['/*', '*/'], strings: ['"'] },
  sh: { keywords: words('if then else elif fi for in do done while case esac function return export local echo exit set'), line: ['#'], strings: ['"', "'"] },
  ps: { keywords: words('function param if else elseif foreach for while do switch return try catch finally throw begin process end'), line: ['#'], strings: ['"', "'"] },
  css: { keywords: words('important media import keyframes from to'), line: [], block: ['/*', '*/'], strings: ['"', "'"] },
  json: { keywords: words('true false null'), line: [], strings: ['"'] },
  ini: { keywords: words('true false'), line: [';', '#'], strings: ['"'] },
  sql: { keywords: words('select from where insert into values update set delete create table drop alter join left right inner outer on group by order having limit and or not null as distinct union'), line: ['--'], block: ['/*', '*/'], strings: ["'", '"'] },
  markup: { keywords: words(''), line: [], block: ['<!--', '-->'], strings: ['"', "'"], markup: true },
}
const extensions: Record<string, string> = {
  js: 'js', mjs: 'js', cjs: 'js', jsx: 'js', ts: 'js', tsx: 'js', mts: 'js', cts: 'js',
  py: 'py', c: 'c', h: 'c', cpp: 'c', cc: 'c', hpp: 'c', cxx: 'c', cs: 'cs', java: 'java', kt: 'java', go: 'go', rs: 'rs',
  sh: 'sh', bash: 'sh', ps1: 'ps', psm1: 'ps', css: 'css', scss: 'css', less: 'css', json: 'json',
  ini: 'ini', cfg: 'ini', toml: 'ini', uproject: 'json', sql: 'sql',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', xaml: 'markup', csproj: 'markup',
}

export function languageFor(file: string): string | null {
  const extension = file.toLowerCase().split('.').pop() ?? ''
  return extensions[extension] ?? null
}

export function highlight(text: string, language: string | null): Token[] {
  const spec = language ? languages[language] : undefined
  if (!spec || text.length > 2000) return [{ text, kind: 'plain' }]
  const result: Token[] = []
  const push = (value: string, kind: Token['kind']) => {
    if (!value) return
    const last = result.at(-1)
    if (last && last.kind === kind) last.text += value
    else result.push({ text: value, kind })
  }
  let index = 0
  while (index < text.length) {
    const rest = text.slice(index)
    const lineComment = spec.line.find(marker => rest.startsWith(marker))
    if (lineComment) { push(rest, 'comment'); break }
    if (spec.block && rest.startsWith(spec.block[0])) {
      const end = rest.indexOf(spec.block[1], spec.block[0].length)
      const length = end < 0 ? rest.length : end + spec.block[1].length
      push(rest.slice(0, length), 'comment'); index += length; continue
    }
    const quote = spec.strings.find(mark => rest.startsWith(mark))
    if (quote) {
      let cursor = 1
      while (cursor < rest.length && rest[cursor] !== quote) cursor += rest[cursor] === '\\' ? 2 : 1
      const length = Math.min(rest.length, cursor + 1)
      push(rest.slice(0, length), 'string'); index += length; continue
    }
    if (spec.markup) {
      const tag = /^<\/?[\w:-]+|^\/?>/.exec(rest)
      if (tag) { push(tag[0], 'tag'); index += tag[0].length; continue }
      const attr = /^[\w:-]+(?==)/.exec(rest)
      if (attr) { push(attr[0], 'attr'); index += attr[0].length; continue }
    }
    const number = /^\d[\d_]*(?:\.\d+)?(?:e[+-]?\d+)?|^0x[\da-f]+/i.exec(rest)
    if (number && !/\w/.test(text[index - 1] ?? '')) { push(number[0], 'number'); index += number[0].length; continue }
    const word = /^[A-Za-z_$][\w$]*/.exec(rest)
    if (word) { push(word[0], spec.keywords.has(word[0]) ? 'keyword' : 'plain'); index += word[0].length; continue }
    push(text[index], 'plain')
    index++
  }
  return result
}
