# Render 部署：可选功能配置手册

面向用仓库根目录 `render.yaml`（Blueprint）部署到 Render 的场景。基础部署
（数据库、前后端地址、CORS）见 `render.yaml` 里的注释；本文只讲 **GitHub 登录、
邮件发送、云端 AI、反馈管理员** 这几项可选功能怎么配。

> 自建 VPS 部署请看 [`github-login-and-email-setup.md`](./github-login-and-email-setup.md)，
> 那边的变量填在 GitHub Actions 里，和 Render 不同。

## 为什么这些变量不能写死在 render.yaml

- **机密**（Client Secret、Resend Key、AI Key）绝不能进仓库，只能在 Render 后台填。
- **跟域名绑定的值**（回调地址、发件人）每个部署都不一样：Render 会给服务名加随机
  后缀（例如 `lumo-task-backend-8h1q.onrender.com`），写死必错。
- **必须成组出现的值**：`LUMO_EMAIL_PROVIDER=resend` 只要缺 Key 或发件人，后端就
  **拒绝启动**（`src/lib/email-policy.ts` 的启动守卫）。所以 provider 也不能给默认值。

因此 `render.yaml` 里这些键都是 `sync: false`：Blueprint 创建时会列出来让你填，
不填就是功能关闭，应用照常可用。AI 额度的各个数字不填时用代码里的默认值
（见下文「三、公共 AI 额度」）。

下文用 `<后端域名>` / `<前端域名>` 指代 Render 分配的实际地址（服务页面顶部可见）。

## 先把所有键建好（只需做一次）

Blueprint 创建时，`sync: false` 的键如果没填值，Render **不会**把它们建到服务上，
所以事后在 Environment 页面看不到这些键。一次性补齐的方法：

lumo-task-backend → **Environment → Edit → Add variable 右侧箭头 → Import from .env**，
粘贴下面内容（把 `<后端域名>` 换成实际地址），然后选 **Save only**：

```
LUMO_GITHUB_CLIENT_ID=
LUMO_GITHUB_CLIENT_SECRET=
LUMO_GITHUB_CALLBACK_URL=https://<后端域名>/v1/auth/github/callback
LUMO_EMAIL_PROVIDER=
LUMO_EMAIL_FROM=
LUMO_RESEND_API_KEY=
LUMO_AI_KEY=
LUMO_AI_BASE_URL=
LUMO_AI_MODEL=
LUMO_AI_FREE_MONTHLY_TOKENS=500000
LUMO_AI_UNVERIFIED_MONTHLY_TOKENS=0
LUMO_AI_GLOBAL_MONTHLY_TOKENS=20000000
LUMO_ADMIN_EMAILS=
```

空值等同于未设置（后端对这些变量都先 `trim()` 再判空），功能保持关闭，不会影响启动。
之后只需逐项填值。

## 在 Render 上改变量的方法

服务页 → **Environment** → **Edit** → 填值 → **Save, rebuild, and deploy**。

改完后到 **Logs** 确认新实例打印了 `backend started`。如果只看到
`database configured` 就停住、页面行为还是旧配置，说明新实例没起来、流量还在旧实例：
点 **Manual Deploy → Deploy latest commit** 再部署一次（Turso 迁移约 30 秒）。

## 一、GitHub 登录

`LUMO_GITHUB_CLIENT_ID` 和 `LUMO_GITHUB_CLIENT_SECRET` 两项都填了，登录页才出现「用 GitHub 登录」按钮；
缺任何一项按钮就隐藏。`LUMO_GITHUB_CALLBACK_URL` 不影响按钮是否出现，但强烈建议填上，
否则 GitHub 会用 OAuth App 里登记的默认回调地址。

1. 打开 <https://github.com/settings/developers> → **OAuth Apps** → **New OAuth App**：

   | 字段 | 值 |
   |---|---|
   | Application name | `Lumo Task`（随意） |
   | Homepage URL | `https://<前端域名>` |
   | Authorization callback URL | `https://<后端域名>/v1/auth/github/callback` |

   注意回调地址是 **后端** 域名，不是前端。

2. 创建后复制 **Client ID**；点 **Generate a new client secret**，复制 Secret（只显示一次）。

3. 在 **lumo-task-backend** 的 Environment 填：

   | 变量 | 值 | 机密 |
   |---|---|---|
   | `LUMO_GITHUB_CLIENT_ID` | Client ID | 否 |
   | `LUMO_GITHUB_CLIENT_SECRET` | Client Secret | 是 |
   | `LUMO_GITHUB_CALLBACK_URL` | `https://<后端域名>/v1/auth/github/callback`（与第 1 步一字不差） | 否 |

   同时确认网页版地址：`LUMO_ALLOWED_ORIGINS` 的第一个就是 `https://<前端域名>`（`LUMO_APP_BASE_URL` 留空即可，设了就必须是同一个地址，不能是官网）。登录成功、AI 应用授权页和邮件链接都靠它跳回前端。换域名时只改 `LUMO_ALLOWED_ORIGINS`。

4. 验证：浏览器打开 `https://<后端域名>/v1/auth/github/config`，应返回
   `"githubEnabled":true`；登录页出现 GitHub 按钮，授权后回到前端并进入应用。

### 配了变量但登录页还是没有 GitHub 按钮

按顺序排查：

1. **看后端启动日志**。lumo-task-backend → **Logs**，新实例启动时会打印一行：
   - `github login enabled`：后端已开启，问题在前端（看第 3 步）。
   - `github login disabled`：后面的 `missing` 列出缺了哪些变量名；如果有 `hint`，
     说明你填成了不带 `LUMO_` 前缀的 `GITHUB_CLIENT_ID` 这类名字，后端不会读，要改名。
   - 看不到这行、只停在 `database configured`：新实例没起来，见上面「在 Render 上改变量的方法」。
2. **变量要填在 lumo-task-backend 上**，不是 lumo-task-frontend（静态站点）。
   前端的 Environment 里填 GitHub 变量没有任何作用。
3. **前端连的是不是这个后端**。前端的 `VITE_API_BASE` 是构建时写进去的，必须是
   `https://<后端域名>/v1`。如果它指向另一个后端（比如旧地址），那个后端没配 GitHub，按钮就不会出现。
   改了 `VITE_API_BASE` 之后要重新部署前端。
4. **免费版后端休眠**。免费实例空闲 15 分钟会休眠，唤醒可能要将近一分钟。登录页会自动
   多问几次，按钮可能晚几十秒才出现；刷新页面也可以。

## 二、邮件发送（Resend）

用于邮箱验证和密码重置。不配时邮件被静默丢弃，但注册时给的 recovery code 仍可重置密码，
所以不配也不会把用户锁死。

前提：你需要 **一个自己的域名**。`onrender.com` 不能作为发件域；Resend 的测试发件地址
只能发给你自己的注册邮箱。

1. 在 <https://resend.com> 注册 → **Domains → Add Domain**，按提示在域名 DNS 里加
   SPF、DKIM 记录（建议再加 DMARC），等状态变成 Verified。
2. **API Keys → Create API Key**（权限选 Sending access 即可），复制 `re_...`。
3. 在 **lumo-task-backend** 的 Environment **三项一起** 填：

   | 变量 | 值 | 机密 |
   |---|---|---|
   | `LUMO_EMAIL_PROVIDER` | `resend` | 否 |
   | `LUMO_EMAIL_FROM` | `Lumo <no-reply@你的域名>`（必须在已验证的域下） | 否 |
   | `LUMO_RESEND_API_KEY` | `re_...` | 是 |

4. 验证：在登录页点「忘记密码」或在设置里绑定邮箱，应收到邮件；Logs 里能看到
   `"transport":"resend"`。

## 三、公共 AI 额度（可选）

设置后，每个用户不填自己的 Key 也能用 AI（设置里的「Lumo 公共 AI」），费用记在你的
模型账号上。用户填了自己的 Key 就用自己的，不占公共额度。

额度按 token 计，每月（UTC 自然月）1 日恢复，而且是**硬上限**：每次调用模型前先按
最坏情况（输入估算 + 最多 1024 个输出 token）预扣，同时检查本人额度和全站总额度，
同时发出的多个请求也不会用超；调用结束后按模型实际报告的用量结算。额度用完时，
AI 对话会直接告诉用户"本月额度已用完"，不会报错。

在 **lumo-task-backend** 的 Environment 填：

| 变量 | 值 | 机密 |
|---|---|---|
| `LUMO_AI_KEY` | 公共模型的 API Key（Key 只在后端，不会发到网页、桌面端、数据库或日志） | 是 |
| `LUMO_AI_BASE_URL` | OpenAI 兼容接口地址，例如 `https://你的中转/v1`；不填则用 Anthropic | 否 |
| `LUMO_AI_MODEL` | 该接口上的模型名，例如 `qwen3-vl-8b` | 否 |
| `LUMO_AI_PROVIDER` | 可选，`openai` 或 `claude`；填了 `LUMO_AI_BASE_URL` 时默认 `openai` | 否 |
| `LUMO_AI_FREE_MONTHLY_TOKENS` | 绑定了邮箱或 GitHub 的账号每月额度，默认 `500000` | 否 |
| `LUMO_AI_UNVERIFIED_MONTHLY_TOKENS` | 什么都没绑定的账号每月额度，默认 `0`（先绑定才有免费额度，防批量注册刷额度） | 否 |
| `LUMO_BLOCKED_EMAIL_DOMAINS` | 额外禁止绑定的邮箱域名，逗号分隔（内置已有一份一次性邮箱名单） | 否 |
| `LUMO_SIGNUP_IP_DAILY_LIMIT` | 同一个 IP 每天（UTC）最多注册几个新账号（密码注册和首次 GitHub 登录合计），默认 `10`，`0` 关闭。内网或拿不到的 IP 不限，所以要先设好 `LUMO_CLIENT_IP_HEADER` | 否 |
| `LUMO_AI_USER_DAILY_PERCENT` | 每个账号每天（UTC）最多用掉月额度的百分之几，默认 `20`（不少于 2 万或月额度） | 否 |
| `LUMO_AI_GLOBAL_DAILY_TOKENS` | 全站每天（UTC）最多用多少 token，默认月上限的 1/15 | 否 |
| `LUMO_AI_GLOBAL_MONTHLY_TOKENS` | 全站每月总额度，默认 `20000000`；按预算 ÷ 每 token 价格来定 | 否 |
| `LUMO_AI_CHAT_BUDGET_MS` | 可选。一次 AI 对话所有模型轮次的总时限（毫秒），默认 `40000`；超时就回一句"太慢了"而不是报错。要比 App 的 90 秒等待短 | 否 |

另外两项安全设置（一般不用改）：

| 变量 | 值 | 机密 |
|---|---|---|
| `LUMO_LOGIN_FAIL_LIMIT` | 同一用户名 15 分钟内允许登录失败几次，超过就锁到这 15 分钟结束，默认 `10`；`0` 关闭 | 否 |
| `LUMO_ALLOW_PRIVATE_OUTBOUND` | 服务器上**不要设**。只给桌面版用（允许连本机模型）；生产环境设成 `1` 会在启动日志里告警 | 否 |
| `LUMO_AUDIT_RETENTION_DAYS` | 审计日志（`audit_events` 表，管理员可在 `GET /v1/admin/audit` 查看）保留几天，默认 `180` | 否 |
| `LUMO_AI_REQUEST_RETENTION_DAYS` | AI 调用记录（`ai_requests` 表，只有用量和耗时、不含对话内容，管理员在 `GET /v1/admin/ops/overview` 看汇总）保留几天，默认 `90` | 否 |
| `LUMO_METRICS_TOKEN` | 打开 Prometheus 指标接口 `GET /metrics`，值是一串随机字符，抓取时带 `Authorization: Bearer <这串字符>`。不设时这个接口返回 404，不对外开放。告警在 Prometheus 里配，后端不发告警邮件 | 否 |

改了数字保存后，Render 会重启服务，新额度立即生效。Pro 账号不限额。

## 四、管理员（可选）

`LUMO_ADMIN_EMAILS` 填你的邮箱（多个用逗号分隔）。该邮箱绑定到账号后：

- 「设置 → 关于与支持」里会出现用户反馈的管理入口；
- 「设置 → AI」底部会出现「所有人的 Lumo AI 用量」：全站本月用量、每个账号的用量，
  可以给单个账号设每月额度（或不限）、恢复默认，或者只给本月追加 tokens。
  每次改动都会记下是哪个管理员改的。

## 速查

| 功能 | 需要的变量 | 你需要准备 |
|---|---|---|
| GitHub 登录 | `LUMO_GITHUB_CLIENT_ID` / `_SECRET` / `_CALLBACK_URL` | 一个 GitHub OAuth App |
| 邮件 | `LUMO_EMAIL_PROVIDER` / `LUMO_EMAIL_FROM` / `LUMO_RESEND_API_KEY`（三项同时） | 一个自有域名 + Resend 账号 |
| 公共 AI | `LUMO_AI_KEY` + `LUMO_AI_BASE_URL` + `LUMO_AI_MODEL`（额度和每日上限都可选） | 一个模型 API Key |
| 反馈和 AI 用量管理 | `LUMO_ADMIN_EMAILS` | 你的邮箱，并在账号里绑定它 |
