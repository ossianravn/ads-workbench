import { readFileSync } from 'node:fs';

/** Reads a text file in the encodings report tools write: UTF-8, or the UTF-16 that Google Ads uses for its Excel-friendly files. */
export function readImportText(sourcePath: string): string {
  const raw = readFileSync(sourcePath);
  if (raw[0] === 0xff && raw[1] === 0xfe) return raw.subarray(2).toString('utf16le');
  if (raw[0] === 0xfe && raw[1] === 0xff) return Buffer.from(raw.subarray(2, raw.length - (raw.length % 2))).swap16().toString('utf16le');
  return raw.toString('utf8').replace(/^﻿/, '');
}
