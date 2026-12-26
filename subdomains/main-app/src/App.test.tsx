// Intent: the homepage is a plain placeholder with the owner's name and links
// to the words, UNT courses and pictures sites, in place of the old portfolio.
// @vitest-environment jsdom
import { render, screen, cleanup } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import App from './App'

afterEach(cleanup)

test('shows the owner name as the page heading', () => {
  render(<App />)
  expect(screen.getByRole('heading', { name: 'Ben Wilcox' })).toBeTruthy()
})

test('links to words, UNT courses and pictures', () => {
  render(<App />)
  const hrefs = Object.fromEntries(
    screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')]),
  )
  expect(hrefs).toEqual({
    words: '/words',
    'UNT courses': 'https://unt.benwilcox.dev',
    pictures: 'https://pictures.benwilcox.dev',
  })
})

test('no longer renders the old portfolio', () => {
  render(<App />)
  expect(screen.queryByText(/Mathematics \+ AI/)).toBeNull()
  expect(screen.queryByText(/LinkedIn/)).toBeNull()
})
