// Audit the exact public source tree. Diagnostics contain locations and categories only.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isUtf8 } = require('node:buffer');
const { crc32 } = require('node:zlib');

const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const comparePaths = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));
const reportName = 'SOURCE_AUDIT.json', manifestName = 'SOURCE_MANIFEST.json';
const requiredFiles = ['LICENSE', 'README.md', reportName, 'docs/USER_GUIDE.zh-CN.md', 'docs/GITHUB_GUIDE.zh-CN.md'];

function inventory(root) {
  const entries = new Map();
  function walk(dir) {
    for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = (dir ? dir + '/' : '') + entry.name;
      if (entry.isSymbolicLink()) throw Error('Symlinks are not allowed in a release.');
      if (entry.isDirectory()) {
        if (rel !== '.git') walk(rel);
      } else if (entry.isFile()) {
        entries.set(rel, fs.readFileSync(path.join(root, rel)));
      } else throw Error('Unexpected filesystem entry in release.');
    }
  }
  walk('');
  return entries;
}

// Only these two previously reviewed application images contain C2PA signatures.
// A new or modified provenance block needs another review, never silent stripping.
const reviewedC2pa = new Set([
  '3c6162de352c64f4a3d0d14aa65a29bdcf89aab9eeb10877e9e1e0d8c5575a18',
  'af76d20b43936aad181254d158457e96697825f7c1f5085f571a982ef908d6de'
]);
const pngChunks = new Set(['IHDR', 'PLTE', 'tRNS', 'IDAT', 'IEND', 'sRGB', 'gAMA', 'pHYs', 'cHRM', 'sBIT']);

function pngMetadata(bytes) {
  if (bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a') return ['invalid'];
  let hasPixels = false;
  for (let pos = 8; pos + 12 <= bytes.length;) {
    const n = bytes.readUInt32BE(pos);
    const type = bytes.toString('latin1', pos + 4, pos + 8);
    const end = pos + 12 + n;
    if (end > bytes.length) return ['invalid'];
    if (!pngChunks.has(type) && !(type === 'caBX' && reviewedC2pa.has(hash(bytes)))) return [type];
    if (crc32(bytes.subarray(pos + 4, end - 4)) !== bytes.readUInt32BE(end - 4)) return ['invalid'];
    if ((pos === 8) !== (type === 'IHDR')) return ['invalid'];
    if (type === 'IHDR' && (n !== 13 || !bytes.readUInt32BE(pos + 8) || !bytes.readUInt32BE(pos + 12))) return ['invalid'];
    if (type === 'IDAT' && n) hasPixels = true;
    if (type === 'IEND') return n === 0 && hasPixels && end === bytes.length ? [] : ['invalid'];
    pos = end;
  }
  return ['invalid'];
}

function iconProblem(bytes) {
  if (bytes.length < 6 || bytes.readUInt32LE(0) !== 0x00010000) return 'invalid-icon';
  const count = bytes.readUInt16LE(4);
  let next = 6 + count * 16;
  if (!count || next > bytes.length) return 'invalid-icon';
  for (let i = 0; i < count; ++i) {
    const p = 6 + i * 16, size = bytes.readUInt32LE(p + 8), start = bytes.readUInt32LE(p + 12);
    if (start !== next || start + size > bytes.length) return 'invalid-icon';
    next += size;
    const flags = pngMetadata(bytes.subarray(start, next));
    if (flags.length) return flags.includes('invalid') ? 'invalid-icon' : 'icon-metadata';
  }
  return next === bytes.length ? null : 'invalid-icon';
}

const privateFile = /(?:^|\/)(?:node_modules|dist|reports|memory|assistant-workspace|assistant-history|data|\.reader-test|\.codex|\.agents|\.git|backups|exports|screenshots)(?:\/|$)|(?:^|\/)(?:\.env(?:\..*)?|settings\.json|story\.json|credentials\.json|local-config\.json|AGENTS\.md)$|\.(?:log|bak|sqlite\w*|gguf|bin|pem|pfx|key)$/i;
const textFile = /\.(?:cjs|js|json|md|txt|html|css|ya?ml)$|^(?:\.gitignore|\.gitattributes|LICENSE)$/i;
const safePath = file => typeof file === 'string' && !/[\\:\x00-\x1f]/.test(file)
  && file.split('/').every(part => part && part !== '.' && part !== '..' && !/[ .]$/.test(part));

const keyPattern = /(?:\b(?:pst-|sk-|rk-|AIza|AQ\.|gh[pousr]_|github_pat_|glpat-|xox[baprs]-)[\w.-]{16,}|\b(?:AKIA|ASIA)[A-Z0-9]{16}\b|\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}|-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----|\b[a-f0-9]{32}\.[A-Za-z0-9]{20,}\b)/;
const credentialAssignment = /(?<![\w$])(?:[\w-]{0,50}(?:api[_-]?key|token|secret|password|passwd|credential|access[_-]?key|secret[_-]?key|private[_-]?key|novelai[_-]?key)|authorization|cookie|session[_-]?id)["']?\s*[:=]\s*(["'\x60])([^\r\n]*?)\1/gi;
const authHeader = /\b(?:Bearer|Basic)[ \t]+([a-zA-Z0-9_~+/=.-]{6,})/gi;
const exampleTokens = new Set([
  'mock-image-key', 'fake-only', 'secret', 'fake', 'evil', 'added-text-v1', 'test', 'test-only',
  'integration-key', 'integration-token', 'ignored', 'test-fixture', 'cloud-secret', 'fixture',
  'private-test-token', 'test-secret', 'test-model-key', 'test-drawing-key'
]);

function hasCredential(line, file) {
  if (keyPattern.test(line)) return true;
  const example = value => file.startsWith('test/') && exampleTokens.has(value);
  for (const [, quote, value] of line.matchAll(credentialAssignment)) {
    if (quote === '\x60' && /^(?:Bearer )?\$\{[\w.]+\}$/.test(value)) continue;
    // A test constructs a source string by concatenating a JSON-encoded fixture.
    if (file === 'test/source-release.test.cjs' && /^\+JSON\.stringify\(\w+\)/.test(value)) continue;
    if (value && value !== 'Bearer ' && !example(value)) return true;
  }
  for (const [, value] of line.matchAll(authHeader)) if (!example(value)) return true;
  // Unquoted assignments in configuration, sample commands and query parameters.
  return /(?:^|\s|[?&])(?:[\w-]*api[_-]?key|[\w-]*token|[\w-]*password|[\w-]*secret)\s*[:=]\s*[\w+./-]{6,}/i.test(line)
    && !/\.(?:js|cjs)$/.test(file);
}

function scanLine(rawLine, file, issue) {
  // This exact public test fixture ensures credentials in URLs are rejected.
  const line = rawLine.replaceAll('https://user:secret@example.test', 'https://example.test');
  if (hasCredential(line, file)) issue('possible-credential');
  const normalized = line.replace(/\\+/g, '/');
  if (/[A-Z]:\/(?:Users|[^/]*_work)\/|\/(?:home|Users)\/[^/\s]+(?:\/|$)/i.test(normalized)) issue('personal-path-or-account');
  if (/(?<![a-z0-9])(?:\+?86[ -]?)?1[3-9]\d[ -]?\d{4}[ -]?\d{4}(?![a-z0-9])/i.test(line)) issue('phone-review');
  const ips = line.match(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g) || [];
  if (ips.some(ip => !['127.0.0.1', '0.0.0.0', '1.2.3.4'].includes(ip))
      || /https?:\/\/[^\s/@]+@/i.test(line)) issue('network-identity-review');
  const emails = line.match(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi) || [];
  if (emails.some(email => !/(?:@example\.(?:com|org)|@users\.noreply\.github\.com)$/i.test(email))) issue('email-review');
}

function audit(entries) {
  const findings = [];
  for (const [file, bytes] of entries) {
    const issue = (type, line) => findings.push({ file, type, ...(line ? { line } : {}) });
    if (!safePath(file) || privateFile.test(file)) {
      issue('private-or-unapproved-file');
      continue;
    }
    if (/\.png$/i.test(file)) {
      const flags = pngMetadata(bytes);
      if (flags.length) issue(flags.includes('invalid') ? 'invalid-png' : 'image-metadata');
      continue;
    }
    if (/\.ico$/i.test(file)) {
      const problem = iconProblem(bytes);
      if (problem) issue(problem);
      continue;
    }
    if (!textFile.test(file) || !isUtf8(bytes) || /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(bytes.toString('latin1'))) {
      issue('unknown-or-binary-file');
      continue;
    }
    const text = bytes.toString('utf8');
    text.split(/\r?\n/).forEach((line, i) => scanLine(line, file, type => issue(type, i + 1)));
    if (!file.endsWith('.md') && file !== 'scripts/public-readme.txt') continue;
    for (const [, link] of text.matchAll(/!?\[[^\]]*\]\(([^\s)]+)(?:\s+"[^"]*")?\)/g)) {
      if (/^(https?:|mailto:|#)/.test(link)) continue;
      const origin = file === 'scripts/public-readme.txt' ? 'README.md' : file;
      try {
        const target = path.posix.join(path.posix.dirname(origin), decodeURIComponent(link.split('#')[0]));
        if (!entries.has(target)) issue('broken-local-link');
      } catch {
        issue('broken-local-link');
      }
    }
  }
  return findings;
}

function seal(root) {
  const entries = inventory(root);
  entries.delete(reportName);
  entries.delete(manifestName);
  const report = {
    format: 1, files: entries.size, findings: audit(entries), licensePresent: entries.has('LICENSE'),
    screenshots: [...entries.keys()].filter(file => file.startsWith('docs/images/')).sort(comparePaths),
    scope: 'Automated checks on the exported source tree. Review images, changes and rights separately.',
    assetProvenanceReviewRequired: true
  };
  const reportBytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(path.join(root, reportName), reportBytes);
  entries.set(reportName, reportBytes);
  const manifest = [...entries.keys()].sort(comparePaths).map(file => ({ file, sha256: hash(entries.get(file)) }));
  fs.writeFileSync(path.join(root, manifestName), JSON.stringify(manifest, null, 2) + '\n');
}

function verify(root) {
  const entries = inventory(root), findings = audit(entries);
  let manifest;
  try { manifest = JSON.parse(entries.get(manifestName)); } catch { /* report below */ }
  if (!Array.isArray(manifest) || !manifest.length) {
    findings.push({ type: 'missing-or-invalid-manifest' });
    manifest = [];
  }
  const expected = new Set([manifestName]), seen = new Set();
  for (const [index, item] of manifest.entries()) {
    if (!item || !safePath(item.file) || item.file.toLowerCase() === manifestName.toLowerCase()
        || typeof item.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(item.sha256) || Object.keys(item).length !== 2) {
      findings.push({ type: 'invalid-manifest-entry', index });
      continue;
    }
    const key = item.file.toLowerCase();
    if (seen.has(key)) {
      findings.push({ type: 'duplicate-manifest-entry', index });
      continue;
    }
    seen.add(key);
    expected.add(item.file);
    if (!entries.has(item.file)) findings.push({ type: 'missing-file', index });
    else if (hash(entries.get(item.file)) !== item.sha256) findings.push({ file: item.file, type: 'hash-mismatch' });
  }
  for (const file of entries.keys()) if (!expected.has(file)) findings.push({ file, type: 'unmanifested-file' });
  for (const file of requiredFiles) if (!entries.has(file)) findings.push({ file, type: 'required-file-missing' });
  return { ok: findings.length === 0, files: entries.size, findings };
}

if (require.main === module) {
  try {
    const result = verify(path.resolve(process.argv[2] || path.join(__dirname, '..')));
    console.log(JSON.stringify(result, null, 2));
    if (!result.ok) process.exitCode = 1;
  } catch {
    console.error('Release verification failed. Check file access and symlinks.');
    process.exitCode = 1;
  }
}
module.exports = { audit, seal, verify, pngMetadata };
