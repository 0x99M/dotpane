// The props form's value handling (FR-05.2): form text ↔ prop values, checked with the same
// rules the api applies (propValueIssues).
import { type Manifest, propValueIssues } from '@dotpane/shared';

export type PropDefinition = Manifest['props'][string];

/** The text a field shows for a value. */
export function toFieldText(def: PropDefinition, value: unknown): string {
  if (def.type === 'string[]') return Array.isArray(value) ? value.join('\n') : '';
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : JSON.stringify(value);
}

/** A field's text as a prop value; `{error}` when it can't be one. */
export function fromFieldText(
  name: string,
  def: PropDefinition,
  text: string,
): { value: unknown } | { error: string } {
  let value: unknown;
  switch (def.type) {
    case 'number': {
      if (text.trim() === '') return { error: 'Enter a number' };
      value = Number(text);
      if (!Number.isFinite(value)) return { error: 'Enter a number' };
      break;
    }
    case 'string[]':
      value = text === '' ? [] : text.split('\n');
      break;
    case 'boolean':
      value = text === 'true';
      break;
    default:
      value = text;
  }
  const issue = propValueIssues(name, def, value)[0];
  return issue === undefined ? { value } : { error: issue.message };
}
