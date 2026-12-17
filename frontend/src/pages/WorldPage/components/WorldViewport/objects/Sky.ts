export type Sky = Readonly<{
  r: number
  g: number
  b: number
  a: number
  lamp: number
  label: "深夜" | "清晨" | "上午" | "中午" | "下午" | "傍晚" | "入夜" | "夜晚"
}>
