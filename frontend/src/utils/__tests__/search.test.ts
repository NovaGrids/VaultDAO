import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  exportSearchResultsToCsv,
  fuzzySearch,
  highlightMatch,
} from '../search';

describe('fuzzySearch', () => {
  it('matches items by the requested keys and respects the limit', () => {
    const items = [
      { title: 'Treasury proposal', memo: 'Monthly funding' },
      { title: 'Governance vote', memo: 'Treasury allocation' },
      { title: 'Unrelated item', memo: 'No match' },
    ];

    expect(fuzzySearch(items, 'treasury', ['title', 'memo'], { limit: 1 }))
      .toEqual([items[0]]);
  });

  it('returns all items for an empty query', () => {
    const items = [{ title: 'One' }, { title: 'Two' }];

    expect(fuzzySearch(items, '  ', ['title'])).toEqual(items);
  });
});

describe('highlightMatch', () => {
  it('escapes HTML before inserting highlight marks', () => {
    const result = highlightMatch('<script>alert("xss")</script>', 'script');

    expect(result).not.toContain('<script');
    expect(result).not.toContain('alert("xss")</script>');
    expect(result).toContain('<mark');
    expect(result).toContain('&lt;');
    expect(result).toContain('&gt;');
  });

  it('returns escaped text with no highlight when the query is empty', () => {
    expect(highlightMatch('<img src=x onerror=alert(1)>', ''))
      .toBe('&lt;img src=x onerror=alert(1)&gt;');
  });
});

describe('exportSearchResultsToCsv', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('downloads formula-safe CSV with escaped comma values', async () => {
    const createdBlobs: Blob[] = [];
    const createObjectURL = vi.fn((blob: Blob) => {
      createdBlobs.push(blob);
      return 'blob:search-results';
    });
    const revokeObjectURL = vi.fn();
    vi.spyOn(URL, 'createObjectURL').mockImplementation(createObjectURL);
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(revokeObjectURL);
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    exportSearchResultsToCsv([
      { title: '=SUM(A1:A2)', memo: 'funds, approved' },
    ], 'proposals.csv');

    expect(click).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:search-results');

    const blob = createdBlobs[0];
    expect(blob.type).toBe('text/csv;charset=utf-8');

    const csv = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(blob);
    });

    expect(csv).toBe("title,memo\n'=SUM(A1:A2),\"funds, approved\"");
  });
});
