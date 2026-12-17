import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import Ajv2020 from 'ajv/dist/2020.js';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const PORTABLE = join(DIST, 'portable', 'ads-workbench');
const CLAUDE = join(DIST, 'claude', 'ads-workbench');
const ANTIGRAVITY = join(DIST, 'antigravity', 'ads-workbench');

const REQUIRED_SKILLS = [
  'ads-workbench',
  'ads-audit',
  'ads-diagnose',
  'ads-research',
  'ads-plan',
  'ads-create',
  'ads-optimize',
  'ads-evaluate',
  'ads-overview',
  'ads-round',
];

const errors = [];

function check(cond, msg) {
  if (!cond) errors.push(msg);
}

function validateContainmentAndNoSymlinks(pkgDir, label) {
  check(existsSync(pkgDir), `${label}: package directory missing at ${pkgDir}`);
  if (!existsSync(pkgDir)) return;
  const rootReal = realpathSync(pkgDir);
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      const st = lstatSync(full);
      if (st.isSymbolicLink()) {
        errors.push(`${label}: symlink prohibited in distribution archive: ${relative(pkgDir, full)}`);
        continue;
      }
      const real = realpathSync(full);
      if (real !== rootReal && !real.startsWith(rootReal + sep)) {
        errors.push(`${label}: path escapes package root: ${relative(pkgDir, full)}`);
      }
      if (st.isDirectory()) walk(full);
    }
  }
  walk(pkgDir);
}

function parseSkillFrontmatter(mdText) {
  const m = mdText.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const fields = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([a-zA-Z0-9_-]+):\s*(.*)$/);
    if (kv) fields[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, '');
  }
  return fields;
}

function validateSkills(pkgDir, label) {
  const skillsRoot = join(pkgDir, 'skills');
  check(existsSync(skillsRoot), `${label}: skills/ directory missing`);
  if (!existsSync(skillsRoot)) return;
  const actualDirs = readdirSync(skillsRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  check(
    JSON.stringify(actualDirs) === JSON.stringify([...REQUIRED_SKILLS].sort()),
    `${label}: skills directories (${actualDirs.join(', ')}) do not match required ${REQUIRED_SKILLS.length} skills`
  );

  const nameRegex = /^(?!.*--)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
  for (const skill of REQUIRED_SKILLS) {
    const skillMd = join(skillsRoot, skill, 'SKILL.md');
    check(existsSync(skillMd), `${label}: missing SKILL.md for ${skill}`);
    if (!existsSync(skillMd)) continue;
    const text = readFileSync(skillMd, 'utf8');
    const fm = parseSkillFrontmatter(text);
    check(fm !== null, `${label}: ${skill}/SKILL.md missing YAML frontmatter`);
    if (fm) {
      check(fm.name === skill, `${label}: ${skill}/SKILL.md frontmatter name '${fm.name}' !== directory '${skill}'`);
      check(nameRegex.test(fm.name ?? '') && (fm.name?.length ?? 0) <= 64, `${label}: invalid skill name '${fm.name}'`);
      check((fm.description?.length ?? 0) >= 1 && (fm.description?.length ?? 0) <= 1024, `${label}: invalid description length in ${skill}`);
    }
    // Check all relative markdown links resolve inside the skill directory
    const linkMatches = text.matchAll(/\[[^\]]+\]\(([^)]+)\)/g);
    for (const lm of linkMatches) {
      const target = lm[1];
      if (!target || target.startsWith('http://') || target.startsWith('https://') || target.startsWith('#')) continue;
      const resolved = resolve(dirname(skillMd), target);
      const skillRoot = resolve(skillsRoot, skill);
      check(
        resolved.startsWith(skillRoot + sep) && existsSync(resolved),
        `${label}: broken or escaping skill reference '${target}' in ${skill}/SKILL.md`
      );
    }
  }
}

function validate300LineLimit() {
  const authoredRoots = ['src', 'plugin', 'packaging', 'tests'];
  const allowedExts = new Set(['.ts', '.mjs', '.js', '.md', '.json']);
  for (const root of authoredRoots) {
    const absRoot = join(ROOT, root);
    if (!existsSync(absRoot)) continue;
    function walk(dir) {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        const rel = relative(ROOT, full).replaceAll('\\', '/');
        if (rel.startsWith('packaging/schemas/')) continue; // vendored upstream schemas exempt
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          const ext = entry.name.slice(entry.name.lastIndexOf('.'));
          if (!allowedExts.has(ext)) continue;
          const lines = readFileSync(full, 'utf8').split(/\r?\n/).length;
          if (lines > 300) {
            errors.push(`300-line limit exceeded: ${rel} has ${lines} lines (max 300)`);
          }
        }
      }
    }
    walk(absRoot);
  }
}

function main() {
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  const pluginSchema = JSON.parse(readFileSync(join(ROOT, 'packaging', 'schemas', '1.0.0', 'plugin.schema.json'), 'utf8'));
  const mcpSchema = JSON.parse(readFileSync(join(ROOT, 'packaging', 'schemas', '1.0.0', 'mcp.schema.json'), 'utf8'));
  const validatePlugin = ajv.compile(pluginSchema);
  const validateMcp = ajv.compile(mcpSchema);

  // 1. Validate portable package against pinned Agent Plugins 1.0.0 schemas
  validateContainmentAndNoSymlinks(PORTABLE, 'portable');
  if (existsSync(PORTABLE)) {
    const pJson = JSON.parse(readFileSync(join(PORTABLE, 'plugin.json'), 'utf8'));
    const mJson = JSON.parse(readFileSync(join(PORTABLE, 'mcp.json'), 'utf8'));
    if (!validatePlugin(pJson)) {
      errors.push(`portable/plugin.json failed 1.0.0 schema: ${ajv.errorsText(validatePlugin.errors)}`);
    }
    if (!validateMcp(mJson)) {
      errors.push(`portable/mcp.json failed 1.0.0 schema: ${ajv.errorsText(validateMcp.errors)}`);
    }
    check(!existsSync(join(PORTABLE, '.antigravity-plugin')), 'portable must not contain competing .antigravity-plugin manifest (HOST-014)');
    check(!existsSync(join(PORTABLE, '.claude-plugin')), 'portable must not contain competing .claude-plugin manifest');
    check(existsSync(join(PORTABLE, 'runtime', 'server.mjs')), 'portable missing runtime/server.mjs');
    check(existsSync(join(PORTABLE, 'runtime', 'cli.mjs')), 'portable missing runtime/cli.mjs');
    validateSkills(PORTABLE, 'portable');
  }

  // 2. Validate Claude native package
  validateContainmentAndNoSymlinks(CLAUDE, 'claude');
  if (existsSync(CLAUDE)) {
    check(existsSync(join(CLAUDE, '.claude-plugin', 'plugin.json')), 'claude missing .claude-plugin/plugin.json');
    check(existsSync(join(CLAUDE, '.mcp.json')), 'claude missing .mcp.json');
    check(!existsSync(join(CLAUDE, 'bin')), 'claude must not contain root bin/ directory (HOST-008)');
    check(existsSync(join(CLAUDE, 'runtime', 'server.mjs')), 'claude missing runtime/server.mjs');
    validateSkills(CLAUDE, 'claude');
  }

  // 3. Validate Antigravity native package
  validateContainmentAndNoSymlinks(ANTIGRAVITY, 'antigravity');
  if (existsSync(ANTIGRAVITY)) {
    check(existsSync(join(ANTIGRAVITY, '.antigravity-plugin', 'plugin.json')), 'antigravity missing .antigravity-plugin/plugin.json');
    check(existsSync(join(ANTIGRAVITY, 'mcp_config.json')), 'antigravity missing mcp_config.json');
    const { suggestedPrompts } = JSON.parse(readFileSync(join(ANTIGRAVITY, '.antigravity-plugin', 'plugin.json'), 'utf8'));
    check(suggestedPrompts.length <= 3, 'antigravity suggestedPrompts: the app shows only the first 3');
    validateSkills(ANTIGRAVITY, 'antigravity');
  }

  // 4. Validate Codex local marketplace catalog
  const marketplacePath = join(ROOT, '.agents', 'plugins', 'marketplace.json');
  check(existsSync(marketplacePath), 'Missing .agents/plugins/marketplace.json');
  if (existsSync(marketplacePath)) {
    const mp = JSON.parse(readFileSync(marketplacePath, 'utf8'));
    const pluginSource = mp.plugins?.[0]?.source?.path;
    check(typeof pluginSource === 'string' && existsSync(resolve(ROOT, pluginSource)), `marketplace.json source path does not exist: ${pluginSource}`);
  }

  // 5. Validate Claude local marketplace catalog
  const claudeMarketplacePath = join(ROOT, '.claude-plugin', 'marketplace.json');
  check(existsSync(claudeMarketplacePath), 'Missing .claude-plugin/marketplace.json');
  if (existsSync(claudeMarketplacePath)) {
    const source = JSON.parse(readFileSync(claudeMarketplacePath, 'utf8')).plugins?.[0]?.source;
    check(typeof source === 'string' && existsSync(resolve(ROOT, source, '.claude-plugin', 'plugin.json')), `Claude marketplace source is not a built plugin: ${source}`);
  }

  // 6. Authored 300-line constraint
  validate300LineLimit();

  if (errors.length > 0) {
    console.error('Package validation FAILED:');
    for (const e of errors) console.error(`  - ${e}`);
    process.exit(1);
  }
  console.log(`Package validation PASSED (Agent Plugins 1.0.0, Claude native, Antigravity native, ${REQUIRED_SKILLS.length} skills, containment, <=300 lines).`);
}

main();
