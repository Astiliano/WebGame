import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/preact'
import { App } from './App'

describe('App', () => {
  it('renders the Hyperscale heading', () => {
    render(<App />)
    expect(screen.getByText('Hyperscale')).toBeTruthy()
  })
})
