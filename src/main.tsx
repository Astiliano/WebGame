import { render } from 'preact'
import { App } from '@ui/App'
import '@ui/theme.css'

const root = document.getElementById('app')
if (root === null) {
  throw new Error('Root element #app not found')
}

render(<App />, root)
