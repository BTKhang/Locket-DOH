#!/usr/bin/env bash
# Bật proxy MITM trong suốt (transparent) trên VPS.
# Yêu cầu: Ubuntu 22.04+, chạy bằng root.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
. .venv/bin/activate
pip install -q -r requirements.txt

echo "[*] Bật IP forwarding"
sysctl -w net.ipv4.ip_forward=1 >/dev/null

echo "[*] Cài luật iptables: 443 -> 8443"
iptables -t nat -C PREROUTING -p tcp --dport 443 -j REDIRECT --to-ports 8443 2>/dev/null || \
  iptables -t nat -A PREROUTING -p tcp --dport 443 -j REDIRECT --to-ports 8443

echo "[*] Chạy mitmproxy (transparent@8443)"
exec mitmdump \
  --mode "transparent@8443" \
  --set confdir=./certdir \
  --set connection_strategy=lazy \
  --set stream_large_bodies=2m \
  -s addon.py
