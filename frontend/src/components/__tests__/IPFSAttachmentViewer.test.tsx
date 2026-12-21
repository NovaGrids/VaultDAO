import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import IPFSAttachmentViewer from '../IPFSAttachmentViewer';

vi.mock('../../config/env', () => ({
  env: {
    ipfsGatewayUrl: 'https://gateway.example/ipfs',
  },
}));

const VALID_CID = 'QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG';

function contentResponse(contentType: string, content: string): Response {
  const bytes = new TextEncoder().encode(content);
  const read = vi.fn()
    .mockResolvedValueOnce({ done: false, value: bytes })
    .mockResolvedValueOnce({ done: true, value: undefined });

  return {
    ok: true,
    headers: {
      get: (name: string) => {
        if (name === 'content-type') return contentType;
        if (name === 'content-length') return String(bytes.length);
        return null;
      },
    },
    body: { getReader: () => ({ read }) },
  } as unknown as Response;
}

const originalCreateObjectURL = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
const originalRevokeObjectURL = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

beforeEach(() => {
  sessionStorage.clear();
  vi.stubGlobal('fetch', vi.fn());
  vi.stubGlobal('crypto', {
    subtle: { digest: vi.fn().mockResolvedValue(new ArrayBuffer(32)) },
  });
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:attachment-preview'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalCreateObjectURL) {
    Object.defineProperty(URL, 'createObjectURL', originalCreateObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'createObjectURL');
  }
  if (originalRevokeObjectURL) {
    Object.defineProperty(URL, 'revokeObjectURL', originalRevokeObjectURL);
  } else {
    Reflect.deleteProperty(URL, 'revokeObjectURL');
  }
});

describe('IPFSAttachmentViewer', () => {
  it('uses only the validated CID in the gateway URL and fully sandboxes PDF previews', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(contentResponse('application/pdf', 'pdf bytes'));

    render(<IPFSAttachmentViewer cid={VALID_CID} fileName="attachment.pdf" />);

    const iframe = await screen.findByTitle('attachment.pdf');
    expect(iframe).toHaveAttribute('sandbox', '');
    expect(fetch).toHaveBeenCalledWith(`https://gateway.example/ipfs/${VALID_CID}`);
  });

  it('shows invalid CIDs as an error without requesting or linking to a gateway URL', async () => {
    render(<IPFSAttachmentViewer cid="not-a-cid?next=https://attacker.example" />);

    expect(await screen.findByText('Error: Invalid CID')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
    expect(document.querySelector('a')).not.toBeInTheDocument();
  });

  it('renders HTML as escaped text rather than as an inline document', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      contentResponse('text/html', '<script>window.compromised = true</script>'),
    );

    render(<IPFSAttachmentViewer cid={VALID_CID} fileName="attachment.html" />);

    const preview = await screen.findByText(
      '<script>window.compromised = true</script>',
    );
    expect(preview.tagName).toBe('CODE');
    expect(document.querySelector('script')).not.toBeInTheDocument();
    expect(screen.queryByTitle('attachment.html')).not.toBeInTheDocument();
  });

  it('does not render binary non-image content inline', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      contentResponse('application/octet-stream', 'binary bytes'),
    );

    render(<IPFSAttachmentViewer cid={VALID_CID} fileName="attachment.bin" />);

    expect(await screen.findByText('Binary file — download only')).toBeInTheDocument();
    expect(document.querySelector('img, iframe, pre')).not.toBeInTheDocument();
  });
});
