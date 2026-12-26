// @vitest-environment jsdom
import { describe, expect, test } from 'vitest'
import { renderDefinition } from './render'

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
