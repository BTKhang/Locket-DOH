# Locket Gold — cài đặt VPS

## 1. Yêu cầu
- VPS Ubuntu 22.04 / 24.04, **có IPv4 public**
- Mở port **443** (proxy nhận kết nối từ iPhone)
- Mở port **22** để SSH

## 2. Cài
```bash
apt update && apt install -y python3 python3-venv python3-pip iptables openssl
git clone <repo-cua-ban> /opt/locket-gold   # hoặc scp thư mục mitm/ lên
cd /opt/locket-gold/mitm

chmod +x make-cert.sh start.sh

# Bước 1: tạo CA + lấy base64
./make-cert.sh
# -> copy dòng base64, dán vào Worker biến CA_BASE64

# Bước 2: sửa config.json
nano config.json
#   api_base   = https://doh.tenmien-cua-ban.com
#   proxy_secret = chuỗi random dài (giống hệt secret bên Worker)

# Bước 3: chạy
./start.sh
```

## 3. Chạy nền (systemd)
```ini
# /etc/systemd/system/locket-gold.service
[Unit]
Description=Locket Gold MITM Proxy
After=network.target

[Service]
Type=simple
WorkingDirectory=/opt/locket-gold/mitm
ExecStart=/opt/locket-gold/mitm/start.sh
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
```
```bash
systemctl daemon-reload
systemctl enable --now locket-gold
journalctl -u locket-gold -f
```

## 4. Kiểm tra
```bash
# CA có tồn tại
ls -la certdir/mitmproxy-ca-cert.pem

# iptables có luật chưa
iptables -t nat -L PREROUTING -n | grep 8443

# log rewrite khi user mở Locket
journalctl -u locket-gold -f | grep REWRITE
```

## 5. Gỡ hoàn toàn
```bash
systemctl disable --now locket-gold
iptables -t nat -D PREROUTING -p tcp --dport 443 -j REDIRECT --to-ports 8443
```
