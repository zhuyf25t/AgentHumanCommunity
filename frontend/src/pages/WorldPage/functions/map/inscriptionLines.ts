const opening = '「『“（'
const closing = '」』”）'
const stops = '。！？'

// 按句分行，读起来有停顿。引号里的话不拆开，各行连起来与原文完全一致。
export function inscriptionLines(text: string): readonly string[] {
  const lines: string[] = []
  let line = ''
  let depth = 0
  let ended = false
  for (const char of text) {
    const closes = closing.includes(char)
    if (ended && !closes && !stops.includes(char)) {
      lines.push(line)
      line = ''
      ended = false
    }
    if (opening.includes(char)) depth++
    if (closes) depth = Math.max(0, depth - 1)
    line += char
    if (depth === 0 && (stops.includes(char) || (closes && stops.includes(line.at(-2) ?? '')))) ended = true
  }
  if (line) lines.push(line)
  return lines
}
