import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const sourceConfig = path.join(root, 'wrangler.jsonc');
const deployConfig = path.join(root, 'wrangler.deploy.json');

function runWrangler(argumentsList, capture = false) {
  const result = spawnSync(process.execPath, [wrangler, ...argumentsList], {
    cwd: root,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false' }
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (capture && result.stderr) process.stderr.write(result.stderr);
    throw new Error(`Wrangler 执行失败：${argumentsList.join(' ')}`);
  }
  return result.stdout || '';
}

function listDatabases() {
  const output = runWrangler(['d1', 'list', '--json'], true);
  const start = output.indexOf('[');
  const end = output.lastIndexOf(']');
  if (start < 0 || end < start) throw new Error('无法读取 Cloudflare D1 数据库列表');
  return JSON.parse(output.slice(start, end + 1));
}

// 用户只需登录 Cloudflare，部署时自动补齐 D1 绑定，不改动公开仓库配置。
async function prepareDeploymentConfig() {
  const config = JSON.parse(await readFile(sourceConfig, 'utf8'));
  const databases = config.d1_databases || [];
  const binding = databases.find(database => database.binding === 'DB');
  if (!binding) throw new Error('wrangler.jsonc 缺少 DB 的 D1 绑定');
  if (binding.database_id) return sourceConfig;

  const databaseName = binding.database_name || config.name;
  let database = listDatabases().find(item => item.name === databaseName);
  if (!database) {
    console.log(`未找到 D1 数据库 ${databaseName}，正在自动创建。`);
    runWrangler(['d1', 'create', databaseName], true);
    database = listDatabases().find(item => item.name === databaseName);
  }
  if (!database) throw new Error(`D1 数据库 ${databaseName} 创建后仍无法找到`);

  const generated = {
    ...config,
    d1_databases: databases.map(item => item.binding === 'DB' ? { ...item, database_id: database.uuid } : item)
  };
  await writeFile(deployConfig, `${JSON.stringify(generated, null, 2)}\n`, 'utf8');
  console.log(`使用 D1 数据库 ${database.name}（${database.uuid}）。`);
  return deployConfig;
}

const mode = process.argv[2];
if (!['migrate', 'deploy', 'deploy-domain'].includes(mode)) {
  throw new Error('用法：node scripts/cloudflare.mjs <migrate|deploy|deploy-domain>');
}

const config = await prepareDeploymentConfig();
runWrangler(['d1', 'migrations', 'apply', 'DB', '--remote', '--config', config]);
if (mode === 'deploy') {
  runWrangler(['deploy', '--config', config]);
} else if (mode === 'deploy-domain') {
  const domain = process.argv[3];
  if (!domain) throw new Error('请指定自定义域名，例如：npm run deploy:domain -- diancai.example.com');
  // 独立命令避免 Windows npm 在转发参数时吞掉 Wrangler 的 --domains 选项。
  runWrangler(['deploy', '--config', config, '--domains', domain]);
}
