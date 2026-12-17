import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { build } from 'esbuild';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const PORTABLE = join(DIST, 'portable', 'ads-workbench');
const CLAUDE = join(DIST, 'claude', 'ads-workbench');
const ANTIGRAVITY = join(DIST, 'antigravity', 'ads-workbench');
const RUNTIME_STAGE = join(DIST, '_runtime');

function sha256File(filePath) {
  return `sha256:${createHash('sha256').update(readFileSync(filePath)).digest('hex')}`;
}

function collectDigests(baseDir) {
  const out = {};
  function walk(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) {
        const rel = relative(baseDir, full).replaceAll('\\', '/');
        out[rel] = { size_bytes: statSync(full).size, digest: sha256File(full) };
      }
    }
  }
  walk(baseDir);
  return out;
}

/** A skill may only link to files in its own folder, so each skill that links to a file in plugin/shared gets a copy of it. */
function copySharedReferences(skillsDir) {
  for (const file of readdirSync(join(ROOT, 'plugin', 'shared'))) {
    for (const skill of readdirSync(skillsDir)) {
      if (!readFileSync(join(skillsDir, skill, 'SKILL.md'), 'utf8').includes(`](references/${file})`)) continue;
      cpSync(join(ROOT, 'plugin', 'shared', file), join(skillsDir, skill, 'references', file));
    }
  }
}

function copyCommonResources(targetDir) {
  mkdirSync(targetDir, { recursive: true });
  cpSync(RUNTIME_STAGE, join(targetDir, 'runtime'), { recursive: true });
  cpSync(join(ROOT, 'plugin', 'skills'), join(targetDir, 'skills'), { recursive: true });
  copySharedReferences(join(targetDir, 'skills'));
  for (const doc of ['README.md', 'LICENSE', 'NOTICE']) {
    if (existsSync(join(ROOT, doc))) {
      cpSync(join(ROOT, doc), join(targetDir, doc));
    }
  }
}

async function main() {
  rmSync(DIST, { recursive: true, force: true });
  mkdirSync(RUNTIME_STAGE, { recursive: true });

  const commonEsbuild = {
    bundle: true,
    platform: 'node',
    target: 'node24',
    format: 'esm',
    sourcemap: false,
    external: ['node:*'],
    banner: {
      js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
    },
  };

  await build({
    ...commonEsbuild,
    entryPoints: [join(ROOT, 'src', 'mcp', 'server.ts')],
    outfile: join(RUNTIME_STAGE, 'server.mjs'),
  });

  await build({
    ...commonEsbuild,
    entryPoints: [join(ROOT, 'src', 'cli', 'main.ts')],
    outfile: join(RUNTIME_STAGE, 'cli.mjs'),
  });

  const portablePluginJson = JSON.parse(readFileSync(join(ROOT, 'plugin', 'plugin.json'), 'utf8'));
  const portableMcpJson = JSON.parse(readFileSync(join(ROOT, 'plugin', 'mcp.json'), 'utf8'));

  // 1. Canonical Agent Plugins 1.0.0 portable artifact
  copyCommonResources(PORTABLE);
  writeFileSync(join(PORTABLE, 'plugin.json'), `${JSON.stringify(portablePluginJson, null, 2)}\n`, 'utf8');
  writeFileSync(join(PORTABLE, 'mcp.json'), `${JSON.stringify(portableMcpJson, null, 2)}\n`, 'utf8');

  // 2. Native Claude Code & Desktop Cowork artifact (HOST-006..008, no root bin/)
  copyCommonResources(CLAUDE);
  mkdirSync(join(CLAUDE, '.claude-plugin'), { recursive: true });
  const claudeManifest = {
    name: portablePluginJson.name,
    version: portablePluginJson.version,
    description: portablePluginJson.description,
    author: portablePluginJson.author,
  };
  const claudeMcp = {
    mcpServers: {
      'ads-workbench': {
        command: 'node',
        args: ['${CLAUDE_PLUGIN_ROOT}/runtime/server.mjs', '--data-dir', '${CLAUDE_PLUGIN_DATA}'],
      },
    },
  };
  writeFileSync(join(CLAUDE, '.claude-plugin', 'plugin.json'), `${JSON.stringify(claudeManifest, null, 2)}\n`, 'utf8');
  writeFileSync(join(CLAUDE, '.mcp.json'), `${JSON.stringify(claudeMcp, null, 2)}\n`, 'utf8');

  // 3. Conditional native Antigravity artifact (HOST-014, kept strictly separate from portable)
  copyCommonResources(ANTIGRAVITY);
  mkdirSync(join(ANTIGRAVITY, '.antigravity-plugin'), { recursive: true });
  const agyManifest = {
    $schema: 'https://antigravity.google/schemas/v1/plugin.json',
    name: portablePluginJson.name,
    displayName: 'Ads Workbench',
    version: portablePluginJson.version,
    description: portablePluginJson.description,
    author: portablePluginJson.author,
    homepage: portablePluginJson.homepage,
    repository: portablePluginJson.repository,
    license: portablePluginJson.license,
    keywords: portablePluginJson.keywords,
    suggestedPrompts: [
      'Run the Ads Workbench synthetic Search demo and show me the top findings',
      'Give me an overview of everything we run in Google Ads, with charts I can show at a meeting',
      'Audit my Search account for excluded demand, goal mismatches, and AI Max expansion',
    ],
  };
  const agyMcp = {
    mcpServers: {
      'ads-workbench': {
        command: 'node',
        args: ['${PLUGIN_ROOT}/runtime/server.mjs', '--data-dir', '${PLUGIN_DATA}'],
      },
    },
  };
  writeFileSync(join(ANTIGRAVITY, '.antigravity-plugin', 'plugin.json'), `${JSON.stringify(agyManifest, null, 2)}\n`, 'utf8');
  writeFileSync(join(ANTIGRAVITY, 'mcp_config.json'), `${JSON.stringify(agyMcp, null, 2)}\n`, 'utf8');

  // 4. Codex local discovery catalog (.agents/plugins/marketplace.json, HOST-004)
  const marketplaceDir = join(ROOT, '.agents', 'plugins');
  mkdirSync(marketplaceDir, { recursive: true });
  const marketplace = {
    name: 'ads-workbench-development',
    plugins: [
      {
        name: 'ads-workbench',
        source: {
          source: 'local',
          path: './dist/portable/ads-workbench',
        },
        policy: {
          installation: 'AVAILABLE',
          authentication: 'ON_INSTALL',
        },
        category: 'Productivity',
      },
    ],
  };
  writeFileSync(join(marketplaceDir, 'marketplace.json'), `${JSON.stringify(marketplace, null, 2)}\n`, 'utf8');

  // 5. Claude local marketplace (.claude-plugin/marketplace.json). Claude Code and the Claude desktop
  // app install from it and then read the plugin in place from dist/claude, so a rebuild is the update.
  const claudeMarketplace = {
    name: marketplace.name,
    owner: portablePluginJson.author,
    plugins: [
      {
        name: portablePluginJson.name,
        source: './dist/claude/ads-workbench',
        description: portablePluginJson.description,
      },
    ],
  };
  mkdirSync(join(ROOT, '.claude-plugin'), { recursive: true });
  writeFileSync(join(ROOT, '.claude-plugin', 'marketplace.json'), `${JSON.stringify(claudeMarketplace, null, 2)}\n`, 'utf8');

  // 6. Release output manifest (PKG-023)
  let gitRevision = 'uncommitted';
  try {
    gitRevision = execSync('git rev-parse HEAD', { cwd: ROOT, stdio: ['ignore', 'pipe', 'ignore'] }).toString('utf8').trim();
  } catch {
    // initial build before first commit
  }

  const releaseManifest = {
    product: portablePluginJson.name,
    version: portablePluginJson.version,
    built_at: new Date().toISOString(),
    git_revision: gitRevision,
    agent_plugins_spec_version: '1.0.0',
    agent_plugins_spec_commit: 'a22c4937fb463d79e4a9d361580aa56d2116a631',
    node_version: process.version,
    platform: `${process.platform}-${process.arch}`,
    adapters: {
      portable: 'agent-plugins-1.0.0',
      claude: 'claude-native-v1',
      antigravity: 'antigravity-native-v1',
    },
    artifacts: {
      portable: collectDigests(PORTABLE),
      claude: collectDigests(CLAUDE),
      antigravity: collectDigests(ANTIGRAVITY),
    },
  };
  writeFileSync(join(DIST, 'release-manifest.json'), `${JSON.stringify(releaseManifest, null, 2)}\n`, 'utf8');
  rmSync(RUNTIME_STAGE, { recursive: true, force: true });

  console.log(`Built ads-workbench ${portablePluginJson.version} (portable, claude, antigravity, marketplaces).`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
