/**
 * Search utilities: fuzzy search (Fuse.js), highlight, export, localStorage for history/saved searches.
 */
import Fuse from "fuse.js";
import type { FilterValue } from "../components/SearchFilters";

const SEARCH_HISTORY_KEY = "vaultdao_search_history";
const SAVED_SEARCHES_KEY = "vaultdao_saved_searches";
const MAX_HISTORY = 20;
const MAX_SAVED = 50;

export interface SavedSearch {
  id: string;
  name: string;
  query: string;
  filters: Record<string, unknown>;
  createdAt: string;
}

export interface FilterCondition {
  field: string;
  type: "text" | "number_range" | "date_range" | "select" | "multi_select";
  value: unknown;
  label?: string;
}

/** Get search history from localStorage */
export function getSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as string[];
    return Array.isArray(arr) ? arr.slice(0, MAX_HISTORY) : [];
  } catch {
    return [];
  }
}

/** Add query to history (prepend, dedupe, trim) */
export function addToSearchHistory(query: string): void {
  if (!query?.trim()) return;
  const trimmed = query.trim();
  const prev = getSearchHistory().filter((q) => q !== trimmed);
  const next = [trimmed, ...prev].slice(0, MAX_HISTORY);
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(next));
  } catch {
    // ignore quota
  }
}

/** Get saved searches from localStorage */
export function getSavedSearches(): SavedSearch[] {
  try {
    const raw = localStorage.getItem(SAVED_SEARCHES_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw) as SavedSearch[];
    return Array.isArray(arr) ? arr.slice(0, MAX_SAVED) : [];
  } catch {
    return [];
  }
}

/** Save a new saved search */
export function saveSearch(
  name: string,
  query: string,
  filters: Record<string, unknown>,
): SavedSearch {
  const list = getSavedSearches();
  const item: SavedSearch = {
    id: `saved-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    name: name.trim() || "Unnamed search",
    query: query.trim(),
    filters: { ...filters },
    createdAt: new Date().toISOString(),
  };
  list.unshift(item);
  const next = list.slice(0, MAX_SAVED);
  try {
    localStorage.setItem(SAVED_SEARCHES_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return item;
}

/** Delete a saved search by id */
export function deleteSavedSearch(id: string): void {
  const list = getSavedSearches().filter((s) => s.id !== id);
  try {
    localStorage.setItem(SAVED_SEARCHES_KEY, JSON.stringify(list));
  } catch {
    // ignore
  }
}

/** Fuzzy search over a list of objects with given keys */
export function fuzzySearch<T>(
  items: T[],
  query: string,
  keys: (keyof T)[],
  options?: { threshold?: number; limit?: number },
): T[] {
  if (!items.length) return [];
  const q = (query || "").trim();
  if (!q) return items;

  const fuse = new Fuse(items, {
    keys: keys as string[],
    threshold: options?.threshold ?? 0.4,
    includeScore: true,
  });
  const results = fuse.search(q);
  const limit = options?.limit ?? 100;
  return results.slice(0, limit).map((r: { item: T }) => r.item);
}

/** Highlight search terms in text (case-insensitive, escape HTML, bold match) */
export function highlightMatch(
  text: string,
  query: string,
  highlightClass = "font-bold text-white",
): string {
  if (!query?.trim() || !text) return escapeHtml(String(text));
  const escaped = escapeHtml(String(text));
  const terms = query.trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return escaped;

  let out = escaped;
  for (const term of terms) {
    const re = new RegExp(`(${escapeRegex(term)})`, "gi");
    out = out.replace(re, `<mark class="${highlightClass}">$1</mark>`);
  }
  return out;
}

function escapeHtml(s: string): string {
  const el = document.createElement("div");
  el.textContent = s;
  return el.innerHTML;
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

import { toCsvFromArrays } from "./csv";

/** Export search results to CSV (array of objects) */
export function exportSearchResultsToCsv<T extends Record<string, unknown>>(
  rows: T[],
  filename = "search-results.csv",
): void {
  if (rows.length === 0) {
    return;
  }
  const keys = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
  const csv = toCsvFromArrays([keys, ...rows.map((row) => keys.map((k) => row[k]))], "\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** Apply filter values to a list of objects. Item must have the field keys. */
export function applyFilters<T extends Record<string, unknown>>(
  items: T[],
  filterValues: Array<{
    field: string;
    type: string;
    text?: string;
    numberMin?: number;
    numberMax?: number;
    dateFrom?: string;
    dateTo?: string;
    select?: string;
    multiSelect?: string[];
  }>,
  fieldKeys: Set<string>,
): T[] {
  if (!filterValues.length) return items;
  return items.filter((item) => {
    for (const f of filterValues) {
      if (!fieldKeys.has(f.field)) continue;
      const raw = item[f.field];
      if (f.type === "text" && f.text != null && f.text.trim() !== "") {
        const str = raw == null ? "" : String(raw).toLowerCase();
        if (!str.includes(f.text.trim().toLowerCase())) return false;
      }
      if (f.type === "number_range") {
        const n = typeof raw === "number" ? raw : Number(raw);
        if (Number.isFinite(f.numberMin) && n < f.numberMin!) return false;
        if (Number.isFinite(f.numberMax) && n > f.numberMax!) return false;
      }
      if (f.type === "date_range") {
        const d = raw == null ? "" : String(raw).slice(0, 10);
        if (f.dateFrom && d < f.dateFrom) return false;
        if (f.dateTo && d > f.dateTo) return false;
      }
      if (f.type === "select" && f.select != null) {
        if (String(raw) !== f.select) return false;
      }
      if (f.type === "multi_select" && f.multiSelect?.length) {
        const v = String(raw);
        if (!f.multiSelect.includes(v)) return false;
      }
    }
    return true;
  });
}

/** Build suggestions: recent history + saved search names/queries, filtered by current input */
export function getSearchSuggestions(
  input: string,
  history: string[],
  saved: SavedSearch[],
  maxSuggestions = 8,
): { type: "history" | "saved"; text: string; name?: string }[] {
  const q = (input || "").trim().toLowerCase();
  const out: { type: "history" | "saved"; text: string; name?: string }[] = [];

  for (const h of history) {
    if (h.toLowerCase().includes(q) && h !== q) {
      out.push({ type: "history", text: h });
      if (out.length >= maxSuggestions) return out;
    }
  }
  for (const s of saved) {
    const matchName = s.name.toLowerCase().includes(q);
    const matchQuery = s.query.toLowerCase().includes(q);
    if ((matchName || matchQuery) && out.every((o) => o.text !== s.query)) {
      out.push({ type: "saved", text: s.query, name: s.name });
      if (out.length >= maxSuggestions) return out;
    }
  }
  return out;
}

/** Path segments that would let a URL key reach Object.prototype. */
const UNSAFE_PATH_KEYS = new Set(["__proto__", "prototype", "constructor"]);

/** True for a non-null, non-array, non-Date object whose keys can be walked. */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Date)
  );
}

/**
 * Serialize a filter object to URLSearchParams.
 * Handles strings, numbers, booleans, and arrays of strings.
 * Nested objects like dateRange and amountRange are flattened with dots.
 */
export function filtersToSearchParams(filters: object): URLSearchParams {
  const params = new URLSearchParams();

  const flatten = (obj: Record<string, unknown>, prefix = "") => {
    for (const [key, value] of Object.entries(obj)) {
      const fullKey = prefix ? `${prefix}.${key}` : key;

      if (value == null || value === "") continue;

      if (Array.isArray(value)) {
        value.forEach((v: unknown) => {
          if (v != null && v !== "") {
            params.append(fullKey, String(v));
          }
        });
      } else if (isPlainObject(value)) {
        flatten(value, fullKey);
      } else {
        params.set(fullKey, String(value));
      }
    }
  };

  flatten(filters as Record<string, unknown>);
  return params;
}

/**
 * Deserialize URLSearchParams back into a filter object based on a default template.
 * The URL is untrusted input: each value is coerced to the type of its default
 * and keys are only created as nested objects along the given path.
 */
export function searchParamsToFilters<T extends object>(
  params: URLSearchParams,
  defaults: T,
): T {
  const result = JSON.parse(JSON.stringify(defaults)) as T;

  const setPath = (
    obj: Record<string, unknown>,
    path: string[],
    value: string[],
  ) => {
    if (path.some((part) => UNSAFE_PATH_KEYS.has(part))) return;
    let current = obj;
    for (let i = 0; i < path.length - 1; i++) {
      const part = path[i];
      if (!(part in current)) {
        current[part] = {};
      }
      const next = current[part];
      // A URL key cannot descend through a non-object default (e.g. "search.x").
      if (!isPlainObject(next)) return;
      current = next;
    }

    const lastPart = path[path.length - 1];
    const defaultValue = current[lastPart];

    if (Array.isArray(defaultValue)) {
      current[lastPart] = value;
    } else if (typeof defaultValue === "number") {
      const n = Number(value[0]);
      current[lastPart] = isNaN(n) ? defaultValue : n;
    } else if (typeof defaultValue === "boolean") {
      current[lastPart] = value[0] === "true";
    } else {
      current[lastPart] = value[0];
    }
  };

  // Group keys to handle arrays correctly (URLSearchParams.forEach doesn't give all values at once easily)
  const keys = Array.from(new Set(Array.from(params.keys())));
  for (const key of keys) {
    const values = params.getAll(key);
    if (values.length > 0) {
      setPath(result as Record<string, unknown>, key.split("."), values);
    }
  }

  return result;
}

/** A value stored in a flat filter record (and so in the URL). */
export type FilterRecordValue = string | number | string[];

/** Flat filter record used for URL sync, e.g. `{ "amount.min": 5 }`. */
export type FilterRecord = Record<string, FilterRecordValue>;

/**
 * Specifically convert AdvancedSearch FilterValue[] to a flat object for URL sync.
 */
export function filterValuesToRecord(values: FilterValue[]): FilterRecord {
  const obj: FilterRecord = {};
  values.forEach((f) => {
    if (f.type === "text" && f.text != null && f.text !== "")
      obj[f.field] = f.text;
    if (f.type === "number_range") {
      if (f.numberMin != null) obj[`${f.field}.min`] = f.numberMin;
      if (f.numberMax != null) obj[`${f.field}.max`] = f.numberMax;
    }
    if (f.type === "date_range") {
      if (f.dateFrom) obj[`${f.field}.from`] = f.dateFrom;
      if (f.dateTo) obj[`${f.field}.to`] = f.dateTo;
    }
    if (f.type === "select" && f.select != null && f.select !== "")
      obj[f.field] = f.select;
    if (f.type === "multi_select" && f.multiSelect?.length)
      obj[f.field] = f.multiSelect;
  });
  return obj;
}

/**
 * Reconstruct FilterValue[] from a flat object given the base field configs.
 * The record usually comes from the URL, so values are treated as unknown and
 * coerced to strings/numbers rather than trusted.
 */
export function recordToFilterValues(
  record: Record<string, unknown>,
  fields: Array<{ key: string; type: string }>,
): FilterValue[] {
  const result: FilterValue[] = [];
  fields.forEach((f) => {
    const key = f.key;
    const type = f.type;

    if (type === "text" && record[key]) {
      result.push({ field: key, type: "text", text: String(record[key]) });
    } else if (type === "number_range") {
      const min = record[`${key}.min`];
      const max = record[`${key}.max`];
      if (min != null || max != null) {
        result.push({
          field: key,
          type: "number_range",
          numberMin: min != null ? Number(min) : undefined,
          numberMax: max != null ? Number(max) : undefined,
        });
      }
    } else if (type === "date_range") {
      const from = record[`${key}.from`];
      const to = record[`${key}.to`];
      if (from || to) {
        result.push({
          field: key,
          type: "date_range",
          dateFrom: from ? String(from) : undefined,
          dateTo: to ? String(to) : undefined,
        });
      }
    } else if (type === "select" && record[key]) {
      result.push({ field: key, type: "select", select: String(record[key]) });
    } else if (type === "multi_select" && record[key]) {
      const val = record[key];
      result.push({
        field: key,
        type: "multi_select",
        multiSelect: Array.isArray(val) ? val.map(String) : [String(val)],
      });
    }
  });
  return result;
}
