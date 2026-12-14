# Connect AI apps to Lumo (MCP)

Lumo has an [MCP](https://modelcontextprotocol.io) server, so AI apps such as
Claude, ChatGPT, Cursor and Claude Code can read and manage your tasks.

**MCP address:** `https://task.lumoryxr.com/mcp`
(on another deployment it is the API's address with `/mcp` instead of `/v1`;
Account → Connected AI apps in the web app shows it with a Copy button).

You sign in with your Lumo account in the browser and choose what the app may
do. There is no API key to create or paste.

## 中文速览

1. 在 AI 应用里添加一个「自定义连接器 / MCP 服务器」，地址填 `https://task.lumoryxr.com/mcp`，登录方式选 OAuth（如果要选注册方式，选「自动注册 / DCR」）。
2. 浏览器会打开 Lumo：登录后选择「只读」或「读写」，点「允许」。
3. 回到 AI 应用就能用了。随时可以在 Lumo 网页版「账号 → 已连接的 AI 应用」里断开。

## What an app can do

| Access | Tools |
|--------|-------|
| Read only | `list_tasks`, `search_tasks`, `list_completed`, `get_recommended_task`, `get_focus_stats`, `list_people` |
| Read and change (adds) | `create_task`, `batch_create_tasks`, `update_task`, `complete_task`, `uncomplete_task`, `delete_task`, `generate_today_plan`, `reorganize_matrix`, `create_person`, `update_person`, `delete_person` |

`delete_task` and `delete_person` are marked destructive, so apps that honour
MCP's hints ask before calling them. A read-only connection doesn't see the
change tools and can't call them. Nothing an app does uses your Lumo AI quota:
the app's own model does the thinking.

Account, password, email and sign-in settings are never reachable over MCP.

## Claude (claude.ai and the desktop app)

1. Open **Customize → Connectors** (`claude.ai/customize/connectors`).
2. Click **+ Add → Add custom connector**, paste the MCP address and click **Continue**.
3. Sign-in method: **OAuth**. If Claude asks how it should register, pick
   **Automatic registration (DCR)**. Click **Add**, then **Connect**.
4. Lumo opens: sign in, choose the access, click **Allow**.
5. In a chat, turn Lumo on under **+ → Connectors**.

On Team and Enterprise plans an owner adds the connector under Organization
settings → Connectors first.

## ChatGPT

Custom MCP servers are added on the web (they may need developer mode,
depending on your plan and workspace):

1. Open `chatgpt.com/plugins`, click **+ → Add custom MCP server**.
2. Name it Lumo, enter the MCP address, choose **OAuth**.
3. Confirm the warning, create it, then install it and follow the sign-in.

## Claude Code

```bash
claude mcp add --transport http lumo https://task.lumoryxr.com/mcp
```

Then run `/mcp` inside Claude Code and choose **Authenticate** for lumo. The
browser opens Lumo's consent page.

## Cursor

Add to `~/.cursor/mcp.json` (or the project's `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "lumo": { "url": "https://task.lumoryxr.com/mcp" }
  }
}
```

Cursor shows a **Login** button next to the server; it opens Lumo.

## Disconnect

Lumo web app → **Account → Connected AI apps → Disconnect**. The app's access
ends at once. Changing your password or deleting the account also ends every
connection.

## For developers

* Transport: Streamable HTTP, stateless. `POST /mcp` takes one JSON-RPC
  message and answers with JSON (`initialize`, `ping`, `tools/list`,
  `tools/call`; notifications get `202`). `GET`/`DELETE /mcp` answer `405`.
  Protocol versions `2025-11-25`, `2025-06-18`, `2025-03-26`.
* Auth: OAuth 2.1 with PKCE (S256), Lumo as its own authorization server.
  Discovery: `/.well-known/oauth-protected-resource/mcp` →
  `/.well-known/oauth-authorization-server`. Dynamic Client Registration at
  `/oauth/register`. Scopes `lumo.read`, `lumo.write`. Access tokens last
  1 hour, refresh tokens 30 days and rotate on use. The `resource` must be the
  MCP address. A 401 carries `WWW-Authenticate: Bearer resource_metadata="…"`.
* Limits per connection: 60 calls a minute, 20 changes a minute.
* Monitoring: `lumo_mcp_tool_calls_total{tool,result}` and
  `lumo_mcp_connections` on `/metrics`; every change made over MCP is in the
  audit log as `mcp.tool.write` (tool name and result, never task text).
* Test with the MCP Inspector: `npx @modelcontextprotocol/inspector`, transport
  "Streamable HTTP", URL as above.
* Code: `backend/src/routes/mcp.ts` (endpoint), `backend/src/lib/mcpTools.ts`
  (which tools, access, hints), `backend/src/lib/oauthServer.ts` and
  `backend/src/routes/oauthServer.ts` (authorization), contract in
  `packages/contracts/src/mcp.ts` and `oauth.ts`.
