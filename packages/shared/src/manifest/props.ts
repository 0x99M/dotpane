// Instance props against the manifest's prop definitions (FR-05.2, OQ-30). Shared by the api
// (PATCH /instances/:id, runtime payload) and the web props form.
import type { Manifest, PropDefinition } from './schema.ts';

/** Bounds on a stored value; the same bounds the manifest puts on a prop's `default`. */
export const PROP_VALUE_LIMITS = { maxStringLength: 1000, maxListItems: 50 } as const;

export interface PropIssue {
  /** `props.<name>` or, for a list item, `props.<name>.<index>`. */
  path: string;
  message: string;
}

type PropsOf = Pick<Manifest, 'props'>;

function stringError(value: unknown): string | null {
  if (typeof value !== 'string') return 'must be a string';
  return value.length > PROP_VALUE_LIMITS.maxStringLength
    ? `must be at most ${String(PROP_VALUE_LIMITS.maxStringLength)} characters`
    : null;
}

/** Problems with one value for one definition (empty when valid). */
export function propValueIssues(name: string, def: PropDefinition, value: unknown): PropIssue[] {
  const path = `props.${name}`;
  const issue = (message: string): PropIssue[] => [{ path, message }];
  switch (def.type) {
    case 'string': {
      const error = stringError(value);
      return error === null ? [] : issue(error);
    }
    case 'boolean':
      return typeof value === 'boolean' ? [] : issue('must be true or false');
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) return issue('must be a number');
      if (def.min !== undefined && value < def.min)
        return issue(`must be at least ${String(def.min)}`);
      if (def.max !== undefined && value > def.max)
        return issue(`must be at most ${String(def.max)}`);
      return [];
    case 'select':
      return typeof value === 'string' && def.options.includes(value)
        ? []
        : issue(`must be one of: ${def.options.join(', ')}`);
    case 'string[]': {
      if (!Array.isArray(value)) return issue('must be a list of strings');
      if (value.length > PROP_VALUE_LIMITS.maxListItems)
        return issue(`must have at most ${String(PROP_VALUE_LIMITS.maxListItems)} items`);
      return value.flatMap((item: unknown, i) => {
        const error = stringError(item);
        return error === null ? [] : [{ path: `${path}.${String(i)}`, message: error }];
      });
    }
  }
}

/**
 * Validates a full props object for PATCH /instances/:id. Unknown names are rejected; missing
 * ones are fine (they take their defaults at runtime).
 */
/**
 * LR-68: a placed pane's settings, all together, as JSON. Each value is checked alone, so without
 * this 30 list settings of 50 long items made 1.5 MB for one placed pane, loaded with its canvas.
 */
export const PROPS_MAX_BYTES = 32 * 1024;

export function validateProps(manifest: PropsOf, props: Readonly<Record<string, unknown>>) {
  const issues: PropIssue[] = [];
  const bytes = new TextEncoder().encode(JSON.stringify(props)).length;
  if (bytes > PROPS_MAX_BYTES)
    issues.push({
      path: 'props',
      message: `settings are ${String(bytes)} bytes together; the most is ${String(PROPS_MAX_BYTES)}`,
    });
  for (const [name, value] of Object.entries(props)) {
    // Own keys only: a prop called "constructor" must not resolve to Object.prototype's.
    const def = Object.hasOwn(manifest.props, name) ? manifest.props[name] : undefined;
    if (def === undefined) issues.push({ path: `props.${name}`, message: 'unknown prop' });
    else issues.push(...propValueIssues(name, def, value));
  }
  return issues;
}

/**
 * OQ-30: the props a pane runs with. For each prop the manifest declares: the stored value if it
 * is valid for the current definition, else the default, else nothing. Stored props the manifest
 * no longer declares are dropped; the stored row itself is left alone.
 */
export function effectiveProps(
  manifest: PropsOf,
  stored: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [name, def] of Object.entries(manifest.props)) {
    const value = Object.hasOwn(stored, name) ? stored[name] : undefined;
    if (value !== undefined && propValueIssues(name, def, value).length === 0) out[name] = value;
    else if (def.default !== undefined) out[name] = def.default;
  }
  return out;
}
