import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WidgetSandbox from '../WidgetSandbox';
import type { InstalledWidget } from '../../types/widget';

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
}));

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({ showToast: vi.fn() }),
}));

vi.mock('../../hooks/useProposals', () => ({
  useProposals: () => ({ proposals: [] }),
}));

vi.mock('../../hooks/useVaultContract', () => ({
  useVaultContract: () => ({ getVaultConfig: vi.fn() }),
}));

const widget: InstalledWidget = {
  id: 'test-widget',
  metadata: {
    id: 'test-widget',
    name: 'Test Widget',
    version: '1.0.0',
    author: 'Test Author',
    description: 'Test sandbox widget',
    category: 'utility',
    source: 'third-party',
    tags: [],
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
  },
  permissions: {
    wallet: true,
  },
  settings: {},
  enabled: true,
  installDate: '2026-01-01',
  usageCount: 0,
};

describe('WidgetSandbox isolation', () => {
  beforeEach(() => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => 'blob:test-widget'),
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      value: vi.fn(),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses the exact scripts-only sandbox attribute', () => {
    render(<WidgetSandbox widget={widget} />);

    const iframe = screen.getByTitle('Test Widget');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
  });

  it('ignores messages from another origin', () => {
    const onLoad = vi.fn();
    render(<WidgetSandbox widget={widget} onLoad={onLoad} />);

    const iframe = screen.getByTitle('Test Widget') as HTMLIFrameElement;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'init', widgetId: widget.id, payload: { ready: true } },
      origin: 'https://evil.example',
      source: iframe.contentWindow,
    }));

    expect(onLoad).not.toHaveBeenCalled();
  });

  it('ignores unexpected message types', () => {
    const onLoad = vi.fn();
    render(<WidgetSandbox widget={widget} onLoad={onLoad} />);

    const iframe = screen.getByTitle('Test Widget') as HTMLIFrameElement;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'eval', widgetId: widget.id, payload: { code: 'alert(1)' } },
      origin: 'null',
      source: iframe.contentWindow,
    }));

    expect(onLoad).not.toHaveBeenCalled();
  });

  it('requires confirmation before a widget signing action', () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<WidgetSandbox widget={widget} />);

    const iframe = screen.getByTitle('Test Widget') as HTMLIFrameElement;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'action',
        widgetId: widget.id,
        payload: { action: 'signTransaction', xdr: 'transaction-xdr' },
      },
      origin: 'null',
      source: iframe.contentWindow,
    }));

    expect(confirm).toHaveBeenCalledOnce();
  });
});
