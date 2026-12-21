import { describe, expect, it } from 'vitest';
import { sanitizeHTML, validateManifest } from '../widgetHelpers';

describe('sanitizeHTML', () => {
  it.each([
    ['script elements', '<script>alert("xss")</script>'],
    ['event-handler attributes', '<img src="x" onerror="alert(1)">'],
    ['javascript URLs', '<a href="javascript:alert(1)">open</a>'],
    ['SVG payloads', '<svg onload="alert(1)"><script>alert(1)</script></svg>'],
  ])('returns %s as inert text', (_attack, html) => {
    const sanitized = sanitizeHTML(html);
    const parsed = new DOMParser().parseFromString(sanitized, 'text/html');

    expect(parsed.body.children).toHaveLength(0);
    expect(parsed.body.textContent).toBe(html);
  });
});

describe('validateManifest', () => {
  const validManifest = {
    metadata: {
      id: 'test-widget',
      name: 'Test Widget',
      version: '1.0.0',
      author: 'Test Author',
    },
    permissions: {
      network: true,
      wallet: false,
    },
    entryPoint: 'https://example.com/widget.html',
  };

  it('accepts a well-formed manifest with known boolean permissions', () => {
    expect(validateManifest(validManifest)).toBe(true);
  });

  it('rejects unknown permissions', () => {
    expect(validateManifest({
      ...validManifest,
      permissions: { clipboard: true },
    })).toBe(false);
  });

  it.each([
    ['null', null],
    ['an array', []],
    ['a string', 'manifest'],
    ['missing metadata', { permissions: {}, entryPoint: 'widget.html' }],
    ['metadata with the wrong type', { ...validManifest, metadata: [] }],
    ['metadata with a non-string id', {
      ...validManifest,
      metadata: { ...validManifest.metadata, id: 42 },
    }],
    ['permissions with the wrong type', { ...validManifest, permissions: [] }],
    ['a non-boolean permission', {
      ...validManifest,
      permissions: { network: 'yes' },
    }],
    ['a missing entry point', { ...validManifest, entryPoint: '' }],
  ])('rejects malformed manifests (%s)', (_description, manifest) => {
    expect(validateManifest(manifest)).toBe(false);
  });
});
