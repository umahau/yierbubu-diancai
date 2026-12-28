import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'dist');
await mkdir(output, { recursive: true });
// 只构建浏览器公开资源，不把 Worker 代码和项目密钥复制到静态目录。
for (const name of ['index.html', 'admin.html', 'assets', 'images', '_headers']) {
  await cp(path.join(root, name), path.join(output, name), { recursive: true });
}
console.log('Workers 静态资源已生成到 dist。');
