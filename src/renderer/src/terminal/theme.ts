/** Tema do xterm com os tokens da direção B (styles.css :root). O xterm não lê var(), por isso os valores ficam aqui. */
export const XTERM_THEME = {
  background: '#07080b', // --term
  foreground: '#f3f5f9', // --fg
  cursor: '#b4b2ff', // --accent
  cursorAccent: '#0d0c24', // --accent-ink
  selectionBackground: '#5b57d680', // --accent-fill com 50%
  black: '#343949', // --line-2
  red: '#ff8080', // --st-red
  green: '#4ade80', // --st-green
  yellow: '#f2b84b', // --st-amber
  blue: '#6cb8ff', // --st-blue
  magenta: '#b59cff', // --st-violet
  cyan: '#2dd4bf', // --st-teal
  white: '#a4abb9', // --muted
  brightBlack: '#939bab', // --faint: texto apagado dos agentes
  brightRed: '#ffa3a3',
  brightGreen: '#86efac',
  brightYellow: '#fcd34d',
  brightBlue: '#9ccfff',
  brightMagenta: '#d0bfff',
  brightCyan: '#5eead4',
  brightWhite: '#ffffff',
} as const
