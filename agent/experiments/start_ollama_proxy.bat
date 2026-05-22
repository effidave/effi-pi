@echo off
cd /d "%~dp0"
echo Starting Ollama proxy on http://127.0.0.1:8000 ...
python ollama_proxy.py
