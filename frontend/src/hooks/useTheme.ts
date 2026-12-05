import { useEffect, useState } from 'react'

export type Theme = 'dark' | 'light'
const KEY = 'smart-traffic-theme'

/** Current colour theme, remembered in this browser. index.html applies it before the first paint. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => (document.documentElement.classList.contains('light') ? 'light' : 'dark'))
  useEffect(() => {
    document.documentElement.classList.toggle('light', theme === 'light')
    try {
      localStorage.setItem(KEY, theme)
    } catch {
      /* storage unavailable: the choice lasts for this visit only */
    }
  }, [theme])
  return { theme, setTheme, toggle: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')) }
}
