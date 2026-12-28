// ManifestSchema (TDD §7). Every rule is listed in TEST-PLAN TC-PN-010.
import * as z from 'zod';

import { MANIFEST, PANE, PROP_NAME_RE, SECRET_NAME_RE } from '../constants.ts';
import { HOST_PATTERN_MESSAGES, type HostPatternOptions, hostPatternError } from '../hosts.ts';

export interface ManifestSchemaOptions {
  /** OQ-56: the api injects a public-suffix check (tldts); shared stays dependency-free. */
  isPublicSuffix?: (domain: string) => boolean;
}

const Dimension = z.int().min(1);
const Size = z.tuple([Dimension, Dimension]);
const Label = z.string().trim().min(1).max(MANIFEST.maxLabelLength);

function hostPattern(options: HostPatternOptions) {
  return z.string().superRefine((value, ctx) => {
    const error = hostPatternError(value, options);
    if (error !== null) ctx.addIssue({ code: 'custom', message: HOST_PATTERN_MESSAGES[error] });
  });
}

function unique(label: string) {
  return (values: readonly unknown[], ctx: z.RefinementCtx) => {
    const seen = new Set<unknown>();
    values.forEach((v, i) => {
      if (seen.has(v)) ctx.addIssue({ code: 'custom', path: [i], message: `duplicate ${label}` });
      seen.add(v);
    });
  };
}

export const SizeSchema = z
  .strictObject({
    default: Size,
    min: Size.optional(),
    max: Size.optional(),
    /**
     * FR-23.1 (OQ-157): the size of the pane's extended view, in cells. Left out, the pane has
     * none. At least `default` each way and larger one way, within the same limits as `max`
     * (it is not held to `max`, which is how far a user may stretch the pane on the grid).
     */
    extended: Size.optional(),
  })
  .superRefine((size, ctx) => {
    const min = size.min ?? [1, 1];
    const max = size.max ?? [MANIFEST.maxWidth, MANIFEST.maxHeight];
    if (max[0] > MANIFEST.maxWidth) {
      ctx.addIssue({
        code: 'custom',
        path: ['max', 0],
        message: `max width must be ≤ ${MANIFEST.maxWidth}`,
      });
    }
    if (max[1] > MANIFEST.maxHeight) {
      ctx.addIssue({
        code: 'custom',
        path: ['max', 1],
        message: `max height must be ≤ ${MANIFEST.maxHeight}`,
      });
    }
    if (min[0] > size.default[0] || min[1] > size.default[1]) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'size.min must be ≤ size.default' });
    }
    if (size.default[0] > max[0] || size.default[1] > max[1]) {
      ctx.addIssue({ code: 'custom', path: ['max'], message: 'size.max must be ≥ size.default' });
    }
    const extended = size.extended;
    if (extended !== undefined) {
      if (extended[0] > MANIFEST.maxWidth) {
        ctx.addIssue({
          code: 'custom',
          path: ['extended', 0],
          message: `extended width must be ≤ ${MANIFEST.maxWidth}`,
        });
      }
      if (extended[1] > MANIFEST.maxHeight) {
        ctx.addIssue({
          code: 'custom',
          path: ['extended', 1],
          message: `extended height must be ≤ ${MANIFEST.maxHeight}`,
        });
      }
      const smaller = extended[0] < size.default[0] || extended[1] < size.default[1];
      const same = extended[0] === size.default[0] && extended[1] === size.default[1];
      if (smaller || same) {
        ctx.addIssue({
          code: 'custom',
          path: ['extended'],
          message: 'size.extended must be larger than size.default',
        });
      }
    }
  });

const StringProp = z.strictObject({
  type: z.literal('string'),
  label: Label,
  default: z.string().max(1000).optional(),
});
const NumberProp = z
  .strictObject({
    type: z.literal('number'),
    label: Label,
    default: z.number().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
  })
  .superRefine((p, ctx) => {
    if (p.min !== undefined && p.max !== undefined && p.min > p.max) {
      ctx.addIssue({ code: 'custom', path: ['min'], message: 'min must be ≤ max' });
    }
    if (p.default !== undefined) {
      if (p.min !== undefined && p.default < p.min) {
        ctx.addIssue({ code: 'custom', path: ['default'], message: 'default must be ≥ min' });
      }
      if (p.max !== undefined && p.default > p.max) {
        ctx.addIssue({ code: 'custom', path: ['default'], message: 'default must be ≤ max' });
      }
    }
  });
const BooleanProp = z.strictObject({
  type: z.literal('boolean'),
  label: Label,
  default: z.boolean().optional(),
});
const SelectProp = z
  .strictObject({
    type: z.literal('select'),
    label: Label,
    options: z
      .array(z.string().min(1).max(MANIFEST.maxLabelLength))
      .min(1)
      .max(MANIFEST.maxSelectOptions)
      .superRefine(unique('option')),
    default: z.string().optional(),
  })
  .superRefine((p, ctx) => {
    if (p.default !== undefined && !p.options.includes(p.default)) {
      ctx.addIssue({
        code: 'custom',
        path: ['default'],
        message: 'default must be one of options',
      });
    }
  });
const StringListProp = z.strictObject({
  type: z.literal('string[]'),
  label: Label,
  default: z.array(z.string().max(1000)).max(50).optional(),
});

export const PropSchema = z.discriminatedUnion('type', [
  StringProp,
  NumberProp,
  BooleanProp,
  SelectProp,
  StringListProp,
]);
export type PropDefinition = z.infer<typeof PropSchema>;

function maxEntries(max: number, what: string) {
  return (record: Record<string, unknown>, ctx: z.RefinementCtx) => {
    if (Object.keys(record).length > max)
      ctx.addIssue({ code: 'custom', message: `at most ${max} ${what}` });
  };
}

export function createManifestSchema(options: ManifestSchemaOptions = {}) {
  const network = hostPattern({ allowWildcard: true, ...options });
  const SlotSchema = z.strictObject({
    label: Label,
    hosts: z.array(network).min(1).max(MANIFEST.maxHostsPerSlot).superRefine(unique('host')),
    required: z.boolean().default(false),
    /**
     * LR-64 (OQ-114): where the pane puts this key when it isn't a header: the address (`url`)
     * or the body. Only a hint for the app, which asks the secret's owner to allow it there; the
     * proxy decides by the secret's own setting.
     */
    in: z.enum(['url', 'body']).optional(),
  });

  return z
    .strictObject({
      name: z.string().trim().min(1).max(PANE.maxNameLength),
      description: z.string().max(MANIFEST.maxDescriptionLength).optional(),
      size: SizeSchema,
      /**
       * OQ-116 (screen 4): `false` means Dotpane draws nothing behind the pane on a canvas: no
       * white card, round corners or shadow, so the pane's own background and corners are all
       * there is. Left out, the pane sits on the card. Never filled in when left out, so a
       * manifest that doesn't use it reads the same as before.
       */
      card: z.boolean().optional(),
      props: z
        .record(
          z.string().regex(PROP_NAME_RE, 'prop names must match ^[a-zA-Z][a-zA-Z0-9_]{0,63}$'),
          PropSchema,
        )
        .superRefine(maxEntries(MANIFEST.maxProps, 'props'))
        .default({}),
      secrets: z
        .record(
          z.string().regex(SECRET_NAME_RE, 'a name in "secrets" must match ^[A-Z][A-Z0-9_]{0,63}$'),
          SlotSchema,
        )
        .superRefine(maxEntries(MANIFEST.maxSlots, 'names in "secrets"'))
        .default({}),
      network: z
        .array(network)
        .max(MANIFEST.maxNetworkEntries)
        .superRefine(unique('host'))
        .default([]),
    })
    .superRefine((m, ctx) => {
      // OQ-38: every slot host must literally appear in `network`.
      for (const [slot, def] of Object.entries(m.secrets)) {
        def.hosts.forEach((host, i) => {
          if (!m.network.includes(host)) {
            ctx.addIssue({
              code: 'custom',
              path: ['secrets', slot, 'hosts', i],
              message: `"${host}" must also be listed in network`,
            });
          }
        });
      }
    });
}

/** Structural rules only (no public-suffix list). The api uses createManifestSchema({ isPublicSuffix }). */
export const ManifestSchema = createManifestSchema();
export type Manifest = z.infer<typeof ManifestSchema>;
export type ManifestInput = z.input<typeof ManifestSchema>;
