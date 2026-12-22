import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AccessibilityProvider, useAccessibility } from '../AccessibilityContext';

function Probe() {
  const { settings, toggleHighContrast, updateSettings, resetTextScale } = useAccessibility();
  return (
    <div>
      <div data-testid="contrast">{String(settings.highContrast)}</div>
      <div data-testid="motion">{String(settings.reducedMotion)}</div>
      <div data-testid="scale">{String(settings.textScale)}</div>
      <button onClick={toggleHighContrast}>toggle-contrast</button>
      <button onClick={() => updateSettings({ reducedMotion: true, textScale: 1.4 })}>set-prefs</button>
      <button onClick={resetTextScale}>reset-scale</button>
    </div>
  );
}

describe('AccessibilityContext', () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = '';
    document.documentElement.style.fontSize = '';
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  it('persists accessibility preferences and applies them to the document', async () => {
    const user = userEvent.setup();
    render(
      <AccessibilityProvider>
        <Probe />
      </AccessibilityProvider>,
    );

    await user.click(screen.getByRole('button', { name: 'toggle-contrast' }));
    await user.click(screen.getByRole('button', { name: 'set-prefs' }));

    expect(screen.getByTestId('contrast')).toHaveTextContent('true');
    expect(screen.getByTestId('motion')).toHaveTextContent('true');
    expect(screen.getByTestId('scale')).toHaveTextContent('1.4');

    // Applied to document.
    expect(document.documentElement.classList.contains('high-contrast')).toBe(true);
    expect(document.documentElement.classList.contains('reduce-motion')).toBe(true);
    expect(document.documentElement.style.fontSize).toBe('140%');

    // Persisted.
    const stored = JSON.parse(localStorage.getItem('vaultdao_accessibility_settings') || '{}');
    expect(stored.highContrast).toBe(true);
    expect(stored.reducedMotion).toBe(true);
    expect(stored.textScale).toBe(1.4);

    // New mount reads persisted values.
    render(
      <AccessibilityProvider>
        <Probe />
      </AccessibilityProvider>,
    );
    expect(screen.getAllByTestId('contrast')[1]).toHaveTextContent('true');
    expect(screen.getAllByTestId('motion')[1]).toHaveTextContent('true');
    expect(screen.getAllByTestId('scale')[1]).toHaveTextContent('1.4');
  });
});
