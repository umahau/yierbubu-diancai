# 一二布布小饭馆

Cloudflare Workers 全栈点菜应用。Worker 直接提供点菜页、管理员页面和 `/api` 接口，D1 保存菜单、设置、订单和推送记录。

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/umahau/yierbubu-diancai)

## 本地运行

安装 Node.js 22.19 或更新版本后，在项目根目录执行：

```powershell
npm install
npm run dev
```

访问 `http://localhost:8088/` 打开点菜页，访问 `/admin.html` 打开后台。Wrangler 会先应用本地 D1 迁移。

本地环境变量从项目根目录的 `.env` 读取。至少设置不少于8位的 `ADMIN_PASSWORD`。`SESSION_SECRET` 可以留空，首次运行时自动生成并保存到本地 D1。可选设置 `WECOM_WEBHOOK_URL` 以添加初始企业微信群机器人渠道，也可在后台配置机器人。

## 部署到 Cloudflare

项目使用 Worker 静态资源和 D1 数据库。Cloudflare 部署时会先运行 `npm run build` 生成 `dist/`，再由 `npm run deploy` 执行远程 D1 迁移并发布 Worker。两种网页部署方式都需要配置下列运行时变量：

| 变量 | 是否必填 | 说明 |
| --- | --- | --- |
| `ADMIN_PASSWORD` | 必填 | 后台登录密码，至少8位。请设置自己的强密码。 |
| `SESSION_SECRET` | 可选 | 会话签名与推送凭据加密密钥。留空时首次运行自动生成并保存到 D1。手动设置时至少32位。 |
| `WECOM_WEBHOOK_URL` | 可选 | 初始企业微信群机器人 Webhook，也可以在部署后从后台添加。 |
| `APP_ORIGIN` | 可选 | 需要固定表单提交来源时填写完整网站源，通常留空。 |

### 方式一：一键部署

1. 点击项目顶部的 **Deploy to Cloudflare** 按钮，登录 Cloudflare，并按提示授权 GitHub 或 GitLab。
2. Cloudflare 会把仓库复制到你的 Git 账号，并在一个页面中让你确认仓库名、Worker 名和 D1 数据库名。
3. 在配置页填写至少8位的 `ADMIN_PASSWORD`。`SESSION_SECRET`、`WECOM_WEBHOOK_URL` 与 `APP_ORIGIN` 可以留空，系统会自动生成和保存会话密钥。不要把示例文件里的中文占位值作为正式密码。
4. 确认部署。Cloudflare 会自动创建并绑定 D1，运行构建、数据库迁移并发布 Worker。无需提前创建数据库、手动生成密钥或执行 SQL。

部署完成后，在 Cloudflare 控制台的 Worker 页面打开 `workers.dev` 地址。后台入口是该地址下的 `/admin.html`。以后修改 Cloudflare 自动创建的那份 Git 仓库并推送，即可触发重新构建和发布。

一键部署会复制一份仓库到你的 Git 账号。当前仓库更新后，旧的部署副本不会自动同步，请按需合并更新。

### 方式二：Cloudflare 网页连接自己的 Git 仓库

适用于已经 Fork 或导入本仓库，希望通过自己的 Git 推送自动部署的情况。

1. 登录 Cloudflare 控制台，进入 **Storage & Databases** 下的 **D1 SQL Database**，创建数据库，例如 `yierbubu-diancai`，然后复制数据库 ID。
2. 在自己的 GitHub 仓库中打开 `wrangler.jsonc`，在 `d1_databases[0]` 中加入刚创建的数据库 ID：

   ```jsonc
   "database_id": "这里填写你的 D1 数据库 ID"
   ```

   保留 `binding` 为 `DB`，保留 `migrations_dir` 为 `migrations`。数据库名称可以自定义，同时修改 `database_name` 即可。
3. 进入 Cloudflare 控制台的 **Workers & Pages**，选择创建应用并导入 Git 仓库，授权并选择自己的仓库。生产分支选择 `main`。
4. Worker 名称保持 `yierbubu-diancai`，与 `wrangler.jsonc` 中的 `name` 一致。如果更改 Worker 名称，配置文件和网页上填写的名称需要一致。
5. 在构建设置中填写或核对：

   | 设置 | 值 |
   | --- | --- |
   | 根目录 | 留空或 `/` |
   | 构建命令 | `npm run build` |
   | 部署命令 | `npm run deploy` |

   部署命令必须保留为 `npm run deploy`。该命令会执行 `wrangler d1 migrations apply DB --remote`，为线上 D1 应用尚未执行的迁移，然后发布 Worker。只用默认的 `npx wrangler deploy` 不会自动建表。
6. 首次创建 Worker 后，打开该 Worker 的 **Settings > Variables and Secrets**，添加至少8位的 `ADMIN_PASSWORD`，类型选择 **Secret**。`SESSION_SECRET` 无需填写，系统会在首次运行时自动生成随机密钥并保存到 D1。可选添加 `WECOM_WEBHOOK_URL` 和 `APP_ORIGIN`。这里添加的是 Worker 运行时变量，不要填到 Build variables 中。
7. 保存并触发部署。完成后访问 Cloudflare 提供的 `workers.dev` 地址，后台入口为 `/admin.html`。

以后每次向 `main` 分支推送都会重新构建、应用新增迁移并部署。若推送只修改了静态页面，仍会执行一次 `npm run build`。同一份 D1 数据会在后续部署中保留。

### 方式三：本地 Wrangler 命令行部署

适合在本地维护项目并使用终端发布：

1. 登录 Cloudflare 并创建 D1 数据库：

   ```powershell
   npx wrangler login
   npx wrangler d1 create yierbubu-diancai --update-config
   ```

   `--update-config` 会把新数据库的 `database_id` 写入 `wrangler.jsonc`。如果数据库已经创建，将它的 `database_id` 填入配置即可，无需重复创建。
2. 添加后台登录密码和可选的机器人 Webhook：

   ```powershell
   npx wrangler secret put ADMIN_PASSWORD
   ```

   无需设置 `SESSION_SECRET`。如需手动指定固定密钥，可运行 `npx wrangler secret put SESSION_SECRET`，值至少32位。如使用环境变量配置企业微信群机器人，可运行 `npx wrangler secret put WECOM_WEBHOOK_URL`。`APP_ORIGIN` 为可选绑定，用于限制浏览器表单提交来源。省略时使用 Worker 自身的访问域名。
3. 构建静态资源，执行线上迁移并部署：

   ```powershell
   npm run build
   npm run deploy
   ```

`npm run deploy` 会先运行 `npm run db:migrate:remote`，再执行 `wrangler deploy`。只需单独执行迁移时运行 `npm run db:migrate:remote`。

## 验证

```powershell
npm run check
npm test
npm run build
```

## 数据及渠道

- 菜单与推送设置保留版本快照。订单记录菜品和金额快照，后台按每页20笔读取。
- 固定订单编号用于重复提交检查。D1 主键约束保护订单、配置版本和每次推送尝试。
- 后台设置的机器人 Webhook 使用 `SESSION_SECRET` 派生密钥通过 AES-GCM 加密后保存至 D1。未手动配置时，Worker 使用系统随机生成并保存在 `runtime_secrets` 表中的密钥，跨请求和重新部署保持一致。手动指定或更换为不同的 `SESSION_SECRET` 后，需重新配置机器人渠道。
- 企业微信群机器人以 `markdown_v2` 接收订单；后台支持测试消息和重试失败推送。
- `npm test` 使用 Node.js 内建 SQLite 和本地数据库迁移验证应用逻辑，不连接线上 D1 或真实机器人。
- Worker 首次使用时会在 D1 中创建初始菜单。原平台的 Blob 数据不会自动导入新数据库。

## 许可

项目代码和本文档采用 [MITNC-1.0](LICENSE)。`images/` 内一二布布角色素材及动图的来源和处理方式见 [素材说明](images/SOURCES.md)，这些第三方素材不由本项目代码许可证授权。
