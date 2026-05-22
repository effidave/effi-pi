#!/usr/bin/env python3
"""OpenAI-compatible proxy: pi -> Ollama /v1/chat/completions.

Fixes:
- Routes POST /v1/chat/completions (pi's openai-completions baseUrl + path)
- Flattens multimodal content arrays to strings
- Strips fields Ollama rejects on /api/chat; forwards to /v1 instead
- Passthrough SSE streaming when stream=true
- Logs Ollama error bodies; returns JSON errors to pi
"""

from __future__ import annotations

import http.server
import json
import socketserver
import sys
import time
import urllib.error
import urllib.request
from typing import Any

PORT = 8000
OLLAMA_V1 = "http://127.0.0.1:11434/v1/chat/completions"
LOG_FILE = r"C:\Users\DavidSant\.pi\agent\proxy_debug.log"
REQUEST_TIMEOUT = 600  # local models can be slow on first load


def log(msg: str) -> None:
    line = f"{time.strftime('%Y-%m-%d %H:%M:%S')} {msg}\n"
    with open(LOG_FILE, "a", encoding="utf-8") as f:
        f.write(line)
    print(line, end="")


def flatten_content(content: Any) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict):
                if block.get("type") == "text" and "text" in block:
                    parts.append(str(block["text"]))
                elif "text" in block:
                    parts.append(str(block["text"]))
        return "\n".join(p for p in parts if p)
    return str(content)


def normalize_messages(messages: list[dict]) -> list[dict]:
    """Convert pi/OpenAI messages to a form Ollama /v1 accepts."""
    out: list[dict] = []
    for msg in messages:
        role = msg.get("role", "user")
        if role == "developer":
            role = "system"
        content = flatten_content(msg.get("content", ""))
        entry: dict[str, Any] = {"role": role, "content": content}
        # Drop tool_calls / tool_call_id — local models won't use them
        out.append(entry)
    return out


def build_ollama_payload(data: dict) -> dict:
    payload: dict[str, Any] = {
        "model": data.get("model"),
        "messages": normalize_messages(data.get("messages", [])),
        "stream": bool(data.get("stream", False)),
    }
    # Map OpenAI fields Ollama understands
    if "max_completion_tokens" in data:
        payload["max_tokens"] = data["max_completion_tokens"]
    elif "max_tokens" in data:
        payload["max_tokens"] = data["max_tokens"]
    if "temperature" in data:
        payload["temperature"] = data["temperature"]
    # Do not forward: tools, store, tool_choice (bloat context; qwen may choke)
    return payload


class OllamaProxyHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: Any) -> None:
        log(f"HTTP {fmt % args}")

    def _send_json(self, status: int, body: dict) -> None:
        raw = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def do_GET(self) -> None:
        if self.path in ("/v1/models", "/models"):
            # Minimal models list so pi health checks don't fail
            self._send_json(200, {"object": "list", "data": []})
            return
        self.send_error(404, f"Not found: {self.path}")

    def do_POST(self) -> None:
        if self.path not in ("/v1/chat/completions", "/chat/completions"):
            self.send_error(404, f"Not found: {self.path}")
            return

        length = int(self.headers.get("Content-Length", 0))
        body = self.rfile.read(length).decode("utf-8") if length else ""
        log(f"--- REQUEST {self.path} ({len(body)} bytes) ---")

        try:
            data = json.loads(body) if body else {}
        except json.JSONDecodeError as e:
            self._send_json(400, {"error": {"message": f"Invalid JSON: {e}", "type": "invalid_request_error"}})
            return

        payload = build_ollama_payload(data)
        stream = payload.get("stream", False)

        req = urllib.request.Request(
            OLLAMA_V1,
            data=json.dumps(payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )

        try:
            resp = urllib.request.urlopen(req, timeout=REQUEST_TIMEOUT)
        except urllib.error.HTTPError as e:
            err_body = e.read().decode("utf-8", errors="replace")
            log(f"--- OLLAMA HTTP {e.code} ---\n{err_body[:2000]}")
            try:
                err_json = json.loads(err_body)
            except json.JSONDecodeError:
                err_json = {"error": {"message": err_body or str(e), "type": "ollama_error"}}
            self.send_response(e.code)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(err_json).encode("utf-8"))
            return
        except Exception as e:
            log(f"--- ERROR ---\n{e}")
            self._send_json(502, {"error": {"message": str(e), "type": "proxy_error"}})
            return

        if stream:
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            try:
                while True:
                    chunk = resp.readline()
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
            finally:
                resp.close()
            log("--- STREAM DONE ---")
            return

        resp_body = resp.read().decode("utf-8")
        resp.close()
        log(f"--- RESPONSE ({len(resp_body)} bytes) ---")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(resp_body.encode("utf-8"))))
        self.end_headers()
        self.wfile.write(resp_body.encode("utf-8"))

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization")
        self.end_headers()


class ThreadedHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


def main() -> None:
    server = ThreadedHTTPServer(("127.0.0.1", PORT), OllamaProxyHandler)
    log(f"Ollama proxy listening on http://127.0.0.1:{PORT} -> {OLLAMA_V1}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("Shutting down.")
        server.shutdown()
        sys.exit(0)


if __name__ == "__main__":
    main()
