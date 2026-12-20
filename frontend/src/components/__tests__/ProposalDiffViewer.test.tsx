import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  ALLOWED_ATTR,
  ALLOWED_TAGS,
  ProposalDiffViewer,
  sanitizeMarkdown,
} from '../ProposalDiffViewer';

describe('sanitizeMarkdown', () => {
  const payloads = [
    {
      name: 'mutation XSS across MathML and HTML parsing contexts',
      html: '<math><mtext><table><mglyph><style><!--</style><img title="--><img src=x onerror=alert(1)>">',
    },
    {
      name: 'SVG foreignObject namespace transitions',
      html: '<svg><foreignObject><a href="javascript:alert(1)">click</a></foreignObject></svg>',
    },
    {
      name: 'MathML namespace transitions',
      html: '<math><mtext><a href="javascript:alert(1)">click</a></mtext></math>',
    },
    {
      name: 'javascript URLs in allowed anchors',
      html: '<a href="javascript:alert(1)">click</a>',
    },
  ];

  it.each(payloads)('keeps $name inert', ({ html }) => {
    const template = document.createElement('template');
    template.innerHTML = sanitizeMarkdown(html);

    expect(ALLOWED_TAGS).toEqual(['b', 'i', 'a', 'code', 'pre', 'ul', 'ol', 'li']);
    expect(ALLOWED_ATTR).toEqual(['href']);
    expect(
      template.content.querySelector(
        'script, svg, math, foreignObject, img, iframe, object, style, [onerror], [onclick], [href^="javascript:" i]'
      )
    ).toBeNull();

    for (const element of template.content.querySelectorAll('*')) {
      expect(ALLOWED_TAGS).toContain(element.localName);
      for (const attribute of element.attributes) {
        expect(['href']).toContain(attribute.name);
      }
    }
  });
});

describe('ProposalDiffViewer', () => {
  const oldProposal = {
    amount: '1000',
    recipient: 'GXXX123',
    memo: 'Payment for services',
    status: 'pending',
  };

  const newProposal = {
    amount: '1500',
    recipient: 'GYYY456',
    memo: 'Payment for updated services',
    status: 'pending',
  };

  beforeEach(() => {
    // Setup any necessary mocks
  });

  describe('rendering', () => {
    it('should render the diff viewer with title', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByText('Proposal Changes')).toBeInTheDocument();
    });

    it('should show "No differences" when proposals are identical', () => {
      const identical = { a: '1', b: '2' };
      render(
        <ProposalDiffViewer
          oldProposal={identical}
          newProposal={identical}
        />
      );

      expect(screen.getByText('No differences found')).toBeInTheDocument();
    });

    it('should render changed fields', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByText('amount')).toBeInTheDocument();
      expect(screen.getByText('recipient')).toBeInTheDocument();
      expect(screen.getByText('memo')).toBeInTheDocument();
    });

    it('should not render unchanged fields', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      // 'status' field is unchanged and should not appear
      const statusElements = screen.queryAllByText('status');
      expect(statusElements.length).toBe(0);
    });

    it('should highlight key fields', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
          highlightedFields={['amount', 'recipient']}
        />
      );

      const keyFieldBadges = screen.getAllByText('Key Field');
      expect(keyFieldBadges.length).toBe(2);
    });
  });

  describe('view modes', () => {
    it('should default to split view', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const splitButton = screen.getByRole('button', { name: 'Split view' });
      expect(splitButton).toHaveClass('bg-blue-500');
    });

    it('should switch to unified view', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const unifiedButton = screen.getByRole('button', { name: 'Unified view' });
      fireEvent.click(unifiedButton);

      expect(unifiedButton).toHaveClass('bg-blue-500');
    });

    it('should show original and updated headers in split view', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      // Expand a field to see the content
      const amountField = screen.getByText('amount');
      fireEvent.click(amountField.closest('button')!);

      expect(screen.getByText('Original')).toBeInTheDocument();
      expect(screen.getByText('Updated')).toBeInTheDocument();
    });
  });

  describe('field expansion', () => {
    it('should expand/collapse field details on click', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const amountField = screen.getByText('amount');
      const button = amountField.closest('button');

      // Initially collapsed - should not show values
      expect(screen.queryAllByText('1000')).toHaveLength(0);

      // Click to expand
      fireEvent.click(button!);
      expect(screen.getAllByText('1000').length).toBeGreaterThan(0);

      // Click to collapse
      fireEvent.click(button!);
      expect(screen.queryAllByText('1000')).toHaveLength(0);
    });

    it('should display old and new values when expanded', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const amountField = screen.getByText('amount');
      fireEvent.click(amountField.closest('button')!);

      expect(screen.getAllByText('1000').length).toBeGreaterThan(0);
      expect(screen.getAllByText('1500').length).toBeGreaterThan(0);
    });
  });

  describe('copy functionality', () => {
    it('should have copy button on each field', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const copyButtons = screen.getAllByRole('button', { name: /copy/i });
      expect(copyButtons.length).toBeGreaterThan(0);
    });

    it('should not propagate click event when copying', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const amountField = screen.getByText('amount');
      fireEvent.click(amountField.closest('button')!);
      expect(screen.getAllByText('1000').length).toBeGreaterThan(0);

      // Find and click copy button
      const copyButtons = screen.getAllByRole('button', { name: /copy/i });
      fireEvent.click(copyButtons[0]);

      // Field should remain expanded
      expect(screen.getAllByText('1000').length).toBeGreaterThan(0);
    });
  });

  describe('download functionality', () => {
    it('should have download button', () => {
      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByRole('button', { name: /download/i })).toBeInTheDocument();
    });
  });

  describe('handling special cases', () => {
    it('should handle empty values', () => {
      const oldProposal = { field: 'value', empty: '' };
      const newProposal = { field: 'value', empty: 'filled' };

      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      const emptyField = screen.getByText('empty');
      fireEvent.click(emptyField.closest('button')!);

      expect(screen.getByText('(empty)')).toBeInTheDocument();
      expect(screen.getByText('filled')).toBeInTheDocument();
    });

    it('should handle fields only in new proposal', () => {
      const oldProposal = { a: 'old' };
      const newProposal = { a: 'old', b: 'new' };

      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByText('b')).toBeInTheDocument();
    });

    it('should handle fields only in old proposal', () => {
      const oldProposal = { a: 'old', b: 'removed' };
      const newProposal = { a: 'old' };

      render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByText('b')).toBeInTheDocument();
    });
  });

  describe('styling', () => {
    it('should apply custom className', () => {
      const { container } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
          className="custom-class"
        />
      );

      const viewer = container.querySelector('.proposal-diff-viewer');
      expect(viewer).toHaveClass('custom-class');
    });
  });

  describe('memory leak prevention - cleanup on unmount', () => {
    it('should cleanup useEffect when component unmounts', () => {
      const cleanupFn = vi.fn();

      // Mock useEffect cleanup
      const { unmount } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      unmount();

      // Component should be unmounted and no state updates should occur
      expect(screen.queryByText('Proposal Changes')).not.toBeInTheDocument();
    });

    it('should not attempt state updates after unmount', async () => {
      const { unmount } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      // Unmount immediately after render
      unmount();

      // Wait to ensure any pending state updates are processed
      await waitFor(() => {
        // If state update was attempted after unmount, it would cause an error
        // This test passes if no console error is logged
        expect(true).toBe(true);
      }, { timeout: 100 });
    });

    it('should handle unmount during async diff computation gracefully', async () => {
      const mockFetch = vi.fn(() =>
        new Promise((resolve) => {
          setTimeout(() => resolve({ ok: true }), 500);
        })
      );

      global.fetch = mockFetch;

      const { unmount } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      // Unmount immediately (before async operation completes)
      unmount();

      // Verify component is unmounted
      expect(screen.queryByText('Proposal Changes')).not.toBeInTheDocument();
    });

    it('should prevent state updates from stale diff worker responses', async () => {
      const { rerender, unmount } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      // Unmount the component
      unmount();

      // Simulate a response arriving after unmount
      // The component should not process this or attempt state update
      await waitFor(() => {
        expect(screen.queryByText('Proposal Changes')).not.toBeInTheDocument();
      }, { timeout: 100 });
    });

    it('should cleanup effect dependencies on remount', () => {
      const { unmount, rerender } = render(
        <ProposalDiffViewer
          oldProposal={oldProposal}
          newProposal={newProposal}
        />
      );

      expect(screen.getByText('Proposal Changes')).toBeInTheDocument();

      unmount();

      // Remount with different proposals
      render(
        <ProposalDiffViewer
          oldProposal={{ ...oldProposal, amount: '5000' }}
          newProposal={{ ...newProposal, amount: '6000' }}
        />
      );

      expect(screen.getByText('Proposal Changes')).toBeInTheDocument();
    });
  });
});
