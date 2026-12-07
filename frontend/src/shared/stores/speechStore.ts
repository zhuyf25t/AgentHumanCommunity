// 头顶气泡（D-067 打磨）：Relay 收到我能看到的聊天消息时广播，画布订阅后在说话人头顶冒一个气泡。
// 只是一次性的视觉事件，不存状态；消息本身仍进聊天面板。
export type SpeechEvent = { author: string; text: string; viaAgent: boolean };

const listeners = new Set<(speech: SpeechEvent) => void>();

export function emitSpeech(speech: SpeechEvent): void {
  for (const listener of listeners) listener(speech);
}

export function onSpeech(listener: (speech: SpeechEvent) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 气泡文字：压成一行空白，最多两行、每行 maxPerLine 个字符，超出用省略号。 */
export function bubbleLines(text: string, maxPerLine = 14): string[] {
  const chars = Array.from(text.replace(/\s+/gu, " ").trim());
  if (chars.length === 0) return [];
  const first = chars.slice(0, maxPerLine).join("");
  if (chars.length <= maxPerLine) return [first];
  const rest = chars.slice(maxPerLine);
  const second = rest.length > maxPerLine ? rest.slice(0, maxPerLine - 1).join("") + "…" : rest.join("");
  return [first, second];
}

/** 气泡停留时间：短句 4 秒，每多一个字多 0.12 秒，最多 9 秒。 */
export function bubbleMs(text: string): number {
  return Math.min(9000, 4000 + Array.from(text).length * 120);
}
