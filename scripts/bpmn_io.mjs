// BPMN 2.0 XML reader for Node and CLI (wraps assets/types/bpmn/io.js, zero dependencies).
//   node scripts/bpmn_io.mjs <file.bpmn>   prints { data, infos, warnings } JSON
//   node scripts/bpmn_io.mjs < file.bpmn   reads stdin, prints { data, infos, warnings } JSON
import { closeSync, existsSync, openSync, readFileSync, readSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const XML_PATH = join(ROOT, 'assets/types/bpmn/xml.js');
const IO_PATH = join(ROOT, 'assets/types/bpmn/io.js');
const EXPORT_PATH = join(ROOT, 'assets/types/bpmn/export.js');

export function loadBpmnIO() {
  if (!existsSync(XML_PATH)) throw new Error(`missing ${XML_PATH}`);
  if (!existsSync(IO_PATH)) throw new Error(`missing ${IO_PATH}`);
  const src = `${readFileSync(XML_PATH, 'utf8')}\n${readFileSync(IO_PATH, 'utf8')}`;
  return new Function(`${src}\nreturn { readBpmn, BpmnError, BPMN_MAX_BYTES, BPMN_MODEL_NS };`)();
}

export function loadBpmnExport() {
  if (!existsSync(EXPORT_PATH)) throw new Error(`missing ${EXPORT_PATH}`);
  const src = readFileSync(EXPORT_PATH, 'utf8');
  return new Function(`${src}\nreturn { writeBpmn };`)();
}

export const { readBpmn, BpmnError, BPMN_MAX_BYTES, BPMN_MODEL_NS } = loadBpmnIO();
export const { writeBpmn } = loadBpmnExport();

function readFilePrefix(filePath, maxBytes) {
  const fd = openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(maxBytes);
    let offset = 0;
    while (offset < maxBytes) {
      const n = readSync(fd, buf, offset, maxBytes - offset, null);
      if (n === 0) break;
      offset += n;
    }
    return buf.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

async function readStdinBytes(maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(buf);
    total += buf.length;
    if (total > maxBytes) break;
  }
  return Buffer.concat(chunks);
}

async function main() {
  if (process.stdout.setDefaultEncoding) process.stdout.setDefaultEncoding('utf8');
  if (process.stderr.setDefaultEncoding) process.stderr.setDefaultEncoding('utf8');
  const args = process.argv.slice(2);
  if (args.includes('-h') || args.includes('--help') || args.length > 1) {
    console.error('Usage: node scripts/bpmn_io.mjs [file.bpmn]');
    process.exit(1);
  }
  try {
    const input = args.length === 1
      ? readFilePrefix(args[0], BPMN_MAX_BYTES + 1)
      : await readStdinBytes(BPMN_MAX_BYTES + 1);
    const result = readBpmn(input);
    console.log(JSON.stringify(result, null, 2));
  } catch (err) {
    const msg = err && err.message ? err.message : String(err);
    for (const line of msg.split(/\r?\n/)) {
      console.error(`[ERROR] ${line}`);
    }
    process.exit(1);
  }
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  await main();
}
