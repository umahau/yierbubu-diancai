import { readdir, readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? files(path.join(directory, entry.name)) : path.join(directory, entry.name)))).flat();
}

// 检查浏览器脚本、Worker、测试代码的 JavaScript 语法和中文编码。
for (const directory of ['assets', 'functions', 'scripts', 'tests']) {
  for (const file of await files(path.join(root, directory))) {
    if (!/\.(m?js|css)$/.test(file)) continue;
    const text = await readFile(file, 'utf8');
    if (text.includes('\uFFFD')) throw new Error(`发现无效 UTF-8 字符：${file}`);
    if (/\.m?js$/.test(file)) {
      const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
    }
  }
}
console.log('JavaScript 语法和中文编码检查通过。');
