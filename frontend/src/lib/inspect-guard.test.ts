import { describe, expect, it } from 'vitest'
import { installInspectGuard } from './inspect-guard'

describe('installInspectGuard', () => {
  it('memblokir klik kanan di area biasa tapi tetap mengizinkan di input dan textarea', () => {
    const cleanup = installInspectGuard(true)
    const div = document.createElement('div')
    const input = document.createElement('input')
    const textarea = document.createElement('textarea')
    document.body.append(div, input, textarea)

    try {
      const divEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      div.dispatchEvent(divEvent)
      expect(divEvent.defaultPrevented).toBe(true)

      const inputEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      input.dispatchEvent(inputEvent)
      expect(inputEvent.defaultPrevented).toBe(false)

      const textareaEvent = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      textarea.dispatchEvent(textareaEvent)
      expect(textareaEvent.defaultPrevented).toBe(false)
    } finally {
      cleanup()
      div.remove()
      input.remove()
      textarea.remove()
    }
  })

  it('memblokir F12 dan shortcut DevTools/View-Source tapi tetap mengizinkan Ctrl+C', () => {
    const cleanup = installInspectGuard(true)
    try {
      const blocked = [
        new KeyboardEvent('keydown', { key: 'F12', cancelable: true }),
        new KeyboardEvent('keydown', { key: 'I', ctrlKey: true, shiftKey: true, cancelable: true }),
        new KeyboardEvent('keydown', { key: 'J', ctrlKey: true, shiftKey: true, cancelable: true }),
        new KeyboardEvent('keydown', { key: 'C', ctrlKey: true, shiftKey: true, cancelable: true }),
        new KeyboardEvent('keydown', { key: 'u', ctrlKey: true, cancelable: true }),
      ]
      for (const ev of blocked) {
        document.dispatchEvent(ev)
        expect(ev.defaultPrevented).toBe(true)
      }

      const copyEvent = new KeyboardEvent('keydown', { key: 'c', ctrlKey: true, cancelable: true })
      document.dispatchEvent(copyEvent)
      expect(copyEvent.defaultPrevented).toBe(false)
    } finally {
      cleanup()
    }
  })
})
