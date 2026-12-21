<a name="readme-top"></a>

<div align="center">
  <img src="https://assets.openhands.dev/logo-whitebackground.png" alt="OpenHands logo" width="340">
  <h1 align="center" style="border-bottom: none">Agent Canvas</h1>
  <p align="center">
    <strong>The self-hosted developer control center for coding agents and automations.</strong>
  </p>
  <p align="center">
    Run OpenHands, Claude Code, Codex, Gemini, Pi, OpenCode, or any ACP-compatible agent across local, remote, and cloud backends.
  </p>
</div>
<div align="center">
  <a href="https://github.com/OpenHands/OpenHands/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/OpenHands/OpenHands/ci.yml?branch=main&style=for-the-badge" alt="CI status"></a>
  <a href="https://www.npmjs.com/package/@openhands/agent-canvas"><img src="https://img.shields.io/npm/v/%40openhands%2Fagent-canvas?style=for-the-badge&logo=npm" alt="npm version"></a>
  <a href="https://docs.openhands.dev/openhands/usage/agent-canvas/backends"><img src="https://img.shields.io/badge/Documentation-000?logo=googledocs&logoColor=FFE165&style=for-the-badge" alt="Documentation"></a>
  <a href="https://go.openhands.dev/slack"><img src="https://img.shields.io/badge/Slack-Join%20the%20community-611f69?logo=slack&logoColor=white&style=for-the-badge" alt="Join us on Slack"></a>
</div>
<div align="center">
  <a href="#quickstart">Quickstart</a> |
  <a href="./docs/README.md">Docs</a> |
  <a href="./docs/SELF_HOSTING.md">Self-Hosting</a> |
  <a href="https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents">ACP Agents</a> |
  <a href="https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt-automations">Automations</a> |
  <a href="https://go.openhands.dev/slack">Slack</a>
</div>
<p align="center">
  <img src="https://assets.openhands.dev/screenshot/automation-preview.png" alt="Agent Canvas automation preview" width="100%">
</p>
<hr>

OpenHands Agent Canvas turns your coding agents into a self-hosted, always-on engineering team. It's a developer control center for starting conversations and automating everyday tasks — like generating reports that publish to Slack or automatically decomposing GitHub issues into tasks.

It runs locally on your machine by default, but can connect to multiple “agent backends”, e.g. running agents in Docker containers, on VMs, or within your company infrastructure. You can optionally choose to run agents on OpenHands Cloud or OpenHands Enterprise infrastructure.

Agent Canvas runs the open source OpenHands agent out-of-the-box, but can use third-party agents such as Claude Code, Codex, Gemini CLI, Pi, and OpenCode.

|                                                                                                                      |                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| [**Self-host your way**](https://docs.openhands.dev/openhands/usage/agent-canvas/backend-setup/vm)                   | Run agents locally, in Docker, on VMs, or anywhere you can run an agent server backend                                                   |
| [**Switch between different backends**](https://docs.openhands.dev/openhands/usage/agent-canvas/backends)            | Switch between local, remote, and cloud agents without losing focus                                                                      |
| [**Create automations**](https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt-automations)               | Create automations and workflows that integrate with Slack, GitHub, Linear, and more. Run on a schedule or in response to webhook events |
| [**Integrate with the tools you use**](https://docs.openhands.dev/openhands/usage/agent-canvas/prebuilt-automations) | Connect your automations with third-party services like Slack, GitHub, Notion, and more to automate workflows                            |
| [**Bring your own model**](https://docs.openhands.dev/openhands/usage/settings/llm-settings#llm-profiles)            | Use with any LLM                                                                                                                         |
| [**Use with any agent**](https://docs.openhands.dev/openhands/usage/agent-canvas/acp-agents)                         | Use with OpenHands, Claude Code, Codex, Gemini, Pi, OpenCode, or any agent with Agent-Client Protocol (ACP).                             |

If you have questions or feedback, please open a GitHub issue or join the [#proj-agent-canvas channel in Slack](https://openhands.dev/joinslack).

## Quickstart

You can install OpenHands to run agents on any machine: on your laptop, on a dedicated computer like a Mac Mini,
or on a server in the cloud.

The most powerful way to run OpenHands is on a server in the cloud. This allows your agents to continue running
even when your laptop is shut, and makes it easier to trigger your agents through third-party services
like Slack, GitHub, and Datadog. See [SELF_HOSTING.md](docs/SELF_HOSTING.md) for details, especially with respect to security hardening.

Notably, you can run the backend in _multiple different environments_, and switch between
them from the same Agent Canvas frontend. E.g. you can share an Agent Server with your team for agents doing
code review and dependency updates, then have your personal agents running on your laptop.

### Option 1: Without a Sandbox

> [!WARNING]
> This runs the agent-server directly on the machine you're installing on — the agent will have full access to your filesystem!

**Prerequisites**: [Node.js](https://nodejs.org/) 24 or later, `uv`

```sh
npm install -g @openhands/agent-canvas
agent-canvas
```

The `agent-canvas` command starts the full local stack by default. You can also split it when you want to run pieces separately:

```sh
agent-canvas --frontend-only  # static frontend + ingress only
agent-canvas --backend-only   # agent server + automation backend + ingress only
```

When the startup summary shows `Main UI: http://localhost:8000/`, open [http://localhost:8000](http://localhost:8000).

**Windows (PowerShell):** the same commands work on Windows; see [README.windows.md](./README.windows.md#option-1-without-a-docker-sandbox-windows-powershell) for the PowerShell prerequisites and first-run notes.

### Option 2: With a Docker Sandbox

Install Docker Desktop on macOS/Windows, or Docker Engine/Docker Desktop on Linux.
Windows users can follow the [PowerShell quickstart](./README.windows.md).

The steps below are for macOS and Linux. A named Docker volume stores settings,
secrets, and conversations; projects are mounted at `/projects`.

**1. Prepare a workspace**

```sh
export PROJECTS_PATH="$HOME/projects"  # directory containing your project folders
mkdir -p "$PROJECTS_PATH"
```

On **Linux Docker Engine**, uid 10001 inside the container must be able to read
and write the workspace and its existing files. Grant that user access using
appropriate ownership or ACLs for your system. For a dedicated workspace you are
comfortable sharing with all local users, the following is another option:

```sh
find "$PROJECTS_PATH" -type d -exec chmod a+rwX {} +
find "$PROJECTS_PATH" -type f -exec chmod a+rw {} +
```

These commands grant all host users access to the workspace. Keep it separate
from `~/.openhands` and other sensitive data. Docker Desktop on macOS/Windows
handles bind-mount permissions, so those commands are normally unnecessary.

**2. Start Agent Canvas**

```sh
docker run -it --rm \
  -p 127.0.0.1:8000:8000 \
  -e AGENT_CANVAS_ALLOW_LAN_SESSION_KEY=true \
  -v openhands-state:/home/openhands/.openhands \
  -v "${PROJECTS_PATH}:/projects" \
  ghcr.io/openhands/agent-canvas:1.57.0 # x-release-please-version
```

Open [http://localhost:8000/canvas](http://localhost:8000/canvas). Reuse
`openhands-state` to retain state across container removals. A fresh volume does
not contain existing `~/.openhands` data; inspect or back it up with
`docker volume inspect openhands-state`.

<details>
<summary>Linux permission troubleshooting and existing state</summary>

If startup reports `Permission denied`, check access to the path named in the
error. On SELinux hosts, check whether the bind mount needs a `:z` or `:Z` label.
If you bind-mount existing `~/.openhands` state instead of the named volume,
uid 10001 needs access to its directories, existing key files and automation
database. Grant access using ownership or ACLs while keeping keys private.
Making state directories writable by all users can let another local user
replace the session key; do not use recursive world-writable permissions there.

Keep the default container user. An override can make the browser configuration
directory inaccessible. If you override the user, configure a writable
`XDG_CONFIG_HOME` and ensure state and workspace mounts are accessible.

</details>

> [!NOTE]
> The entrypoint stops the container with exit code 1 when the Agent Server stops answering
> its `/alive` check for about 30 seconds, so a crash or hang fails visibly instead of leaving
> a container that returns 502 for every request.
> Automatic recovery needs a restart policy: use `--restart unless-stopped` instead of
> `--rm`, or `restart: unless-stopped` in Docker Compose.

The agent will be able to access any project under `PROJECTS_PATH`.

When the container logs report `All services started`, OpenHands is ready. Open [http://localhost:8000/canvas](http://localhost:8000/canvas).

### Option 3: With Multiple Docker Sandboxes

Run each new conversation in its own Docker container, with its own Agent Server and tools. This is useful for running several agents concurrently. Canvas and the outer Agent Server run on your host and route conversation requests to the containers.

**Prerequisites**: Node.js 24 or later, `uv`, and a running Docker Desktop (macOS) or Docker Engine/Desktop (Linux). The user starting Canvas must be able to run `docker` commands.

**macOS / Linux:**

```sh
npm install -g @openhands/agent-canvas
OH_CONVERSATION_RUNTIME=docker agent-canvas
```

Open [http://localhost:8000](http://localhost:8000) and start a new conversation. Existing local conversations are not converted. Each container mounts its conversation's workspace and persisted state, so workspace files and conversation history survive container replacement. Conversations using the same host workspace still share those files; choose separate directories or worktrees to avoid conflicting edits.

This setting isolates conversation execution; it does not move the entire Canvas or automation service into a sandbox. For Windows, see [README.windows.md](./README.windows.md#option-3-with-multiple-docker-sandboxes-wsl-2).

### Option 4: From Source

> [!WARNING]
> This runs the agent-server directly on the machine you're installing on — the agent will have full access to your filesystem!

**Prerequisites**: [Node.js](https://nodejs.org/) 24 or later, npm 11.12.1 (the repository pin), `uv` (for running the agent server via `uvx`)

Check `npm --version` before resolving dependencies. The seven-day release-age
filter (`npm install --min-release-age=7`) requires npm >=11.10; older versions
do not enforce it. Use `npm ci` to replay the committed lockfile. This npm
requirement is for contributor dependency resolution, not for installing the
published Canvas package.

```sh
git clone https://github.com/OpenHands/OpenHands.git
cd OpenHands
npm ci
npm run dev
```

When the startup summary shows `Main UI: http://localhost:8000/`, open [http://localhost:8000](http://localhost:8000).

---

### Next steps

1. Follow the [First Time Setup guide](https://docs.openhands.dev/openhands/usage/agent-canvas/first-time-setup) to choose an agent, verify your backend, configure an LLM, and start working.
2. Optionally [configure additional LLM profiles](https://docs.openhands.dev/openhands/usage/settings/llm-settings#llm-profiles) or [add another backend](https://docs.openhands.dev/openhands/usage/agent-canvas/backends), such as a remote Agent Server or OpenHands Cloud.

Local (`npx` / `npm run dev`) listeners bind **loopback only** (`127.0.0.1`) so the auto-injected session key is not reachable from other machines on the network. To listen on all interfaces, pass `--host 0.0.0.0` (or set `OH_BIND_HOST`); the session key is then **not** injected and the UI uses the same API-key entry screen as `--public`. A loopback listener answers only to loopback `Host` and `Origin` names (DNS-rebinding protection); to reach it through ngrok or a reverse proxy that forwards its public hostname, list that hostname in `OH_ALLOWED_HOSTS` (comma-separated, e.g. `OH_ALLOWED_HOSTS=abc.ngrok.app`).

Docker listens on all container interfaces so port publishing works, but does not inject its session key into HTML by default. The quickstart above explicitly enables injection while publishing the host port on `127.0.0.1` only. If you publish Docker on a LAN or public interface, omit `AGENT_CANVAS_ALLOW_LAN_SESSION_KEY` and enter the API key in the UI. Set `LOCAL_BACKEND_API_KEY` to a strong value, or retrieve the generated value with `docker exec <container> sh -c 'cat "$STATE_DIR/api-key.txt"'`. For internet-facing installs, follow [self-hosting](./docs/SELF_HOSTING.md).

# Architecture

Agent Canvas is powered by the [OpenHands Agent Server](https://github.com/OpenHands/software-agent-sdk/tree/main/openhands-agent-server/openhands/agent_server), a REST API for running multiple agents on a single machine. Each Agent Server runs on a single host/port; the Agent Canvas can connect to multiple Agent Servers and easily flip between them.

You can run an Agent Server anywhere:

- Directly on your laptop (be careful!)
- On a dedicated machine like a Mac Mini
- On a virtual machine in the cloud
- Inside OpenHands Cloud (our commercial offering)

The Agent Server is often paired with an [Automation Server](https://github.com/OpenHands/automation), which lets you set up agents that run on a schedule or in response to events.

<img width="1456" height="1258" alt="image" src="https://github.com/user-attachments/assets/cb6de6f5-ac30-4d04-a76a-b5c259f0c163" />

### Repository boundaries

Agent Canvas is part of a multi-repository OpenHands system. Changes should go to the repository that owns the behavior:

| Repository                                                                        | Responsibility                                                                                            |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| [`OpenHands/OpenHands`](https://github.com/OpenHands/OpenHands)                   | Agent Canvas frontend, user-facing control center, backend selection, and local-stack orchestration.      |
| [`OpenHands/software-agent-sdk`](https://github.com/OpenHands/software-agent-sdk) | Python SDK, Agent Server, agents, tools, conversations, workspaces, events, and the canonical server API. |
| [`OpenHands/typescript-client`](https://github.com/OpenHands/typescript-client)   | Browser-compatible TypeScript client for the Agent Server API.                                            |
| [`OpenHands/automation`](https://github.com/OpenHands/automation)                 | Automation definitions, scheduling, webhooks, run history, and dispatching.                               |

The Agent Server API is implemented by the SDK and consumed through the TypeScript client by Agent Canvas. The automation service decides when work runs and dispatches conversations to the Agent Server/SDK, which decides what runs. See [`AGENTS.md`](./AGENTS.md) for contributor-specific boundaries and the required custom code-review guide.

## Server Deployment

Deploy Agent Canvas on a server so other machines can reach it. The examples
below use `192.168.15.110` — replace it with your server's address.

**Prerequisites** on the server: [Node.js](https://nodejs.org/) 24 or later
and `uv`.

**1. Install and build**

```sh
git clone https://github.com/OpenHands/OpenHands.git
cd OpenHands
npm ci
npm run build
```

**2. Start with the startup script**

[`scripts/agent-canvas-start.sh`](./scripts/agent-canvas-start.sh) launches the
stack detached and binds all interfaces by default (`--host 0.0.0.0 --port 5174`).
Because the listener is not loopback, the session key is **not** injected into
the frontend, so users paste it in the UI on first load:

```sh
./scripts/agent-canvas-start.sh

# Override host/port, or pin your own stable key:
OH_START_HOST=0.0.0.0 OH_START_PORT=8000 ./scripts/agent-canvas-start.sh
LOCAL_BACKEND_API_KEY=$(openssl rand -base64 32) ./scripts/agent-canvas-start.sh

# Skip the API key entry screen on a non-loopback bind (only behind a VPN,
# firewall, or a reverse proxy that does not expose the port directly):
OH_START_ALLOW_LAN_SESSION_KEY=1 ./scripts/agent-canvas-start.sh
OH_START_ALLOW_LAN_SESSION_KEY=1 LOCAL_BACKEND_API_KEY='Q6aZB2nNCzVCTGK+tWm+h9hpfckZNxF2b0GtawjD0Fg='   bash scripts/agent-canvas-start.sh
```

Reuse one pinned `LOCAL_BACKEND_API_KEY` value across restarts instead of
generating a new one each time; a fresh key invalidates the copy the browser
saved, so users get the entry screen again. When it is unset, the launcher
generates one key and persists it to `~/.openhands/agent-canvas/api-key.txt`.

Logs are written to `~/.openhands/agent-canvas/agent-canvas.log`; stop the stack
with [`scripts/agent-canvas-stop.sh`](./scripts/agent-canvas-stop.sh).

On Windows, use the PowerShell equivalents
[`scripts/agent-canvas-start.ps1`](./scripts/agent-canvas-start.ps1) and
[`scripts/agent-canvas-stop.ps1`](./scripts/agent-canvas-stop.ps1). They take the
same environment variables; stderr is logged to a separate
`agent-canvas.log.err.log` because `Start-Process` cannot merge the two streams.

```powershell
powershell -ExecutionPolicy Bypass -File scripts\agent-canvas-start.ps1
$env:OH_STOP_PORTS = "8000 18000 18001"; .\scripts\agent-canvas-stop.ps1
```

**3. Read the key and open the UI**

Keys are stored under `$HOME/.openhands/agent-canvas/` (as `root`:
`/root/.openhands/agent-canvas/`):

```sh
cat ~/.openhands/agent-canvas/api-key.txt                 # /root/.openhands/agent-canvas/api-key.txt
cat ~/.openhands/agent-canvas/automation-kv-secret.txt    # /root/.openhands/agent-canvas/automation-kv-secret.txt
```

Open the ingress port (`5174` in this example; default `8000`), then browse to
the server from any machine on the network:

```sh
sudo ufw allow 5174/tcp
```

Open [http://192.168.15.110:5174](http://192.168.15.110:5174) and paste the API
key. An explicit `LOCAL_BACKEND_API_KEY` takes precedence over the persisted
file; deleting `api-key.txt` rotates a generated key. For an internet-facing
deploy, add TLS and hardening per the
[self-hosting guide](./docs/SELF_HOSTING.md).

## More documentation

- [Documentation index](./docs/README.md)
- [Architecture overview](./docs/architecture.md)
- [Development guide](./docs/DEVELOPMENT.md), including [embedding Canvas components in a host app](./docs/DEVELOPMENT.md#css-isolation-and-host-app-customization) (load `@openhands/agent-canvas/styles.css` once next to the component imports)
- [Self-hosting guide](./docs/SELF_HOSTING.md)
