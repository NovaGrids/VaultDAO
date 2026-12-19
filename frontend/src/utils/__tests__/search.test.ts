import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { exportSearchResultsToCsv, fuzzySearch, highlightMatch } from '../search';

function readBlob(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
}

describe('fuzzySearch', () => {
  const items = [
    { id: 1, title: 'Stellar wallet', tags: 'xlm' },
    { id: 2, title: 'Bitcoin wallet', tags: 'btc' },
    { id: 3, title: 'Vault dashboard', tags: 'ui' },
  ];

  it('returns the original items for an empty query or empty list', () => {
    expect(fuzzySearch(items, '', ['title'])).toEqual(items);
    expect(fuzzySearch(items, '   ', ['title'])).toEqual(items);
    expect(fuzzySearch([], 'wallet', ['title'])).toEqual([]);
  });

  it('finds fuzzy matches across the requested keys', () => {
    expect(fuzzySearch(items, 'stellr', ['title'], { threshold: 0.4 })[0]).toEqual(items[0]);
    expect(fuzzySearch(items, 'dashbord', ['title'], { threshold: 0.4 })[0]).toEqual(items[2]);
    expect(fuzzySearch(items, 'zzzzzz', ['title'])).toEqual([]);
  });

  it('honours the result limit', () => {
    expect(fuzzySearch(items, 'wallet', ['title'], { limit: 1 })).toHaveLength(1);
  });
});

describe('highlightMatch', () => {
  it('escapes text when there is nothing to highlight', () => {
    expect(highlightMatch('<b>hi</b>', '')).toBe('&lt;b&gt;hi&lt;/b&gt;');
    expect(highlightMatch('', 'term')).toBe('');
  });

  it('wraps case-insensitive matches in a mark tag', () => {
    expect(highlightMatch('Stellar Vault', 'stellar')).toBe(
      '<mark class="font-bold text-white">Stellar</mark> Vault',
    );
  });

  it('escapes HTML in the source text', () => {
    const out = highlightMatch('<img src=x onerror=alert(1)>', 'img');
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;<mark class="font-bold text-white">img</mark>');
    expect(out).toContain('onerror=alert(1)&gt;');
  });

  it('never treats query terms as raw HTML', () => {
    const out = highlightMatch('<script>alert(1)</script>', 'script');
    expect(out).not.toMatch(/<script/i);
    expect(out.match(/<mark/g)).toHaveLength(2);
    expect(out).toContain('&lt;');
  });

  it('does not highlight inside HTML entities', () => {
    expect(highlightMatch('A & B', 'amp')).toBe('A &amp; B');
    expect(highlightMatch('x < y', 'lt')).toBe('x &lt; y');
  });

  it('does not re-match markup it generated for an earlier term', () => {
    const out = highlightMatch('mark', 'mark mark');
    expect(out).toBe('<mark class="font-bold text-white">mark</mark>');
    expect(out.match(/<mark/g)).toHaveLength(1);
  });

  it('escapes the highlightClass attribute value', () => {
    const out = highlightMatch('x', 'x', 'x" onmouseover="alert(1)');
    expect(out).not.toContain('onmouseover="');
    expect(out).toContain('&quot;');
    expect(out.match(/<mark class="[^"]*">/g)).toHaveLength(1);
  });

  it('handles regex metacharacters in the query', () => {
    expect(highlightMatch('a+b (c) [d]', 'a+b')).toBe(
      '<mark class="font-bold text-white">a+b</mark> (c) [d]',
    );
  });

  it('escapes every segment exactly once when several terms match', () => {
    expect(highlightMatch('alpha & beta', 'alpha beta')).toBe(
      '<mark class="font-bold text-white">alpha</mark> &amp; <mark class="font-bold text-white">beta</mark>',
    );
  });
});

describe('exportSearchResultsToCsv', () => {
  let createObjectURL: ReturnType<typeof vi.fn>;
  let revokeObjectURL: ReturnType<typeof vi.fn>;
  let clicked: HTMLAnchorElement[];
  let clickSpy: ReturnType<typeof vi.spyOn>;
  const createDescriptor = Object.getOwnPropertyDescriptor(URL, 'createObjectURL');
  const revokeDescriptor = Object.getOwnPropertyDescriptor(URL, 'revokeObjectURL');

  beforeEach(() => {
    createObjectURL = vi.fn(() => 'blob:search-results');
    revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      writable: true,
      value: createObjectURL,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      configurable: true,
      writable: true,
      value: revokeObjectURL,
    });
    clicked = [];
    clickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(function (this: HTMLAnchorElement) {
        clicked.push(this);
      });
  });

  afterEach(() => {
    clickSpy.mockRestore();
    if (createDescriptor) {
      Object.defineProperty(URL, 'createObjectURL', createDescriptor);
    } else {
      delete (URL as unknown as Record<string, unknown>).createObjectURL;
    }
    if (revokeDescriptor) {
      Object.defineProperty(URL, 'revokeObjectURL', revokeDescriptor);
    } else {
      delete (URL as unknown as Record<string, unknown>).revokeObjectURL;
    }
  });

  it('neutralizes every formula trigger in cells and headers', async () => {
    const rows = [
      {
        title: '=SUM(A1:A2)',
        memo: "=cmd|' /C calc'!A0",
        note: 'plain',
      },
      {
        title: 'Hello, "world"',
        memo: '+1+1',
        note: 'line1\nline2',
        extra: '@SUM(A1)',
      },
    ];

    exportSearchResultsToCsv(rows, 'results.csv');

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('text/csv;charset=utf-8');

    const csv = await readBlob(blob);
    const lines = csv.split('\n');
    expect(lines[0]).toBe('title,memo,note,extra');
    expect(csv).toContain("'=SUM(A1:A2)");
    expect(csv).toContain("'=cmd|' /C calc'!A0");
    expect(csv).toContain('"Hello, ""world"""');
    expect(csv).toContain("'+1+1");
    expect(csv).toContain('"line1\nline2"');
    expect(csv).toContain("'@SUM(A1)");

    expect(clicked[0].download).toBe('results.csv');
    expect(clicked[0].href).toContain('blob:search-results');
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:search-results');
  });

  it.each([
    ['-1+1', "memo\n'-1+1"],
    ['\tcmd', "memo\n'\tcmd"],
    ['\r=1', "memo\n\"'\r=1\""],
  ])('neutralizes the %j formula trigger in exported cells', async (payload, expected) => {
    exportSearchResultsToCsv([{ memo: payload }], 'trigger.csv');
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    const csv = await readBlob(blob);
    expect(csv).toBe(expected);
  });

  it('neutralizes a formula in the header row as well', async () => {
    exportSearchResultsToCsv([{ '=evil': 'x', safe: 'y' }], 'formula.csv');
    const blob = createObjectURL.mock.calls[0][0] as Blob;
    const csv = await readBlob(blob);
    expect(csv.startsWith("'=evil,safe\n")).toBe(true);
  });

  it('uses the default filename and skips empty exports', () => {
    exportSearchResultsToCsv([{ a: 1 }]);
    expect(clicked[0].download).toBe('search-results.csv');

    createObjectURL.mockClear();
    exportSearchResultsToCsv([]);
    expect(createObjectURL).not.toHaveBeenCalled();
  });
});
