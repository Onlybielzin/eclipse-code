/** "1 atalho", "2 atalhos": a forma do plural vem do número. */
export const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`
