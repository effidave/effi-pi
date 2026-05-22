 ---
 name: ollama
 description: Run pi against local Ollama models on Windows. Covers the ollama proxy, models.json setup, starting the proxy, pi print/TUI usage, and troubleshooting hangs, 400/500 errors, and context
 overflow.
 ---

 # Ollama (local models with pi)

 Use this skill when the user wants pi to call **local Ollama models** (e.g. `qwen3.5:4b`, `gemma4:e4b`) instead of cloud APIs.

 ## Why a proxy exists

 pi speaks **OpenAI Chat Completions** (`openai-completions` API) with:

 - Multimodal `content` arrays (`[{"type":"text","text":"..."}]`)
 - Large system prompts (AGENTS.md, skills, tools)
 - **Streaming** (`stream: true`)

 Ollama exposes `/v1/chat/completions`, but pi’s full harness payload is large and fragile. A small **local proxy** on port **8000** sits between pi and Ollama:

 | pi | → | proxy `:8000` | → | Ollama `:11434/v1` |

 The proxy (`~/.pi/agent/ollama_proxy.py`):

 - Handles `POST /v1/chat/completions` and `GET /v1/models`
 - Flattens multimodal `content` to plain strings
 - **Strips `tools`** from the Ollama request (reduces context; local models don’t run pi tools well anyway)
 - **Passthrough SSE streaming** when pi requests `stream: true`
 - Logs requests/errors to `~/.pi/agent/proxy_debug.log`

 **Do not** forward to Ollama’s native `/api/chat` for pi traffic — that endpoint returns **400** for pi’s message shape.

 ## Prerequisites

 - **Ollama** installed and running (system tray app or `ollama serve`)
 - **Python 3** on PATH (for the proxy)
 - Models pulled, e.g. `ollama pull qwen3.5:4b`
 - pi provider configured in `~/.pi/agent/models.json` (see below)

 Ollama listens on **`http://127.0.0.1:11434`** (IPv4). Use `127.0.0.1`, not `localhost`, if you see connection oddities.

 ## Configuration (`models.json`)

 Provider entry (already present on this machine):

 ```json
 {
   "providers": {
     "ollama": {
       "baseUrl": "http://127.0.0.1:8000/v1",
       "api": "openai-completions",
       "apiKey": "ollama",
       "compat": {
         "supportsDeveloperRole": false,
         "supportsReasoningEffort": false,
         "supportsUsageInStreaming": false,
         "requiresThinkingAsText": true
       },
       "models": [
         { "id": "qwen3.5:4b", "name": "Qwen 3.5 4B (Local)", "contextWindow": 2048, "maxTokens": 1024 },
         { "id": "gemma4:e4b", "name": "Gemma 4 8B (Local)", "contextWindow": 2048, "maxTokens": 1024 }
       ]
     }
   }
 }
 ```

 - **`baseUrl`** must point at the **proxy** (`:8000/v1`), not directly at Ollama, while using this setup.
 - **`requiresThinkingAsText`**: some models (e.g. Qwen) put output in a `reasoning` field; this helps pi display it.
 - Reload: pi re-reads `models.json` when you open `/model`; no restart required for edits.

 To bypass the proxy (only if pi’s payloads are small and stable), you can set `baseUrl` to `http://127.0.0.1:11434/v1` per [pi models docs](https://pi.dev/docs/latest/models).

 ## Start the proxy

 **Rules:** The proxy must be running before pi calls the `ollama` provider. If pi reports `Connect error` / `not_found`, start the proxy first.

 In a dedicated terminal (leave it open):

 ```bat
 ~/.pi/agent/start_ollama_proxy.bat
 ```

 Or:

 ```bash
 cd ~/.pi/agent && python ollama_proxy.py
 ```

 Health check:

 ```bash
 curl -s http://127.0.0.1:8000/v1/models
 ```

 Expect HTTP 200. Proxy logs: `~/.pi/agent/proxy_debug.log`.

 ## Run pi with Ollama

 ### Quick test (minimal context)

 **Good practice:** For debugging, disable tools and skills so the prompt stays small and loads faster:

 ```bash
 pi -p --provider ollama --model qwen3.5:4b --no-tools --no-skills "Say hello"
 ```

 First request after idle can take **1–3 minutes** while the model loads into GPU/CPU. Allow long timeouts; do not assume a hang until you check logs.

 ### Interactive session

 ```bash
 pi --provider ollama --model qwen3.5:4b
 ```

 Use `/model` to switch between configured Ollama models.

 ### List local models

 ```bash
 ollama list
 ollama ps          # what is loaded now; UNTIL = unload countdown
 ```

 ## Logs and diagnostics

 | Log | Purpose |
 |-----|---------|
 | `~/.pi/agent/proxy_debug.log` | What pi sent; proxy/Ollama errors |
 | `~/AppData/Local/Ollama/server.log` | Ollama load times, truncation, 500s |

 **FYI:** If `ollama ps` shows “about a minute” until unload and using pi does **not** reset that timer, pi is **not** reaching the model (proxy down, wrong `baseUrl`, or request failing before inference).

 Useful checks:

 ```bash
 # Ollama alive
 curl -s http://127.0.0.1:11434/api/tags

 # Direct v1 test (bypass pi)
 curl -s -X POST http://127.0.0.1:11434/v1/chat/completions \
   -H "Content-Type: application/json" \
   -d '{"model":"qwen3.5:4b","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":20}'

 # Proxy test
 curl -s -X POST http://127.0.0.1:8000/v1/chat/completions \
   -H "Content-Type: application/json" \
   -d '{"model":"qwen3.5:4b","messages":[{"role":"user","content":"hi"}],"stream":false,"max_tokens":20}'
 ```

 On Windows, monitor Ollama CPU/memory while loading:

 ```powershell
 Get-Process ollama -ErrorAction SilentlyContinue
 ```

 ## Troubleshooting

 ### `Connect error` / `not_found` from pi

 - Proxy not running → start `start_ollama_proxy.bat`
 - Port 8000 in use by a stale process → kill old `python ollama_proxy.py`, restart

 ### pi hangs / timeout

 - Model still loading (watch `server.log` for `llama runner started`)
 - Prompt too large → use `--no-tools --no-skills` or shorter `--system-prompt`
 - Ollama log: `truncating input prompt` → context exceeds model limit (~4096); reduce harness context or use a smaller model

 ### HTTP 500 from Ollama (often via proxy)

 - Huge system prompt + tools → strip with proxy (tools removed) and/or lower `contextWindow` in `models.json`
 - Client timeout while model thinks → increase wait; check `server.log` for `aborting completion request due to client closing the connection`

 ### HTTP 400 (historical)

 - Caused by forwarding to **`/api/chat`** with pi-shaped messages. Current proxy uses **`/v1/chat/completions`** — if you see 400, confirm `ollama_proxy.py` is the current version and `baseUrl` is
 `:8000/v1`.

 ### Empty pi output but request succeeded

 - Model may return text only in `reasoning`, not `content` — ensure `requiresThinkingAsText: true` in `models.json`.

 ### Ollama app / firewall

 - In the Ollama app, enable **“Allow other services or devices to access Ollama”** if local API calls fail.
 - `ollama serve` logs `OLLAMA_HOST:http://127.0.0.1:11434` — match that in configs.

 ### Stuck Ollama process

 - High CPU/RAM on `ollama.exe` after failed runs: stop stuck process in Task Manager, restart Ollama app or `ollama serve`.

 ## Architecture (reference)

 ```mermaid
 flowchart LR
   pi[pi openai-completions] --> proxy[ollama_proxy.py :8000]
   proxy --> ollama[Ollama :11434 /v1/chat/completions]
 ```

 ## Files on this machine

 | File | Role |
 |------|------|
 | `~/.pi/agent/ollama_proxy.py` | Proxy implementation |
 | `~/.pi/agent/start_ollama_proxy.bat` | Start script (Windows) |
 | `~/.pi/agent/models.json` | pi provider + model entries |
 | `~/.pi/agent/proxy_debug.log` | Proxy request log |

 ## When to use

 - User asks to run pi with Ollama / local models
 - Debugging local inference, hangs, or 400/500 errors with pi + Ollama
 - Setting up a new machine: install Ollama → pull models → start proxy → verify `pi -p`

 ## References

 - pi models: https://pi.dev/docs/latest/models
 - Ollama API: https://github.com/ollama/ollama/blob/main/docs/api.md