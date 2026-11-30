#!/usr/bin/env bash
# Tạo Root CA, xuất base64 để dán vào Cloudflare Worker (biến CA_BASE64)
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
  python3 -m venv .venv
fi
# shellcheck disable=SC1091
. .venv/bin/activate
pip install -q --upgrade pip
pip install -q -r requirements.txt

echo "[*] Khởi tạo CA trong ./certdir ..."
timeout 10 mitmdump --set confdir=./certdir --listen-port 18080 -q >/dev/null 2>&1 || true

if [ ! -f certdir/mitmproxy-ca-cert.pem ]; then
  echo "[!] Không tạo được CA. Kiểm tra mitmproxy đã cài chưa." >&2
  exit 1
fi

openssl x509 -in certdir/mitmproxy-ca-cert.pem -outform DER -out rootCA.cer
base64 -w0 rootCA.cer > rootCA.b64

echo
echo "=== XONG ==="
echo "File cài tay cho iOS : $(pwd)/rootCA.cer"
echo "Base64 (dán vào worker):"
echo
cat rootCA.b64
echo
echo
echo "Copy nguyên dòng base64 ở trên -> Cloudflare Dashboard -> Worker -> Settings -> Variables -> CA_BASE64"
