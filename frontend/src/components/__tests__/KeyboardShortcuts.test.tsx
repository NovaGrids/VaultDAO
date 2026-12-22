import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { KeyboardShortcuts } from '../KeyboardShortcuts';
import { AccessibilityProvider } from '../../context/AccessibilityContext';

function renderWithProvider(ui: React.ReactElement) {
  return render(<AccessibilityProvider>{ui}</AccessibilityProvider>);
}

describe('KeyboardShortcuts', () => {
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

  it('does not fire shortcuts while typing in inputs', async () => {
    const action = vi.fn();
    const user = userEvent.setup();
    renderWithProvider(
      <div>
        <input aria-label="Name" />
        <KeyboardShortcuts shortcuts={[{ key: 'g', description: 'Go somewhere', action, category: 'navigation' }]} />
      </div>,
    );

    const input = screen.getByLabelText('Name');
    await user.click(input);
    await user.keyboard('g');
    expect(action).not.toHaveBeenCalled();

    // But fires when not typing in an input.
    input.blur();
    fireEvent.keyDown(window, { key: 'g' });
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('lists every registered shortcut in the help dialog', async () => {
    const user = userEvent.setup();
    const shortcuts = [
      { key: 'g', description: 'Go to dashboard', action: vi.fn(), category: 'navigation' as const },
      { key: 'ctrl+s', description: 'Save proposal', action: vi.fn(), category: 'actions' as const },
      { key: '?', description: 'Show help', action: vi.fn(), category: 'accessibility' as const },
    ];

    renderWithProvider(<KeyboardShortcuts shortcuts={shortcuts} />);

    await user.click(screen.getByRole('button', { name: 'Show keyboard shortcuts' }));

    expect(screen.getByRole('dialog', { name: 'Keyboard Shortcuts' })).toBeInTheDocument();
    for (const shortcut of shortcuts) {
      expect(screen.getByText(shortcut.description)).toBeInTheDocument();
      // Each key token is rendered.
      for (const token of shortcut.key.split('+')) {
        expect(screen.getAllByText(token).length).toBeGreaterThan(0);
      }
    }
  });
});
