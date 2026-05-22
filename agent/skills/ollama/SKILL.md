---
name: ollama-local
description: Information about the local llm setup via ollama, including location of logs, available commands etc. Use this skill to configure and debug access to a local LLM using ollama.
---

# Ollama Local LLM Setup
This skill provides information about the local LLM setup using Ollama, including how to check logs, available commands, and troubleshooting tips.

## Useful Commands
`ollama` followed by:
| serve | Start Ollama |
| show | Show information for a model |
| run | Run a model |
| stop | Stop a running model |
| list | List models |
| ps | List running models |
| help | Help about any command |

## Log Location
- App log: `C:/Users/DavidSant/AppData/Local/Ollama/app.log`
- Server log: `C:/Users/DavidSant/AppData/Local/Ollama/server.log`
- pid file: `C:/Users/DavidSant/AppData/Local/Ollama/ollama.pid`

## Available Models

| Model | Size | GPU Usage | Speed | Recommended |
|-------|------|-----------|-------|-------------|
| **qwen3.5:4b** | 3.4 GB | 100% GPU | ~90-120s per pi request | ✅ YES |
| gemma4:e4b | 9.6 GB | 33% GPU / 67% CPU | ~3+ minutes (often times out) | ❌ Too slow |

**Note:** Gemma4 is too large to fit efficiently in Intel Xe's GPU memory, so it falls back to CPU which is very slow. Use **qwen3.5:4b** for local work.

## pi Integration

Add a configuration block to ~/.pi/agent/models.json. **Important: include `"stream": false`** to avoid 500 errors with Vulkan backend:

```json
{
  "providers": {
    "ollama": {
      "baseUrl": "http://localhost:11434/v1",
      "api": "openai-completions",
      "apiKey": "ollama",
      "stream": false,
      "compat": {
        "supportsDeveloperRole": false,
        "supportsReasoningEffort": false
      },
      "models": [
        {
          "id": "qwen3.5:4b",
          "name": "Qwen 3.5 4B (Local)",
          "reasoning": false,
          "input": ["text"],
          "contextWindow": 32768,
          "maxTokens": 4096
        }
      ]
    }
  }
}
```

**Critical config notes:**
- `"stream": false` is required - streaming over Vulkan/Intel Xe causes 500 errors
- `"reasoning": false` - qwen3.5 has built-in thinking/reasoning which adds latency; disable to speed up responses
- Allow **at least 180 seconds** timeout for pi requests with qwen3.5

## Hardware & GPU Acceleration
This Windows machine has an **Intel Xe iGPU** (integrated GPU) with Vulkan backend enabled:

**Environment variables (required):**
```
OLLAMA_INTEL_GPU=1
OLLAMA_VULKAN=1 
```

**GPU Memory:** Intel Xe shares system RAM (~15-16 GB available to GPU)
- qwen3.5:4b fits efficiently (100% GPU offload)
- gemma4:e4b is too large (only ~33% GPU, rest on CPU)

**Important:** The Vulkan backend has issues with HTTP streaming that cause 500 errors. Always use `"stream": false` in pi config.

## Troubleshooting

### Test a Model
Use bash to spawn a test pi process in print mode (required for Ollama - responses are slow):

```bash
# Test qwen3.5 with 3-minute timeout (it needs ~90-120s)
timeout 180 pi --print --no-session --model ollama/qwen3.5:4b "Reply with just: OLLAMA_OK"
```

### Common Issues

**500 errors on chat/completions requests:**
- Cause: Streaming is enabled (default)
- Fix: Add `"stream": false` to ollama provider config in ~/.pi/agent/models.json
- Test: `curl -s http://localhost:11434/v1/chat/completions -H "Content-Type: application/json" -d '{"model": "qwen3.5:4b", "messages": [{"role": "user", "content": "Hi"}], "stream": false}'`

**Requests timeout with pi:**
- Cause: Qwen3.5 takes 90-120+ seconds with pi's system prompt (not streaming overhead)
- Fix: Use `timeout 180` when testing, or ensure pi sessions have sufficient time

**Model loading hangs / very slow:**
- Check with `ollama ps` - model should show 100% GPU usage for qwen3.5
- Monitor logs: `tail -f "C:/Users/DavidSant/AppData/Local/Ollama/server.log"`
- If CPU is running the model instead of GPU, Vulkan acceleration isn't working - check environment variables

**Unload a model:** `ollama stop <model-name>`

### Server Management
- Check running models: `ollama ps`
- View model info: `ollama show qwen3.5:4b`
- Restart Ollama if hung: Find PID in `C:/Users/DavidSant/AppData/Local/Ollama/ollama.pid` and kill it, or restart the app
- Monitor all requests: `tail -f "C:/Users/DavidSant/AppData/Local/Ollama/server.log"`

## Documentation
- [Ollama Documentation](https://docs.ollama.com/).

