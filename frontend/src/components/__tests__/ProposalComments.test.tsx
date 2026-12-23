import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ProposalComments from '../ProposalComments';

const mockAddComment = vi.fn();
const mockEditComment = vi.fn();
const mockGetProposalComments = vi.fn();
const mockNotify = vi.fn();

vi.mock('../../hooks/useWallet', () => ({
  useWallet: () => ({ address: 'GABCDEF1234567890WALLET' }),
}));

vi.mock('../../hooks/useVaultContract', () => ({
  useVaultContract: () => ({
    addComment: (...args: unknown[]) => mockAddComment(...args),
    editComment: (...args: unknown[]) => mockEditComment(...args),
    getProposalComments: (...args: unknown[]) => mockGetProposalComments(...args),
  }),
}));

vi.mock('../../hooks/useToast', () => ({
  useToast: () => ({ notify: (...args: unknown[]) => mockNotify(...args) }),
}));

describe('ProposalComments', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetProposalComments.mockResolvedValue([]);
    mockAddComment.mockResolvedValue(undefined);
    mockEditComment.mockResolvedValue(undefined);
  });

  it('renders HTML/script in comments as inert text (no script execution)', async () => {
    const malicious = '<img src=x onerror="window.__xss=1"><script>window.__xss=2</script>';
    mockGetProposalComments.mockResolvedValue([
      {
        id: 'c1',
        proposalId: 'p1',
        author: 'GATTACKER000000000000000000000',
        text: malicious,
        parentId: '0',
        createdAt: '2026-01-01T00:00:00.000Z',
        editedAt: '0',
        replies: [],
      },
    ]);

    const { container } = render(<ProposalComments proposalId="p1" />);

    expect(await screen.findByText(malicious)).toBeInTheDocument();
    // Content is rendered as text, not as DOM nodes.
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('img[src="x"]')).toBeNull();
    expect((window as unknown as { __xss?: number }).__xss).toBeUndefined();
  });

  it('renders long comments and javascript: links safely as plain text', async () => {
    const longText = `javascript:alert(1) ${'A'.repeat(500)} https://example.com?q=<b>bold</b>`;
    mockGetProposalComments.mockResolvedValue([
      {
        id: 'c2',
        proposalId: 'p1',
        author: 'GAUTHOR00000000000000000000000',
        text: longText,
        parentId: '0',
        createdAt: '2026-01-01T00:00:00.000Z',
        editedAt: '0',
        replies: [],
      },
    ]);

    const { container } = render(<ProposalComments proposalId="p1" />);

    const body = await screen.findByText(longText);
    expect(body).toBeInTheDocument();
    // No clickable javascript: link is created.
    const links = Array.from(container.querySelectorAll('a'));
    expect(links.some((a) => a.getAttribute('href')?.toLowerCase().startsWith('javascript:'))).toBe(false);
  });

  it('posts a comment and shows success state', async () => {
    const user = userEvent.setup();
    mockGetProposalComments
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'c3',
          proposalId: 'p1',
          author: 'GABCDEF1234567890WALLET',
          text: 'Hello world',
          parentId: '0',
          createdAt: '2026-01-01T00:00:00.000Z',
          editedAt: '0',
          replies: [],
        },
      ]);

    render(<ProposalComments proposalId="p1" />);

    const input = await screen.findByPlaceholderText('Add a comment...');
    await user.type(input, 'Hello world');
    await user.click(screen.getByRole('button', { name: /comment/i }));

    await waitFor(() => {
      expect(mockAddComment).toHaveBeenCalledWith('p1', 'Hello world', '0');
    });
    expect(mockNotify).toHaveBeenCalledWith('new_proposal', 'Comment added successfully', 'success');
    expect(await screen.findByText('Hello world')).toBeInTheDocument();
  });

  it('restores input and shows error when posting fails', async () => {
    const user = userEvent.setup();
    mockAddComment.mockRejectedValueOnce(new Error('Network down'));

    render(<ProposalComments proposalId="p1" />);

    const input = await screen.findByPlaceholderText('Add a comment...');
    await user.type(input, 'Will fail');
    await user.click(screen.getByRole('button', { name: /comment/i }));

    await waitFor(() => {
      expect(mockNotify).toHaveBeenCalledWith('new_proposal', 'Network down', 'error');
    });
    // Text is restored for retry.
    expect(screen.getByPlaceholderText('Add a comment...')).toHaveValue('Will fail');
  });

  it('edits a comment and surfaces edit failure', async () => {
    const user = userEvent.setup();
    mockGetProposalComments.mockResolvedValue([
      {
        id: 'c4',
        proposalId: 'p1',
        author: 'GABCDEF1234567890WALLET',
        text: 'Original',
        parentId: '0',
        createdAt: '2026-01-01T00:00:00.000Z',
        editedAt: '0',
        replies: [],
      },
    ]);
    mockEditComment.mockRejectedValueOnce(new Error('edit failed'));

    render(<ProposalComments proposalId="p1" />);

    expect(await screen.findByText('Original')).toBeInTheDocument();
    await user.click(screen.getByLabelText('Edit comment'));
    const editBox = screen.getByDisplayValue('Original');
    await user.clear(editBox);
    await user.type(editBox, 'Updated');
    await user.click(screen.getByRole('button', { name: /save/i }));

    await waitFor(() => {
      expect(mockEditComment).toHaveBeenCalledWith('c4', 'Updated');
    });
    expect(mockNotify).toHaveBeenCalledWith('new_proposal', 'edit failed', 'error');
  });
});
