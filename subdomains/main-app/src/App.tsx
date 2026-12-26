import { placeholderContent } from './content/placeholder'

// The portfolio (components/, content/profile.ts, content/projects.ts,
// features/keyboard) is kept but not rendered until the redesign.
function App() {
  return (
    <main className="placeholder">
      <h1>{placeholderContent.name}</h1>
      <nav aria-label="Sites">
        <ul>
          {placeholderContent.links.map((link) => (
            <li key={link.label}>
              <a href={link.href}>{link.label}</a>
            </li>
          ))}
        </ul>
      </nav>
    </main>
  )
}

export default App
