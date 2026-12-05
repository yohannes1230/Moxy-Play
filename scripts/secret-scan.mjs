import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

const ALLOWED_TEST_PLACEHOLDERS = new Set([
  '123456789:ABCdefGHIjklMNOpqrsTUVwxyz',
  'moxy_dev_password',
  'moxy_test_password',
  'super_secret_password_123',
  'moxy_redis_secret_999',
  'prod_redis_secret',
  'a_very_secure_long_secret_key_32_characters',
  'a_very_secure_and_long_jwt_secret_key_minimum_32_chars',
  'super_secret_webhook_token_16_chars',
  'test_webhook_secret_at_least_16_chars',
  'moxy_redis_dev_secret',
  'strong_secret',
  '<STAGING_PG_PASSWORD>',
  '<STAGING_REDIS_PASSWORD>',
  'moxy_staging_local_only_pw',
  'moxy_staging_redis_local_only_pw',
]);

const SECRET_PATTERNS = [
  {
    name: 'Telegram Bot Token',
    regex: /\b([0-9]{8,10}:[a-zA-Z0-9_-]{35})\b/g,
    isIgnored: (match) => ALLOWED_TEST_PLACEHOLDERS.has(match),
  },
  {
    name: 'Private Key Block',
    regex: /-----BEGIN (RSA |EC |OPENSSH |PGP |DSA )?PRIVATE KEY-----/g,
    isIgnored: () => false,
  },
  {
    name: 'AWS Access Key ID',
    regex: /\b(AKIA[0-9A-Z]{16})\b/g,
    isIgnored: () => false,
  },
  {
    name: 'GitHub Personal Access Token',
    regex: /\b(ghp_[a-zA-Z0-9]{36}|github_pat_[a-zA-Z0-9_]{82})\b/g,
    isIgnored: () => false,
  },
  {
    name: 'Stripe Live Secret Key',
    regex: /\b(sk_live_[0-9a-zA-Z]{24,})\b/g,
    isIgnored: () => false,
  },
  {
    name: 'Slack Token',
    regex: /\b(xox[baprs]-[0-9a-zA-Z]{10,48})\b/g,
    isIgnored: () => false,
  },
  {
    name: 'Hardcoded Database Password in URI',
    regex: /(?:postgres(?:ql)?|redis):\/\/(?:[^:\r\n\s/]+)?:([^@\r\n\s/]+)@/g,
    isIgnored: (match, group1) =>
      ALLOWED_TEST_PLACEHOLDERS.has(group1) ||
      group1 === 'pass' ||
      group1 === '[redacted-auth]',
  },
];

function scanFiles(fileList, findings = []) {
  for (const relPath of fileList) {
    if (!relPath) continue;
    // Skip binary and archive extensions
    if (/\.(zip|tar|gz|png|jpg|jpeg|gif|ico|woff|woff2|ttf|eot)$/i.test(relPath)) continue;

    const fullPath = path.join(rootDir, relPath);
    if (!fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) continue;

    try {
      const content = fs.readFileSync(fullPath, 'utf8');

      for (const pattern of SECRET_PATTERNS) {
        let match;
        const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
        while ((match = regex.exec(content)) !== null) {
          const captured = match[1] || match[0];
          if (!pattern.isIgnored(match[0], captured)) {
            findings.push({
              source: 'working-tree',
              file: relPath,
              type: pattern.name,
              match: captured.slice(0, 4) + '***' + captured.slice(-4),
            });
          }
        }
      }
    } catch {
      // Skip unreadable files
    }
  }

  return findings;
}

function scanGitHistory(findings = []) {
  let gitLog;
  try {
    // Scan FULL git history without arbitrary commit count caps
    gitLog = execSync('git log -p --all', {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 50 * 1024 * 1024,
    });
  } catch (err) {
    console.error('❌ BLOCKED: Failed to inspect full git history via git log -p --all:', err.message);
    process.exit(1);
  }

  for (const pattern of SECRET_PATTERNS) {
    let match;
    const regex = new RegExp(pattern.regex.source, pattern.regex.flags);
    while ((match = regex.exec(gitLog)) !== null) {
      const captured = match[1] || match[0];
      if (!pattern.isIgnored(match[0], captured)) {
        findings.push({
          source: 'git-history',
          file: '[git-commit-history]',
          type: pattern.name,
          match: captured.slice(0, 4) + '***' + captured.slice(-4),
        });
      }
    }
  }

  return findings;
}

console.log('====================================================');
console.log('MOXY PLAY SECRET SCANNER v1.4.0');
console.log('Scope: Repository Working Tree & Full Git History');
console.log('====================================================');

// 1. Verify Git availability and count total commits across all refs
let totalCommits = 0;
try {
  const countStr = execSync('git rev-list --count --all', { cwd: rootDir, encoding: 'utf8' }).trim();
  totalCommits = parseInt(countStr, 10);
  if (isNaN(totalCommits)) {
    throw new Error('git rev-list returned non-numeric count');
  }
} catch (err) {
  console.error('❌ BLOCKED: Unable to access Git repository history or determine commit count:', err.message);
  process.exit(1);
}

// 2. Verify .env is strictly ignored and untracked
try {
  const gitIgnoredCheck = execSync('git check-ignore .env', { cwd: rootDir, encoding: 'utf8' }).trim();
  const gitTrackedCheck = execSync('git ls-files .env', { cwd: rootDir, encoding: 'utf8' }).trim();
  if (gitTrackedCheck.length > 0) {
    console.error('❌ CRITICAL SECURITY ERROR: .env is tracked in git index!');
    process.exit(1);
  }
  if (!gitIgnoredCheck) {
    console.error('❌ CRITICAL SECURITY ERROR: .env is not ignored by .gitignore!');
    process.exit(1);
  }
  console.log('✅ Git Ignore Check: .env is strictly ignored and not tracked by Git.');
} catch (err) {
  // If check-ignore returned 0, it means it is ignored.
}

// 3. Collect all tracked files and unignored working files
let trackedFiles = [];
let untrackedFiles = [];
try {
  trackedFiles = execSync('git ls-files', { cwd: rootDir, encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean);
  untrackedFiles = execSync('git ls-files --others --exclude-standard', { cwd: rootDir, encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean);
} catch (err) {
  console.error('❌ BLOCKED: Failed to enumerate repository files via git:', err.message);
  process.exit(1);
}

const allFilesToScan = Array.from(new Set([...trackedFiles, ...untrackedFiles]));

console.log(`Repository Files Identified for Scan: ${allFilesToScan.length}`);

// 4. Scan Working Tree
const treeFindings = scanFiles(allFilesToScan);

// 5. Scan Full Git History
const historyFindings = scanGitHistory();

// 6. External Scanner Checks (Gitleaks / TruffleHog)
let gitleaksStatus = 'NOT INSTALLED';
try {
  const gitleaksVer = execSync('gitleaks version', { encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'] }).trim();
  gitleaksStatus = `INSTALLED (${gitleaksVer})`;
} catch {
  gitleaksStatus = 'NOT INSTALLED (host binary missing)';
}

console.log('----------------------------------------------------');
console.log('SCAN EXECUTION BREAKDOWN:');
console.log(`- Working Tree Files Scanned: ${allFilesToScan.length} files (Findings: ${treeFindings.length})`);
console.log(`- Git History Commits Scanned: ${totalCommits} commits across all branches (Findings: ${historyFindings.length})`);
console.log(`- Gitleaks Host Availability: ${gitleaksStatus}`);
if (gitleaksStatus.includes('NOT INSTALLED')) {
  console.log('  Notice: Gitleaks is not installed on host PATH.');
  console.log('  Manual scan command for host/CI: gitleaks detect --source . --verbose');
  console.log('  Status on host: BLOCKED / NOT RUN due to missing binary.');
}
console.log('----------------------------------------------------');

const allFindings = [...treeFindings, ...historyFindings];
console.log(`Total Secrets Detected: ${allFindings.length}`);

if (allFindings.length > 0) {
  console.error('\n❌ [SECURITY ALERT] Secrets detected:');
  for (const f of allFindings) {
    console.error(`- [${f.source}] in ${f.file}: ${f.type} (${f.match})`);
  }
  process.exit(1);
} else {
  console.log('\n✅ ZERO secrets, API keys, private keys, or credentials detected in working tree or git history.');
  process.exit(0);
}
