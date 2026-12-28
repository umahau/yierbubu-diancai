# 一二布布小饭馆

Cloudflare Workers 全栈点菜应用。Worker 直接提供点菜页、管理员页面和 `/api` 接口，D1 保存菜单、设置、订单和推送记录。

## 本地运行

安装 Node.js 22.19 或更新版本后，在项目根目录执行：

```powershell
npm install
npm run dev
```

用下列命令生成会话密钥：

```powershell
node --input-type=module -e "import { randomBytes } from 'node:crypto'; console.log(randomBytes(32).toString('hex'))"
```

访问 `http://localhost:8088/` 打开点菜页，访问 `/admin.html` 打开后台。Wrangler 会先应用本地 D1 迁移。

本地环境变量从项目根目录的 `.env` 读取。至少设置不少于12位的 `ADMIN_PASSWORD` 和不少于32位的 `SESSION_SECRET`。可选设置 `WECOM_WEBHOOK_URL` 以添加初始企业微信群机器人渠道，也可在后台配置机器人。

## 部署到 Cloudflare

1. 登录 Cloudflare 并创建 Workers 项目：

   ```powershell
   npx wrangler login
   npx wrangler d1 create yierbubu-diancai
   ```

   `--update-config` 会把新数据库的 `database_id` 写入 `wrangler.jsonc`。

2. 执行生产数据库迁移：

   ```powershell
   npm run db:migrate:remote
   ```

3. 添加管理员密码、会话密钥和可选的机器人 Webhook：

   ```powershell
   npx wrangler secret put ADMIN_PASSWORD
   npx wrangler secret put SESSION_SECRET
   ```

   如使用环境变量配置企业微信群机器人，可运行 `npx wrangler secret put WECOM_WEBHOOK_URL`。`APP_ORIGIN` 为可选绑定，用于限制浏览器表单提交来源。省略时使用 Worker 自身的访问域名。

4. 部署 Worker 与静态页面：

   ```powershell
   npm run deploy
   ```

以后每次发布运行 `npm run deploy`。运行 `npm run db:migrate:remote` 只会应用尚未执行的迁移。

## 验证

```powershell
npm run check
npm test
npm run deploy
```

## 数据及渠道

- 菜单与推送设置保留版本快照。订单记录菜品和金额快照，后台按每页20笔读取。
- 固定订单编号用于重复提交检查。D1 主键约束保护订单、配置版本和每次推送尝试。
- 后台设置的机器人 Webhook 使用 `SESSION_SECRET` 派生密钥通过 AES-GCM 加密后保存至 D1。更换此密钥后需重新配置机器人渠道。
- 企业微信群机器人以 `markdown_v2` 接收订单；后台支持测试消息和重试失败推送。
- `npm test` 使用 Node.js 内建 SQLite 和本地数据库迁移验证应用逻辑，不连接线上 D1 或真实机器人。
- Worker 首次使用时会在 D1 中创建初始菜单。原平台的 Blob 数据不会自动导入新数据库。

## 许可

项目代码和本文档采用 [MITNC-1.0](LICENSE)。`images/` 内一二布布角色素材及动图的来源和处理方式见 [素材说明](images/SOURCES.md)，这些第三方素材不由本项目代码许可证授权。
