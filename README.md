# Yan_claude_code

Claude Code CLI with GitHub Copilot authentication support, custom green theme, and rebranded as **Yan_claude_code**. Use Claude and GitHub Copilot models from your terminal via your existing Copilot subscription.

## How It Works

This project wraps the official Claude Code CLI (v2.1.88) with a **local proxy** that translates Anthropic API calls into OpenAI-compatible format and routes them through GitHub Copilot's inference API.

```
┌──────────────┐     Anthropic format     ┌────────────────┐     OpenAI format     ┌──────────────┐
│  Claude Code  │ ──────────────────────► │  Copilot Proxy  │ ──────────────────► │  Copilot API  │
│  (original)   │ ◄────────────────────── │  (localhost)    │ ◄────────────────── │  (GitHub)     │
└──────────────┘                          └────────────────┘                      └──────────────┘
```

## Quick Start

### 1. Install

```bash
cd claude-code-copilot
npm install
npm run build
```

### 2. Login to GitHub Copilot

```bash
npm run auth login
```

This opens a browser for GitHub device code authentication (same flow as `gh auth login`).

### 3. Launch

```bash
npm start
```

This automatically:
1. Starts the Copilot proxy on a random port
2. Launches Claude Code pointing at the proxy
3. Cleans up both processes on exit

### Alternative: Use an existing GitHub token

```bash
# If you already have a GitHub token
export COPILOT_GITHUB_TOKEN=$(gh auth token)
npm start
```

## Commands Reference

### npm scripts

| Command | Description |
|---------|-------------|
| `npm run build` | Build the Copilot proxy and auth CLI |
| `npm start` | Launch Claude Code with Copilot (all-in-one) |
| `npm run auth login` | Authenticate with GitHub Copilot |
| `npm run auth logout` | Remove stored credentials |
| `npm run auth status` | Check authentication status |
| `npm run auth token` | Print raw Copilot API token (for scripting) |
| `npm run proxy` | Start the proxy server standalone |

### Advanced: Run proxy separately

If you want to run the proxy and Claude Code independently:

```bash
# Terminal 1: Start the proxy
npm run proxy

# Terminal 2: Launch Claude Code (or any Anthropic SDK client)
ANTHROPIC_BASE_URL=http://127.0.0.1:18888 \
ANTHROPIC_AUTH_TOKEN=copilot-proxy \
ANTHROPIC_API_KEY=copilot-proxy \
claude
```

## Environment Variables

| Variable | Description |
|----------|-------------|
| `COPILOT_GITHUB_TOKEN` | GitHub token (highest priority) |
| `GH_TOKEN` | GitHub token (fallback) |
| `GITHUB_TOKEN` | GitHub token (lowest priority) |
| `COPILOT_PROXY_PORT` | Custom proxy port (default: 18888) |
| `ANTHROPIC_MODEL` | Override the model sent to Copilot |
| `ANTHROPIC_AUTH_TOKEN` | Set to `copilot-proxy` to bypass Claude onboarding |

## Available Models (via Copilot)

These models are available through the Copilot API depending on your subscription:

**Claude Models:**
`claude-sonnet-4.6`, `claude-sonnet-4.5`, `claude-sonnet-4`, `claude-opus-4.6`, `claude-opus-4.5`, `claude-haiku-4.5`

**GPT Models:**
`gpt-4o`, `gpt-4.1`, `gpt-4.1-mini`, `o1`, `o1-mini`, `o3-mini`, `o4-mini`

> **Note:** The proxy automatically maps Claude Code's dash-separated model names to Copilot's dot-separated format (e.g. `claude-sonnet-4-5` → `claude-sonnet-4.5`).

### Switching Models

```bash
# Via environment variable
ANTHROPIC_MODEL=claude-sonnet-4-5 npm start
ANTHROPIC_MODEL=claude-opus-4-6 npm start
ANTHROPIC_MODEL=gpt-4o npm start

# Via CLI flag
npm start -- --model claude-sonnet-4-5

# Inside interactive session
/model claude-sonnet-4-5
```

## Project Structure

```
claude-code-copilot/
├── launch.mjs                  # All-in-one launcher (npm start)
├── build.mjs                   # esbuild config
├── vendor-cli.js               # Original Claude Code v2.1.88 binary
├── dist/
│   ├── copilot-proxy.mjs       # Local Anthropic→OpenAI proxy server
│   └── copilot-auth.mjs        # Authentication CLI tool
├── src/
│   ├── copilot-proxy.mts       # Proxy server source
│   ├── copilot-auth-cli.mts    # Auth CLI source
│   └── services/copilot/       # Core Copilot integration
│       ├── proxy-fetch.ts      # Proxy-aware fetch (corporate network support)
│       ├── auth.ts             # GitHub Device Code OAuth flow
│       ├── token.ts            # Copilot API token exchange & caching
│       ├── storage.ts          # GitHub token persistence (~/.claude-code-copilot/)
│       ├── adapter.ts          # Anthropic ↔ OpenAI message format translator
│       └── index.ts            # Re-exports
└── vendor/ripgrep/             # Bundled ripgrep binaries
```

## How Authentication Works

1. **Device Code Flow** — You run `npm run auth login`, visit github.com/login/device, enter a code
2. **Token Exchange** — The GitHub token is exchanged for a short-lived Copilot API token via `api.github.com/copilot_internal/v2/token`
3. **Token Caching** — Copilot API tokens are cached in `~/.claude-code-copilot/copilot-token.json` with auto-refresh before expiry
4. **Proxy Translation** — The local proxy accepts Anthropic SDK requests, translates to OpenAI format, and forwards to Copilot

## Requirements

- **Node.js** ≥ 18
- **GitHub Copilot subscription** (Individual, Business, or Enterprise)

## Corporate Proxy Support

If you're behind a corporate proxy, set the standard proxy environment variables:

```bash
export http_proxy=http://your-proxy:port
export https_proxy=http://your-proxy:port
```

All GitHub API calls (device code auth, token exchange, Copilot API) will automatically route through the proxy.

## Credits

- Based on [Claude Code](https://github.com/anthropics/claude-code) by Anthropic
- GitHub Copilot integration inspired by [OpenClaw](https://github.com/nicepkg/openclaw)
