import {
  appendFileSync,
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  truncateSync,
} from "node:fs";
import { dirname } from "node:path";

const NEWLINE = 0x0a;

/**
 * Reads an append-only JSONL file. Every complete (newline-terminated) line is
 * parsed. A last line without its newline is the trace of a crash mid-write
 * and is ignored. A complete line that is not JSON is real corruption and throws.
 */
export function readRecords(file: string): unknown[] {
  if (!existsSync(file)) return [];
  const lines = readFileSync(file, "utf8").split("\n");
  lines.pop(); // "" after the final newline, or the half-written tail
  return lines.map((line, i) => {
    try {
      return JSON.parse(line) as unknown;
    } catch {
      throw new Error(`${file}: corrupt record on line ${i + 1}`);
    }
  });
}

/**
 * Appends one record as a single newline-terminated line with one
 * appendFileSync call, then fsyncs. A half-written tail left by an earlier
 * crash is cut off first so it cannot merge with the new line.
 */
export function appendRecord(file: string, record: unknown): void {
  const line = `${JSON.stringify(record)}\n`;
  mkdirSync(dirname(file), { recursive: true });
  dropPartialTail(file);
  const fd = openSync(file, "a");
  try {
    appendFileSync(fd, line);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function dropPartialTail(file: string): void {
  if (!existsSync(file)) return;
  const fd = openSync(file, "r");
  let size: number;
  let last: number | undefined;
  try {
    size = fstatSync(fd).size;
    if (size === 0) return;
    const byte = Buffer.alloc(1);
    readSync(fd, byte, 0, 1, size - 1);
    last = byte[0];
  } finally {
    closeSync(fd);
  }
  if (last === NEWLINE) return;
  const keep = readFileSync(file).lastIndexOf(NEWLINE) + 1;
  truncateSync(file, keep);
}
