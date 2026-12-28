import * as z from 'zod';

export const JsonValueSchema = z.json();
export type JsonValue = z.infer<typeof JsonValueSchema>;

const encoder = new TextEncoder();

/** UTF-8 byte length (works in Node and browsers). */
export function utf8ByteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Bytes of the JSON serialisation of `value`. */
export function jsonByteLength(value: unknown): number {
  // JSON.stringify returns undefined for undefined/functions despite its declared type.
  const text = JSON.stringify(value) as string | undefined;
  return utf8ByteLength(text ?? '');
}
