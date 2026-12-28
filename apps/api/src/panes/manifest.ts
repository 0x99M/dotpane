// The api's manifest rules: shared's structural schema plus the public-suffix check from
// net-guard (OQ-56). Every manifest the api accepts goes through `parseManifest`.
import { isPublicSuffix } from '@dotpane/net-guard';
import {
  type Manifest,
  ManifestSchema,
  type ParseResult,
  parseManifestText,
} from '@dotpane/shared';

export function parseManifest(text: string, maxBytes: number): ParseResult<Manifest> {
  return parseManifestText(text, { isPublicSuffix, maxBytes });
}

/**
 * A manifest read back from a saved version. It was validated when the version was saved, so a
 * failure here means the row was corrupted: it throws (500, logged) rather than guessing.
 */
export function storedManifest(json: unknown): Manifest {
  return ManifestSchema.parse(json);
}
