import fs from 'node:fs';
import path from 'node:path';

const ROOTS = ['apps/bot/src', 'apps/web/src', 'packages/game-ui/src'];
const FORBIDDEN_PATTERNS = [
  /\(Stage\s+\d+\)/i,
  /In\s+Scaffolding/i,
  /\(Planned\)/i,
  /not\s+yet\s+playable/i,
  /DRAFT\s+TERMS\s+PLACEHOLDER/i,
  /termsNoticePlaceholder/,
  /Launch\s+Preview/i,
  /Preview\s+Game\s+Catalog/i,
  /in\s+active\s+preparation/i,
];

function walk(dir, results = []) {
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, results);
    } else if (
      /\.(ts|tsx|js|jsx)$/.test(entry.name) &&
      !/\.(test|spec)\.(ts|tsx|js|jsx)$/.test(entry.name)
    ) {
      results.push(full);
    }
  }
  return results;
}

const violations = [];
for (const root of ROOTS) {
  for (const file of walk(root)) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      for (const pattern of FORBIDDEN_PATTERNS) {
        if (pattern.test(line)) {
          violations.push(`${file}:${idx + 1} matched ${pattern}: ${line.trim()}`);
        }
      }
    });
  }
}

if (violations.length > 0) {
  console.error('[lint-user-strings] Forbidden development/placeholder strings found in user-facing code:');
  for (const v of violations) {
    console.error('  -', v);
  }
  process.exit(1);
}

console.log('[lint-user-strings] OK — no placeholder or stage strings in user-facing UI/bot copy.');
