import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SCENE_COLORS } from './palette';

const tokensCssPath = fileURLToPath(new URL('../ui/tokens.css', import.meta.url));
const tokensCss = readFileSync(tokensCssPath, 'utf-8');

function tokenValue(name: string): string {
  const match = new RegExp(`--vg-${name}:\\s*(#[0-9a-fA-F]+)`).exec(tokensCss);
  if (!match?.[1]) throw new Error(`tokens.css has no --vg-${name} token`);
  return match[1].toLowerCase();
}

describe('SCENE_COLORS (kept in sync with tokens.css)', () => {
  it('teal matches --vg-teal', () => {
    expect(SCENE_COLORS.teal).toBe(tokenValue('teal'));
  });

  it('alert matches --vg-alert', () => {
    expect(SCENE_COLORS.alert).toBe(tokenValue('alert'));
  });

  it('financial matches --vg-financial', () => {
    expect(SCENE_COLORS.financial).toBe(tokenValue('financial'));
  });

  it('surface1/surface2 match --vg-surface-1/--vg-surface-2', () => {
    expect(SCENE_COLORS.surface1).toBe(tokenValue('surface-1'));
    expect(SCENE_COLORS.surface2).toBe(tokenValue('surface-2'));
  });

  it('border matches --vg-border', () => {
    expect(SCENE_COLORS.border).toBe(tokenValue('border'));
  });
});
