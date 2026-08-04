// Shared `?debug=1` gate (task-T6.7-brief.md: DebugPanel mounts ONLY at
// ?debug=1; SettingsPanel also displays the flag's current state) — one
// definition so both read the identical rule.
export function isDebugEnabled(search: string = typeof window !== 'undefined' ? window.location.search : ''): boolean {
  return new URLSearchParams(search).get('debug') === '1';
}
