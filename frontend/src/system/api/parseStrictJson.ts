// 比较十进制有效位及数量级，保留 7.0、70e-1 等等价写法。
// 直接比较 Number(raw) 会把 1.00000000000000001 误认作整数 1。
function decimal(raw: string): string {
  const [significand = '', exponent = '0'] = raw.toLowerCase().split('e')
  const [whole = '', fraction = ''] = significand.split('.')
  const digits = (whole + fraction).replace(/^-?0*/, '')
  if (!digits) return '0'
  let end = digits.length
  while (digits[end - 1] === '0') end--
  const scale = Number(exponent) - fraction.length + digits.length - end
  return digits.slice(0, end) + 'e' + scale
}

function checkNumber(raw: string): void {
  const value = Number(raw)
  if (!Number.isFinite(value) ||
      (Number.isInteger(value) && !Number.isSafeInteger(value)) ||
      (raw !== String(value) && decimal(raw) !== decimal(String(value)))) {
    throw new SyntaxError('JSON 数值超出范围或丢失精度')
  }
}

export function parseStrictJson(text: string): unknown {
  // 语法由原生解析器验证。结果在原文检查完成前不可交给业务校验器。
  const value: unknown = JSON.parse(text)
  const scopes: Set<string>[] = []
  const tokens = /[{}]|"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g
  for (const match of text.matchAll(tokens)) {
    const raw = match[0]
    if (raw === '{') {
      scopes.push(new Set())
    } else if (raw === '}') {
      scopes.pop()
    } else if (raw.startsWith('"')) {
      const string: unknown = JSON.parse(raw)
      if (typeof string !== 'string' || /[\u0000\ud800-\udfff]/u.test(string)) {
        throw new SyntaxError('JSON 文本无效')
      }
      let next = match.index + raw.length
      while (next < text.length && /\s/.test(text.charAt(next))) next++
      const isKey = text[next] === ':'
      const scope = scopes.at(-1)
      if (scope && isKey) {
        if (scope.has(string)) throw new SyntaxError('JSON 对象包含重名字段')
        scope.add(string)
      }
    } else {
      checkNumber(raw)
    }
  }
  return value
}
