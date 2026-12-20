import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

// Capture the options passed to useDropzone so tests can drive onDrop directly.
let capturedDropzoneOptions: any = null;

vi.mock('react-dropzone', () => ({
  useDropzone: (options: any) => {
    capturedDropzoneOptions = options;
    return {
      getRootProps: (props: any = {}) => ({
        ...props,
        onClick: () => {},
        onKeyDown: () => {},
      }),
      getInputProps: (props: any = {}) => ({
        ...props,
        type: 'file',
        onChange: (event: any) => {
          const files = Array.from(event.target.files || []);
          if (options && typeof options.onDrop === 'function') {
            options.onDrop(files, [], event);
          }
        },
      }),
      isDragActive: false,
      isDragAccept: false,
      isDragReject: false,
      open: () => {},
    };
  },
}));

vi.mock('browser-image-compression', () => ({
  default: vi.fn(async (file: File) => file),
}));

vi.mock('./IPFSUploader', () => ({
  default: () => <div data-testid="ipfs-uploader" />,
}));

// Import the component under test AFTER mocks are registered.
import FileUploader from './FileUploader';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const MAX_SIZE_MB = 2;
const MAX_SIZE_BYTES = MAX_SIZE_MB * 1024 * 1024;

/**
 * Build a File whose *content* is meaningful for content sniffing.
 */
function makeFile(name: string, type: string, content: BlobPart, size?: number): File {
  const file = new File([content], name, { type });
  if (typeof size === 'number' && size > file.size) {
    // Pad with zero bytes so the reported size matches the requested size.
    const padding = new Uint8Array(size - file.size);
    return new File([content, padding], name, { type });
  }
  return file;
}

/** A valid PNG file (magic bytes 89 50 4E 47 0D 0A 1A 0A). */
function makeValidPng(name = 'valid.png'): File {
  const pngBytes = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  ]);
  return new File([pngBytes], name, { type: 'image/png' });
}

/** A valid JPEG file (magic bytes FF D8 FF). */
function makeValidJpeg(name = 'valid.jpg'): File {
  const jpegBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  return new File([jpegBytes], name, { type: 'image/jpeg' });
}

/** A valid GIF file (magic bytes GIF89a). */
function makeValidGif(name = 'valid.gif'): File {
  const gifBytes = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
  return new File([gifBytes], name, { type: 'image/gif' });
}

/** A plain-text file masquerading as a PNG. */
function makeRenamedTextAsPng(name = 'fake.png'): File {
  return new File(['this is definitely not a png, just plain text'], name, {
    type: 'image/png',
  });
}

/** A PDF file masquerading as a JPEG. */
function makeRenamedPdfAsJpeg(name = 'fake.jpg'): File {
  const pdfBytes = new TextEncoder().encode('%PDF-1.4\n%fake pdf content');
  return new File([pdfBytes], name, { type: 'image/jpeg' });
}

/** A ZIP file masquerading as a PNG. */
function makeRenamedZipAsPng(name = 'fake.png'): File {
  const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  return new File([zipBytes], name, { type: 'image/png' });
}

/** An oversized valid PNG (> 2MB). */
function makeOversizedPng(name = 'huge.png'): File {
  const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const padding = new Uint8Array(MAX_SIZE_BYTES + 1024);
  return new File([pngBytes, padding], name, { type: 'image/png' });
}

/** Trigger a drop/selection through the hidden input. */
function selectFiles(files: File[]) {
  const input = document.querySelector('input[type="file"]') as HTMLInputElement;
  expect(input).toBeTruthy();
  Object.defineProperty(input, 'files', {
    value: files,
    configurable: true,
  });
  fireEvent.change(input);
}

/** Trigger a drop directly via the captured onDrop handler. */
function dropFiles(files: File[]) {
  expect(capturedDropzoneOptions).toBeTruthy();
  expect(typeof capturedDropzoneOptions.onDrop).toBe('function');
  capturedDropzoneOptions.onDrop(files, [], {
    preventDefault: () => {},
    stopPropagation: () => {},
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('FileUploader', () => {
  beforeEach(() => {
    capturedDropzoneOptions = null;
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  describe('rendering', () => {
    it('renders the upload area and a hidden file input', () => {
      render(<FileUploader />);
      const input = document.querySelector('input[type="file"]');
      expect(input).toBeTruthy();
    });

    it('configures the dropzone to accept only images', () => {
      render(<FileUploader />);
      expect(capturedDropzoneOptions).toBeTruthy();
      // accept should restrict to image/* (either as string or object form)
      const accept = capturedDropzoneOptions.accept;
      if (typeof accept === 'string') {
        expect(accept).toContain('image');
      } else if (accept && typeof accept === 'object') {
        expect(Object.keys(accept).some((k) => k.startsWith('image'))).toBe(true);
      }
    });
  });

  describe('oversized files', () => {
    it('rejects a file larger than 2MB and announces an error', async () => {
      render(<FileUploader />);
      const oversized = makeOversizedPng('huge.png');
      expect(oversized.size).toBeGreaterThan(MAX_SIZE_BYTES);

      selectFiles([oversized]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeInTheDocument();
        expect(alert.textContent?.toLowerCase()).toMatch(/size|large|2\s?mb|too big/);
      });
    });

    it('rejects an oversized file dropped directly', async () => {
      render(<FileUploader />);
      const oversized = makeOversizedPng('huge-drop.png');

      dropFiles([oversized]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(/size|large|2\s?mb|too big/);
      });
    });

    it('accepts a file exactly at the 2MB limit', async () => {
      render(<FileUploader />);
      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const padding = new Uint8Array(MAX_SIZE_BYTES - pngBytes.length);
      const atLimit = new File([pngBytes, padding], 'at-limit.png', { type: 'image/png' });
      expect(atLimit.size).toBe(MAX_SIZE_BYTES);

      selectFiles([atLimit]);

      await waitFor(() => {
        // No size error should be announced for a file at the limit.
        const alerts = screen.queryAllByRole('alert');
        const sizeError = alerts.find((a) =>
          /size|large|too big/i.test(a.textContent || ''),
        );
        expect(sizeError).toBeUndefined();
      });
    });
  });

  describe('wrong MIME types', () => {
    it('rejects a text/plain file', async () => {
      render(<FileUploader />);
      const txt = new File(['hello world'], 'notes.txt', { type: 'text/plain' });

      selectFiles([txt]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(/type|image|invalid|not allowed/);
      });
    });

    it('rejects an application/zip file', async () => {
      render(<FileUploader />);
      const zipBytes = new Uint8Array([0x50, 0x4b, 0x03, 0x04]);
      const zip = new File([zipBytes], 'archive.zip', { type: 'application/zip' });

      selectFiles([zip]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(/type|image|invalid|not allowed/);
      });
    });

    it('rejects an application/pdf file', async () => {
      render(<FileUploader />);
      const pdf = new File(['%PDF-1.4'], 'doc.pdf', { type: 'application/pdf' });

      selectFiles([pdf]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(/type|image|invalid|not allowed/);
      });
    });
  });

  describe('renamed extensions (content sniffing)', () => {
    it('rejects a .png file whose content is plain text', async () => {
      render(<FileUploader />);
      const fake = makeRenamedTextAsPng('fake.png');

      selectFiles([fake]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeInTheDocument();
        expect(alert.textContent?.toLowerCase()).toMatch(
          /type|image|invalid|content|not allowed/,
        );
      });
    });

    it('rejects a .jpg file containing PDF bytes', async () => {
      render(<FileUploader />);
      const fake = makeRenamedPdfAsJpeg('fake.jpg');

      selectFiles([fake]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(
          /type|image|invalid|content|not allowed/,
        );
      });
    });

    it('rejects a .png file containing ZIP bytes', async () => {
      render(<FileUploader />);
      const fake = makeRenamedZipAsPng('fake-zip.png');

      selectFiles([fake]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(
          /type|image|invalid|content|not allowed/,
        );
      });
    });

    it('accepts a genuine PNG file', async () => {
      render(<FileUploader />);
      const valid = makeValidPng('real.png');

      selectFiles([valid]);

      await waitFor(() => {
        const alerts = screen.queryAllByRole('alert');
        const typeError = alerts.find((a) =>
          /type|invalid|content|not allowed/i.test(a.textContent || ''),
        );
        expect(typeError).toBeUndefined();
      });
    });

    it('accepts a genuine JPEG file', async () => {
      render(<FileUploader />);
      const valid = makeValidJpeg('real.jpg');

      selectFiles([valid]);

      await waitFor(() => {
        const alerts = screen.queryAllByRole('alert');
        const typeError = alerts.find((a) =>
          /type|invalid|content|not allowed/i.test(a.textContent || ''),
        );
        expect(typeError).toBeUndefined();
      });
    });
  });

  describe('multiple files in one selection', () => {
    it('accepts valid files and rejects invalid ones in the same selection', async () => {
      render(<FileUploader />);

      const validPng = makeValidPng('good.png');
      const validJpeg = makeValidJpeg('good.jpg');
      const wrongType = new File(['plain text'], 'bad.txt', { type: 'text/plain' });
      const oversized = makeOversizedPng('too-big.png');
      const renamed = makeRenamedTextAsPng('renamed.png');

      selectFiles([validPng, validJpeg, wrongType, oversized, renamed]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        const text = alert.textContent?.toLowerCase() || '';
        // At least one error should be announced for the invalid files.
        expect(text).toMatch(/type|size|invalid|large|not allowed/);
      });

      // The valid files should still be present in the UI (previews / list).
      await waitFor(() => {
        const bodyText = document.body.textContent || '';
        expect(bodyText).toContain('good.png');
        expect(bodyText).toContain('good.jpg');
      });
    });

    it('rejects all files when every file in the selection is invalid', async () => {
      render(<FileUploader />);

      const wrongType = new File(['plain text'], 'bad.txt', { type: 'text/plain' });
      const oversized = makeOversizedPng('too-big.png');

      selectFiles([wrongType, oversized]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert.textContent?.toLowerCase()).toMatch(
          /type|size|invalid|large|not allowed/,
        );
      });
    });

    it('accepts multiple valid files in one selection', async () => {
      render(<FileUploader />);

      const png = makeValidPng('one.png');
      const jpeg = makeValidJpeg('two.jpg');
      const gif = makeValidGif('three.gif');

      selectFiles([png, jpeg, gif]);

      await waitFor(() => {
        const alerts = screen.queryAllByRole('alert');
        const error = alerts.find((a) =>
          /type|size|invalid|large|not allowed/i.test(a.textContent || ''),
        );
        expect(error).toBeUndefined();
      });

      await waitFor(() => {
        const bodyText = document.body.textContent || '';
        expect(bodyText).toContain('one.png');
        expect(bodyText).toContain('two.jpg');
        expect(bodyText).toContain('three.gif');
      });
    });
  });

  describe('screen reader announcements', () => {
    it('announces the error in an element with role="alert"', async () => {
      render(<FileUploader />);
      const oversized = makeOversizedPng('huge.png');

      selectFiles([oversized]);

      await waitFor(() => {
        const alert = screen.getByRole('alert');
        expect(alert).toBeInTheDocument();
        expect(alert.textContent?.trim().length).toBeGreaterThan(0);
      });
    });

    it('announces the error in an aria-live region', async () => {
      render(<FileUploader />);
      const wrongType = new File(['plain text'], 'bad.txt', { type: 'text/plain' });

      selectFiles([wrongType]);

      await waitFor(() => {
        const liveRegions = document.querySelectorAll('[aria-live]');
        expect(liveRegions.length).toBeGreaterThan(0);

        const hasMessage = Array.from(liveRegions).some((region) =>
          /type|image|invalid|not allowed/i.test(region.textContent || ''),
        );
        expect(hasMessage).toBe(true);
      });
    });

    it('clears the error announcement after a subsequent valid selection', async () => {
      render(<FileUploader />);

      const wrongType = new File(['plain text'], 'bad.txt', { type: 'text/plain' });
      selectFiles([wrongType]);

      await waitFor(() => {
        expect(screen.getByRole('alert')).toBeInTheDocument();
      });

      const valid = makeValidPng('good.png');
      selectFiles([valid]);

      await waitFor(() => {
        const alerts = screen.queryAllByRole('alert');
        const error = alerts.find((a) =>
          /type|size|invalid|large|not allowed/i.test(a.textContent || ''),
        );
        expect(error).toBeUndefined();
      });
    });
  });
});