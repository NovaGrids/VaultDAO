import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  formatCompactNumber,
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatPercent,
  formatTime,
  getTextDirection,
  isRTL,
} from '../localeFormatter';

const i18n = vi.hoisted(() => ({ language: 'en' as string | undefined }));
vi.mock('../../i18n', () => ({ default: i18n }));

/** Drop invisible bidi marks and unify spaces, which vary between ICU versions. */
function plain(text: string): string {
  return text.replace(/[\u061c\u200e\u200f]/g, '').replace(/[\u00a0\u202f]/g, ' ');
}

// Built from local parts so results don't depend on the machine's timezone
const DATE = new Date(2024, 0, 15, 14, 5, 9);

beforeEach(() => {
  i18n.language = 'en';
});

describe.each([
  {
    lang: 'en',
    number: '1,234,567.89',
    currency: '€1,234,567.50',
    percent: '25.50%',
    thousands: '1.5K',
    millions: '2.3M',
  },
  {
    lang: 'es',
    number: '1.234.567,89',
    currency: '1.234.567,50 €',
    percent: '25,50 %',
    thousands: '1,5 mil',
    millions: '2,3 M',
  },
  {
    lang: 'pt',
    number: '1.234.567,89',
    currency: '€ 1.234.567,50',
    percent: '25,50%',
    thousands: '1,5 mil',
    millions: '2,3 mi',
  },
  {
    lang: 'ar',
    number: '١٬٢٣٤٬٥٦٧٫٨٩',
    currency: '١٬٢٣٤٬٥٦٧٫٥٠ €',
    percent: '٢٥٫٥٠٪',
    thousands: '١٫٥ ألف',
    millions: '٢٫٣ مليون',
  },
])('number formatting in $lang', ({ lang, number, currency, percent, thousands, millions }) => {
  beforeEach(() => {
    i18n.language = lang;
  });

  it('formats numbers', () => {
    expect(plain(formatNumber(1234567.89))).toBe(number);
  });

  it('formats currency', () => {
    expect(plain(formatCurrency(1234567.5, 'EUR'))).toBe(currency);
  });

  it('formats percentages', () => {
    expect(plain(formatPercent(0.255))).toBe(percent);
  });

  it('formats compact numbers', () => {
    expect(plain(formatCompactNumber(1500))).toBe(thousands);
    expect(plain(formatCompactNumber(2_300_000))).toBe(millions);
  });
});

describe('number formatting options', () => {
  it('passes Intl options through formatNumber', () => {
    expect(formatNumber(1.23456, { maximumFractionDigits: 2 })).toBe('1.23');
  });

  it('defaults to USD and always shows two decimals', () => {
    expect(formatCurrency(5)).toBe('$5.00');
    expect(formatCurrency(-1234.567)).toBe('-$1,234.57');
  });

  it('honours the requested percentage precision', () => {
    expect(formatPercent(0.256, 0)).toBe('26%');
    expect(formatPercent(0.12345, 1)).toBe('12.3%');
    expect(formatPercent(0)).toBe('0.00%');
    expect(formatPercent(-0.05)).toBe('-5.00%');
    expect(formatPercent(1.5)).toBe('150.00%');
  });

  it('only abbreviates compact numbers from 1,000 up', () => {
    expect(formatCompactNumber(0)).toBe('0');
    expect(formatCompactNumber(999)).toBe('999');
    expect(formatCompactNumber(1000)).toBe('1K');
    expect(formatCompactNumber(1_000_000_000)).toBe('1B');
    expect(formatCompactNumber(-1500)).toBe('-1.5K');
  });
});

describe('date formatting', () => {
  it.each([
    ['en', '01/15/2024', 'January 15, 2024', 'Monday, January 15, 2024'],
    ['es', '15/01/2024', '15 de enero de 2024', 'lunes, 15 de enero de 2024'],
    ['pt', '15/01/2024', '15 de janeiro de 2024', 'segunda-feira, 15 de janeiro de 2024'],
  ])('formats short, long and full dates in %s', (lang, short, long, full) => {
    i18n.language = lang;
    expect(formatDate(DATE, 'short')).toBe(short);
    expect(formatDate(DATE)).toBe(long);
    expect(formatDate(DATE, 'full')).toBe(full);
  });

  it('uses Arabic-Indic digits and Arabic text in ar', () => {
    i18n.language = 'ar';
    // The default ar-SA calendar differs between ICU versions, so check the script only
    for (const text of [formatDate(DATE), formatDateTime(DATE), formatTime(DATE)]) {
      expect(text).toMatch(/[\u0660-\u0669]/);
      expect(text).toMatch(/[\u0621-\u064a]/);
      expect(text).not.toMatch(/[0-9A-Za-z]/);
    }
  });

  it('follows the locale clock and can omit seconds', () => {
    expect(plain(formatTime(DATE))).toBe('02:05:09 PM');
    expect(plain(formatTime(DATE, false))).toBe('02:05 PM');
    i18n.language = 'es';
    expect(formatTime(DATE)).toBe('14:05:09');
    expect(formatTime(DATE, false)).toBe('14:05');
  });

  it('formats date and time together', () => {
    const text = plain(formatDateTime(DATE));
    expect(text).toContain('Jan 15, 2024');
    expect(text).toContain('02:05 PM');
  });

  it('accepts ISO strings and timestamps, including the epoch', () => {
    expect(formatDate(DATE.toISOString())).toBe('January 15, 2024');
    expect(formatDate(DATE.getTime())).toBe('January 15, 2024');
    expect(formatDate(0)).toBe(formatDate(new Date(0)));
    expect(formatDate(0)).not.toBe('');
  });

  it.each([
    ['an unparseable string', 'not-a-date'],
    ['an empty string', ''],
    ['NaN', NaN],
    ['an Invalid Date', new Date('nope')],
  ])('returns an empty string instead of throwing for %s', (_label, value) => {
    expect(formatDate(value)).toBe('');
    expect(formatTime(value)).toBe('');
    expect(formatDateTime(value)).toBe('');
  });
});

describe('language handling', () => {
  it.each(['en', 'es', 'pt'])('treats %s as left-to-right', (lang) => {
    i18n.language = lang;
    expect(getTextDirection()).toBe('ltr');
    expect(isRTL()).toBe(false);
  });

  it('treats ar as right-to-left', () => {
    i18n.language = 'ar';
    expect(getTextDirection()).toBe('rtl');
    expect(isRTL()).toBe(true);
  });

  it.each([undefined, 'xx'])('falls back to English, left-to-right for %s', (lang) => {
    i18n.language = lang;
    expect(formatNumber(1234.5)).toBe('1,234.5');
    expect(isRTL()).toBe(false);
  });
});
