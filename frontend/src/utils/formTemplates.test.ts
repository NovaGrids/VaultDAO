import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  getBuiltInTemplates,
  getCustomTemplates,
  saveCustomTemplate,
  deleteCustomTemplate,
  getAllTemplates,
  getTemplateById,
  exportTemplateAsJSON,
  importTemplateFromJSON,
} from './formTemplates';
import type { FormTemplate } from '../types/form';

const CUSTOM_TEMPLATE_KEY = 'formBuilderCustomTemplates';

const makeTemplate = (overrides: Partial<FormTemplate> = {}): FormTemplate => ({
  id: 'custom-1',
  name: 'Custom Template',
  description: 'A custom template',
  category: 'custom',
  fields: [],
  ...overrides,
});

describe('formTemplates', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  describe('getBuiltInTemplates', () => {
    it('returns the three built-in templates', () => {
      const templates = getBuiltInTemplates();

      expect(templates).toHaveLength(3);
      expect(templates.map((t) => t.id)).toEqual([
        'contact-form',
        'survey-form',
        'registration-form',
      ]);
    });

    it('returns templates with fields defined', () => {
      const templates = getBuiltInTemplates();

      templates.forEach((template) => {
        expect(Array.isArray(template.fields)).toBe(true);
        expect(template.fields.length).toBeGreaterThan(0);
      });
    });
  });

  describe('getCustomTemplates', () => {
    it('returns an empty array when nothing is stored', () => {
      expect(getCustomTemplates()).toEqual([]);
    });

    it('reads custom templates from localStorage', () => {
      const templates = [makeTemplate({ id: 'custom-a' }), makeTemplate({ id: 'custom-b' })];
      localStorage.setItem(CUSTOM_TEMPLATE_KEY, JSON.stringify(templates));

      expect(getCustomTemplates()).toEqual(templates);
    });

    it('returns an empty array on malformed JSON', () => {
      localStorage.setItem(CUSTOM_TEMPLATE_KEY, '{not valid json');

      expect(getCustomTemplates()).toEqual([]);
    });

    it('returns an empty array when stored value is not an array', () => {
      localStorage.setItem(CUSTOM_TEMPLATE_KEY, JSON.stringify({ id: 'not-an-array' }));

      expect(getCustomTemplates()).toEqual([]);
    });
  });

  describe('saveCustomTemplate', () => {
    it('adds a new custom template', () => {
      const template = makeTemplate({ id: 'custom-new', name: 'New Template' });

      saveCustomTemplate(template);

      const stored = getCustomTemplates();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toEqual(template);
    });

    it('updates an existing custom template by id without duplicating', () => {
      const original = makeTemplate({ id: 'custom-1', name: 'Original' });
      saveCustomTemplate(original);

      const updated = makeTemplate({ id: 'custom-1', name: 'Updated' });
      saveCustomTemplate(updated);

      const stored = getCustomTemplates();
      expect(stored).toHaveLength(1);
      expect(stored[0].name).toBe('Updated');
    });

    it('keeps other custom templates intact when updating one', () => {
      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One' }));
      saveCustomTemplate(makeTemplate({ id: 'custom-2', name: 'Two' }));

      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One Updated' }));

      const stored = getCustomTemplates();
      expect(stored).toHaveLength(2);
      expect(stored.find((t) => t.id === 'custom-1')?.name).toBe('One Updated');
      expect(stored.find((t) => t.id === 'custom-2')?.name).toBe('Two');
    });

    it('does not mutate or overwrite built-in templates when saving a custom template', () => {
      const builtInsBefore = JSON.parse(JSON.stringify(getBuiltInTemplates()));

      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'Custom' }));

      expect(getBuiltInTemplates()).toEqual(builtInsBefore);
    });

    it('does not overwrite a built-in template when a custom template uses a colliding id', () => {
      const builtInsBefore = JSON.parse(JSON.stringify(getBuiltInTemplates()));
      const builtInId = builtInsBefore[0].id;

      saveCustomTemplate(makeTemplate({ id: builtInId, name: 'Impostor' }));

      // Built-ins remain untouched
      expect(getBuiltInTemplates()).toEqual(builtInsBefore);
      expect(getTemplateById(builtInId)?.name).toBe(builtInsBefore[0].name);

      // The custom template is stored separately
      const custom = getCustomTemplates();
      expect(custom).toHaveLength(1);
      expect(custom[0].id).toBe(builtInId);
      expect(custom[0].name).toBe('Impostor');
    });
  });

  describe('deleteCustomTemplate', () => {
    it('removes only the targeted custom template', () => {
      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One' }));
      saveCustomTemplate(makeTemplate({ id: 'custom-2', name: 'Two' }));

      deleteCustomTemplate('custom-1');

      const stored = getCustomTemplates();
      expect(stored).toHaveLength(1);
      expect(stored[0].id).toBe('custom-2');
    });

    it('is a no-op when the id does not exist', () => {
      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One' }));

      deleteCustomTemplate('does-not-exist');

      expect(getCustomTemplates()).toHaveLength(1);
    });

    it('does not remove built-in templates when deleting a custom template', () => {
      const builtInsBefore = JSON.parse(JSON.stringify(getBuiltInTemplates()));
      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One' }));

      deleteCustomTemplate('custom-1');

      expect(getBuiltInTemplates()).toEqual(builtInsBefore);
    });

    it('does not remove built-in templates when deleting with a built-in id', () => {
      const builtInsBefore = JSON.parse(JSON.stringify(getBuiltInTemplates()));
      const builtInId = builtInsBefore[0].id;

      saveCustomTemplate(makeTemplate({ id: builtInId, name: 'Impostor' }));
      deleteCustomTemplate(builtInId);

      expect(getBuiltInTemplates()).toEqual(builtInsBefore);
      expect(getTemplateById(builtInId)).toBeDefined();
      expect(getCustomTemplates()).toEqual([]);
    });
  });

  describe('getAllTemplates', () => {
    it('returns built-ins when there are no custom templates', () => {
      const all = getAllTemplates();

      expect(all).toHaveLength(3);
      expect(all.map((t) => t.id)).toEqual(getBuiltInTemplates().map((t) => t.id));
    });

    it('returns built-ins plus custom templates', () => {
      saveCustomTemplate(makeTemplate({ id: 'custom-1', name: 'One' }));
      saveCustomTemplate(makeTemplate({ id: 'custom-2', name: 'Two' }));

      const all = getAllTemplates();
      const builtIns = getBuiltInTemplates();

      expect(all).toHaveLength(builtIns.length + 2);
      builtIns.forEach((builtIn) => {
        expect(all.find((t) => t.id === builtIn.id)).toEqual(builtIn);
      });
      expect(all.find((t) => t.id === 'custom-1')?.name).toBe('One');
      expect(all.find((t) => t.id === 'custom-2')?.name).toBe('Two');
    });
  });

  describe('getTemplateById', () => {
    it('finds a built-in template by id', () => {
      const builtIn = getBuiltInTemplates()[0];

      expect(getTemplateById(builtIn.id)).toEqual(builtIn);
    });

    it('finds a custom template by id', () => {
      const custom = makeTemplate({ id: 'custom-1', name: 'One' });
      saveCustomTemplate(custom);

      expect(getTemplateById('custom-1')).toEqual(custom);
    });

    it('returns undefined for an unknown id', () => {
      expect(getTemplateById('unknown-id')).toBeUndefined();
    });
  });

  describe('exportTemplateAsJSON / importTemplateFromJSON', () => {
    it('round-trips a template through export and import', () => {
      const template = makeTemplate({
        id: 'custom-roundtrip',
        name: 'Round Trip',
        description: 'Exported and imported',
        fields: [
          {
            id: 'field-1',
            type: 'text',
            label: 'Name',
            name: 'name',
            required: true,
          } as any,
        ],
      });

      const json = exportTemplateAsJSON(template);
      expect(typeof json).toBe('string');

      const imported = importTemplateFromJSON(json);
      expect(imported).toEqual(template);
    });

    it('returns null for invalid JSON', () => {
      expect(importTemplateFromJSON('{invalid json')).toBeNull();
    });

    it('returns null for JSON that is not a valid template', () => {
      expect(importTemplateFromJSON(JSON.stringify({ foo: 'bar' }))).toBeNull();
    });

    it('returns null for empty input', () => {
      expect(importTemplateFromJSON('')).toBeNull();
    });
  });
});