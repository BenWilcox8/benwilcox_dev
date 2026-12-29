// @vitest-environment jsdom
import { describe, expect, test } from 'vitest'
import { renderDefinition, renderExtras } from './render'

describe('renderDefinition', () => {
  test('shows pronunciation, grouped parts of speech, numbered senses and labels', () => {
    const el = document.createElement('div')
    renderDefinition(el, 'obsequious', {
      word: 'obsequious',
      pron: '/əbˈsiːkwi.əs/',
      senses: [
        { pos: 'adjective', text: 'Excessively eager to please.' },
        { pos: 'adjective', label: 'archaic', text: 'Obedient.' },
        { pos: 'noun', text: 'A fawner.' },
      ],
    })
    expect(el.querySelector('h1')?.textContent).toBe('obsequious')
    expect(el.querySelector('.meta')?.textContent).toBe('/əbˈsiːkwi.əs/')
    expect([...el.querySelectorAll('.pos')].map((e) => e.textContent)).toEqual(['adjective', 'noun'])
    expect([...el.querySelectorAll('ol li')].map((e) => e.textContent)).toEqual(['Excessively eager to please.', 'archaic Obedient.', 'A fawner.'])
  })

  test('a miss says so and links to Wiktionary for that word', () => {
    const el = document.createElement('div')
    renderDefinition(el, 'yurodivy', null)
    expect(el.textContent).toContain('No definition found')
    expect(el.querySelector('a')?.getAttribute('href')).toBe('https://en.wiktionary.org/wiki/yurodivy')
  })

  test('definition text is inserted as text, never as markup', () => {
    const el = document.createElement('div')
    renderDefinition(el, 'x', { word: 'x', senses: [{ pos: 'noun', text: '<img src=x onerror=alert(1)>' }] })
    expect(el.querySelector('img')).toBeNull()
  })

  test('a form of another word says which', () => {
    const el = document.createElement('div')
    renderDefinition(el, 'scrutinised', { word: 'scrutinised', baseOf: 'scrutinise', senses: [{ pos: 'verb', text: 'To examine closely.' }] })
    expect(el.querySelector('.meta')?.textContent).toBe('form of scrutinise')
  })
})

// Source: task goal - synonyms, each tappable, and the usage line sit below the definition and hide when there is nothing.
describe('renderExtras', () => {
  test('synonyms are buttons and the usage line is an inline SVG labelled with its years', () => {
    const el = document.createElement('div')
    renderExtras(el, 'obsequious', { synonyms: ['fawning', 'servile'], usage: [1, 3, 2] })
    expect([...el.querySelectorAll('button[data-syn]')].map((b) => b.textContent)).toEqual(['fawning', 'servile'])
    expect(el.querySelector('svg path')?.getAttribute('d')).toBeTruthy()
    expect(el.textContent).toContain('1800')
    expect(el.textContent).toContain('2022')
  })

  test('with nothing to show it stays empty, headings included', () => {
    const el = document.createElement('div')
    renderExtras(el, 'obsequious', { synonyms: [], usage: [0, 0] })
    expect(el.childElementCount).toBe(0)
  })

  test('a repaint of the definition keeps them below the senses', () => {
    const root = document.createElement('div')
    const box = document.createElement('div')
    const def = { word: 'x', senses: [{ pos: 'noun', text: 'A thing.' }] }
    renderDefinition(root, 'x', def, box)
    renderDefinition(root, 'x', def, box)
    const kids = [...root.children]
    expect(kids.indexOf(box)).toBeGreaterThan(kids.indexOf(root.querySelector('ol')!))
    expect(root.querySelectorAll('.credit')).toHaveLength(1)
  })

  // Source: review finding - a tap under way when another answer lands must still find its button.
  test('a later arrival keeps the synonym buttons already shown', () => {
    const el = document.createElement('div')
    renderExtras(el, 'obsequious', { synonyms: ['fawning'], usage: [] })
    const first = el.querySelector('button')
    renderExtras(el, 'obsequious', { synonyms: ['fawning', 'servile'], usage: [1, 3, 2] })
    expect(el.querySelector('button')).toBe(first)
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['fawning', 'servile'])
  })

  test('a repaint of the definition leaves them in the page', () => {
    const root = document.body.appendChild(document.createElement('div'))
    const box = document.createElement('div')
    const def = { word: 'x', senses: [{ pos: 'noun', text: 'A thing.' }] }
    renderDefinition(root, 'x', def, box)
    const seen = new MutationObserver(() => undefined)
    seen.observe(root, { childList: true })
    renderDefinition(root, 'x', def, box)
    expect(seen.takeRecords().flatMap((r) => [...r.removedNodes])).not.toContain(box)
    expect(root.querySelectorAll('h1')).toHaveLength(1)
    root.remove()
  })
})
