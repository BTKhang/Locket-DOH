# Locket Gold — Hướng dẫn cài đặt trên VPS Windows

Bản này dành cho **Windows Server / Windows 10-11 (VPS)**.
Toàn bộ phần proxy MITM đã được chuyển từ *transparent mode (iptables, Linux)* sang
**reverse proxy mode**, vì Windows không có iptables.

> Bản Linux cũ vẫn còn trong `mitm/SETUP.md` nếu sau này bạn đổi sang VPS Linux.

---

## 0. Kiến trúc tổng thể

```
 iPhone của người dùng                Cloudflare                     VPS Windows của bạn
 ─────────────────────                ──────────                     ────────────────────
 1. Mở web, nhập username  ────────►  DoH Worker   (KV: token/ip)
 2. Tải .mobileconfig      ◄────────  /api/register
 3. Cài profile (DNS + CA)
 4. Locket gọi
    api.revenuecat.com  ───────────►  DoH trả A record  ──────────►  TCP 443
                                     = IP VPS của bạn               mitmdump (reverse mode)
                                                                    addon.py sửa JSON
                                                                    ↓
                                                             api.revenuecat.com (thật)
 5. App nhận entitlements= gold, expires = năm 9692  ◄──────────────┘
```

Thành phần:

| Thư mục | Chạy ở đâu | Nhiệm vụ |
|---|---|---|
| `doh-worker/` | Cloudflare Workers | DoH server, sinkhole `api.revenuecat.com` → IP VPS, map IP ↔ user, phát CA |
| `mitm/` | **VPS Windows** | Reverse proxy + sửa response RevenueCat |
| `windows/` | VPS Windows | Script cài đặt / chạy / tự khởi động / kiểm tra |
| `image-worker/` | Cloudflare Workers AI | Bộ lọc ảnh img2img theo khung mẫu |
| `web/` | Cloudflare Pages (hoặc host tĩnh) | Trang cho người dùng |

---

## 1. Cơ chế thật (đọc 2 phút, đừng bỏ qua)

Locket **không** kiểm tra Gold bằng Firestore. Nó dùng **RevenueCat**:

| # | Request | Ghi chú |
|---|---|---|
| 1 | `POST https://api.revenuecat.com/v1/receipts` | gửi receipt App Store |
| 2 | `GET  https://api.revenuecat.com/v1/subscribers/<app_user_id>` | lấy trạng thái Gold |

App đọc `subscriber.entitlements` và `subscriber.subscriptions`.
Hai field này có `ownership_type: PURCHASED` + `expires_date` ở tương lai → Gold bật.

Vì vậy chỉ cần 3 việc:

1. **DNS**: trỏ `api.revenuecat.com` về IP VPS (làm qua DoH → người dùng không phải sửa WiFi)
2. **MITM**: đọc/ghi được HTTPS (Root CA tự tạo, cài vào iPhone)
3. **Rewrite**: mọi entitlement = `PURCHASED`, `expires_date = 9692-01-01`

Đó chính là nội dung `mitm/addon.py`. Ngày đăng ký tuỳ chỉnh (`date`) được ghi vào
`original_purchase_date`, `purchase_date`, `first_seen`.

---

## 2. Điều kiện bắt buộc — kiểm tra TRƯỚC KHI CÀI

### ✅ Checklist

- [ ] VPS Windows, có **quyền Administrator**, vào được bằng RDP
- [ ] **TCP 443 từ Internet phải vào được máy** ← quan trọng nhất, xem 2.1
- [ ] Một **domain** đã trỏ về Cloudflare (bắt buộc, xem 2.2)
- [ ] Tài khoản **Cloudflare** (free plan đủ dùng)
- [ ] Python 3.11+ (script tự cài nếu thiếu)

### 2.1. Điều kiện sống còn: TCP 443

iPhone luôn kết nối tới `api.revenuecat.com` **cổng 443**. DNS chỉ trả về **IP**, không trả về **port**.
Nghĩa là: máy bạn phải nhận được kết nối vào **đúng cổng 443 từ Internet**.

**Nếu VPS của bạn là NAT** (kiểu `103.78.3.222:37282`, tức chỉ được map vài port):

1. Mở panel quản trị của nhà cung cấp VPS
2. Tìm bảng **Port Mapping / NAT / Firewall**
3. Thêm luật: `TCP 443 (public) → 443 (nội bộ)`

Nếu panel **không cho thêm 443**, có 3 hướng:

| Hướng | Chi phí | Ghi chú |
|---|---|---|
| Nhờ support mở 443 | miễn phí | Nhanh nhất, nhiều nhà cung cấp làm được |
| Mua VPS rẻ có IPv4 công khai (~3-5 USD/tháng) | thấp | Chạy thẳng bản Linux `mitm/SETUP.md`, ổn định nhất |
| Cloudflare Spectrum | đắt | Không khuyến nghị cho dự án này |

> ⚠️ Không có 443 thì **không có cách nào** chạy được, vì port do app quyết định,
> không phải do mình.

**Cách kiểm tra 443 đã thông chưa (làm sau khi chạy proxy ở Bước 5):**

Dùng **4G/5G trên điện thoại** (tắt WiFi) mở:

```
https://103.78.3.222/
```

- Thấy **cảnh báo chứng chỉ** (certificate warning) → ✅ 443 đã vào tới máy
- Thấy **"Không thể kết nối"** / treo → ❌ 443 chưa map, quay lại panel NAT

### 2.2. Domain cho DoH

iOS **không chấp nhận** URL `*.workers.dev` làm `ServerURL` trong profile DNS.
Bạn cần một domain thật, gắn vào Cloudflare.

Các lựa chọn:

| Loại | Giá | Thời gian | Ghi chú |
|---|---|---|---|
| Domain `.xyz` / `.top` | ~1-3 USD/năm | 5 phút | Dễ nhất, khuyến nghị |
| `eu.org` (free) | 0 | vài ngày – vài tuần | Free thật, duyệt chậm |
| Domain bạn đã có | 0 | ngay | Thêm zone vào Cloudflare là xong |

Sau khi có domain: **Cloudflare Dashboard → Add a site → nhập domain → chọn Free plan
→ đổi Nameserver ở nhà đăng ký domain theo hướng dẫn của Cloudflare → chờ Active.**

> ⚠️ URL kiểu `https://abc-def.trycloudflare.com` (Cloudflare Quick Tunnel)
> **không dùng được** cho DoH: nó đổi mỗi lần khởi động lại và không gắn được
> custom domain. Chỉ dùng để test tạm.

---

## 3. Bước 1 — Chuẩn bị Windows

1. RDP vào VPS.
2. Mở **PowerShell với quyền Administrator**
   (Start → gõ `powershell` → chuột phải → *Run as administrator*).
3. Kiểm tra cổng 443 có bị chiếm không:

```powershell
Get-NetTCPConnection -LocalPort 443 -State Listen -ErrorAction SilentlyContinue
```

- Không in gì → trống, tốt.
- Có kết quả → xem cột `OwningProcess`, thường là **IIS / World Wide Web Publishing Service**:

```powershell
Get-Process -Id <PID> | Select ProcessName
# nếu là IIS:
Stop-Service W3SVC -Force
Set-Service W3SVC -StartupType Disabled
```

---

## 4. Bước 2 — Chạy script cài đặt

Giải nén `locket-gold.zip` ra (ví dụ `C:\Users\Administrator\Desktop\locket-gold`), rồi:

```powershell
cd C:\Users\Administrator\Desktop\locket-gold\windows
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1
```

Mặc định script cài vào `C:\locket-gold`. Muốn chỗ khác thì thêm `-Root D:\locket-gold`.

**Script sẽ làm:**

1. Copy toàn bộ project → `C:\locket-gold`
2. Tìm Python (nếu thiếu thì cố cài qua `winget install Python.Python.3.12`).
   Nếu vẫn không có, script dừng và in link tải — cài tay rồi chạy lại.
3. Tạo `.venv` + `pip install mitmproxy requests`
4. Khởi động mitmdump 10 giây để **sinh Root CA** → `C:\locket-gold\certs\mitmproxy-ca-cert.pem`
5. Xuất `C:\locket-gold\CA_BASE64.txt` và `C:\locket-gold\rootCA.cer`
6. Copy `windows\config.windows.json` → `mitm\config.json` (nếu chưa có)
7. Thêm firewall rule mở **TCP 443**
8. Kiểm tra 443 có bị chiếm không

Kết thúc sẽ in ra hướng dẫn tiếp theo. Thời gian: **2-5 phút** (tuỳ mạng).

> Nếu `pip install` lỗi: kiểm tra VPS ra được Internet (`ping 1.1.1.1`), và
> Python phải **3.11 trở lên** (mitmproxy yêu cầu).

---

## 5. Bước 3 — Lấy Root CA (base64)

```powershell
Get-Content C:\locket-gold\CA_BASE64.txt -Raw
```

Copy **toàn bộ** chuỗi (một dòng rất dài, ~1.2 KB), dán vào biến `CA_BASE64` của Worker ở Bước 7.

File `C:\locket-gold\rootCA.cer` là bản DER — dùng để cài tay lên iPhone nếu cần.

> Đây là **chìa khoá vạn năng**: ai cài CA này vào máy thì proxy của bạn đọc được
> toàn bộ traffic HTTPS của máy đó. Không phát tán công khai.

---

## 6. Bước 4 — Sửa `config.json`

```powershell
notepad C:\locket-gold\mitm\config.json
```

Ba chỗ cần sửa:

```json
{
  "api_base": "https://doh.tenmien-cua-ban.com",
  "proxy_secret": "chuoi-random-dai-giong-het-ben-worker",
  "accept_any_host": true,
  ...
}
```

- `api_base` — domain của DoH Worker (chưa có thì điền tạm, quay lại sau cũng được)
- `proxy_secret` — chuỗi random dài. Tạo bằng:

```powershell
-join ((48..57) + (97..122) | Get-Random -Count 48 | % {[char]$_})
```

Chuỗi này phải **giống hệt** secret `PROXY_SECRET` bạn đặt ở Worker (Bước 7.4).

- `accept_any_host` — **phải để `true`** trên Windows.
  Lý do: ở reverse mode mitmproxy ghi đè `Host` thành upstream, nên addon
  không thể so khớp `api.revenuecat.com` nữa; nó khớp theo path thay thế.

Các khoá còn lại:

| Khoá | Ý nghĩa |
|---|---|
| `default.date` | ngày đăng ký mặc định khi không nhận diện được user |
| `default.version` | `original_application_version` |
| `default.expires` | hạn Gold, `9692-…` = vĩnh viễn |
| `fallback_mapping` | dùng khi không gọi được `product_entitlement_mapping` |
| `log_rewrites` | bật/tắt log mỗi lần sửa response |

---

## 7. Bước 5 — Chạy thử proxy

```powershell
powershell -ExecutionPolicy Bypass -File C:\locket-gold\windows\start-mitm.ps1
```

Cửa sổ này phải **để mở**. Log ghi vào `C:\locket-gold\logs\mitm.log`.

Kiểm tra:

```powershell
# 1. Cổng 443 đang nghe?
Get-NetTCPConnection -LocalPort 443 -State Listen

# 2. Gọi thử từ chính máy
curl.exe -k https://127.0.0.1/v1/subscribers/selftest -H "Host: api.revenuecat.com"
```

Kỳ vọng: `curl` treo ~1-2 giây rồi trả về JSON có `"x-locket-gold"` hoặc body
chứa `"expires_date":"9692-01-01T01:01:01Z"`.

Xem log:

```powershell
Get-Content C:\locket-gold\logs\mitm.log -Tail 20
```

Dòng cần thấy:

```
locket-gold addon loaded | sinkhole=api.revenuecat.com | api=https://doh.tenmien-cua-ban.com
locket-gold REWRITE /v1/subscribers/xxx ip=1.2.3.4 user=nguyenvana date=2022-03-01T01:01:01Z ents=1
```

Sau đó **test 443 từ điện thoại dùng 4G** như mục 2.1.

---

## 8. Bước 6 — Chạy nền, tự khởi động cùng Windows

```powershell
powershell -ExecutionPolicy Bypass -File C:\locket-gold\windows\install-service.ps1
```

Script tạo Scheduled Task tên `LocketGoldMITM`, chạy bằng `SYSTEM`, khởi động cùng máy,
tự chạy lại nếu mitmdump chết (vòng lặp trong `start-mitm.ps1`).

Kiểm tra sức khoẻ bất cứ lúc nào:

```powershell
powershell -ExecutionPolicy Bypass -File C:\locket-gold\windows\check-status.ps1
```

Nó in: trạng thái task, 443 có listening không, config đã sửa chưa, CA có chưa,
log 20 dòng cuối, và số dòng `REWRITE`.

Gỡ:

```powershell
powershell -ExecutionPolicy Bypass -File C:\locket-gold\windows\uninstall-service.ps1
```

---

## 9. Bước 7 — Cloudflare Worker DoH

### 9.1. Cài wrangler (trên VPS Windows)

```powershell
# cần Node.js 18+ : https://nodejs.org  (hoặc winget install OpenJS.NodeJS.LTS)
npm install -g wrangler
wrangler login
```

Trình duyệt mở ra → đăng nhập Cloudflare → Allow.

> Không muốn cài Node? Xem **Phụ lục A** — làm hoàn toàn trên Dashboard web.

### 9.2. Tạo KV namespace

```powershell
cd C:\locket-gold\doh-worker
wrangler kv namespace create LG_KV
```

Copy `id = "..."` in ra, dán vào `wrangler.toml`:

```toml
[[kv_namespaces]]
binding = "LG_KV"
id = "id-vua-copy"
```

### 9.3. Sửa `wrangler.toml`

```toml
[vars]
PROXY_IP = "103.78.3.222"          # IP công khai của VPS Windows
SINKHOLE_HOSTS = "api.revenuecat.com"
DEFAULT_APP_VERSION = "9692"
CA_BASE64 = "dan-chuoi-tu-CA_BASE64.txt-vao-day"
```

`PROXY_IP` **phải là IPv4 công khai**, không kèm port, không kèm dấu `/`.

### 9.4. Đặt secret

```powershell
wrangler secret put PROXY_SECRET
# dán đúng chuỗi bạn đã điền vào mitm/config.json
```

### 9.5. Deploy

```powershell
wrangler deploy
```

### 9.6. Gắn custom domain (bắt buộc)

Cloudflare Dashboard → **Workers & Pages** → `locket-gold-doh`
→ **Settings → Domains & Routes → Add → Custom domain**
→ nhập `doh.tenmien-cua-ban.com` → Add.

Chờ 1-2 phút tới khi trạng thái **Active**.

### 9.7. Kiểm tra Worker

```powershell
curl.exe https://doh.tenmien-cua-ban.com
# {"ok":true,"service":"locket-gold-doh","hint":"..."}

curl.exe https://doh.tenmien-cua-ban.com/api/ca
# {"ok":true,"base64":"MIID...","filename":"rootCA.cer"}   <- độ dài ~1.2KB

# tạo thử 1 user
curl.exe -X POST https://doh.tenmien-cua-ban.com/api/register -H "content-type: application/json" -d "{\"username\":\"testuser\",\"date\":\"2021-05-20\",\"version\":\"9692\"}"
# {"ok":true,"token":"...","dohUrl":"https://doh.tenmien-cua-ban.com/xxx/dns-query",...}
```

Nếu `/api/ca` trả `"base64":""` → bạn chưa điền `CA_BASE64` (hoặc deploy lại chưa).

---

## 10. Bước 8 — Worker lọc ảnh AI (tuỳ chọn)

```powershell
cd C:\locket-gold\image-worker
wrangler deploy
```

`wrangler.toml` đã có binding `[ai] binding = "AI"` (Workers AI có sẵn trong free quota).

Gắn custom domain: `img.tenmien-cua-ban.com` (giống 9.6).

Kiểm tra:

```powershell
curl.exe https://img.tenmien-cua-ban.com/health
# {"ok":true,"frames":6}
```

Không dùng tính năng lọc ảnh thì bỏ qua bước này, chỉ cần sửa `web/config.js` cho khớp.

---

## 11. Bước 9 — Đưa trang web lên

### Cách 1: Cloudflare Pages (khuyến nghị)

Sửa `web/config.js`:

```js
window.LG_CONFIG = {
  apiBase:  "https://doh.tenmien-cua-ban.com",
  imageApi: "https://img.tenmien-cua-ban.com",
  caBase64: "",          // để trống, web tự lấy từ /api/ca
  defaultDate: "2022-03-01",
  defaultVersion: "9692"
};
```

```powershell
cd C:\locket-gold
wrangler pages deploy web --project-name locket-gold
```

→ nhận URL `https://locket-gold.pages.dev`, hoặc gắn domain riêng trong Pages → Custom domain.

### Cách 2: Host ngay trên VPS Windows

Port 443 đã bị proxy chiếm, nên dùng port khác + Cloudflare Tunnel:

```powershell
cd C:\locket-gold\web
python -m http.server 8080        # giữ cửa sổ này mở
# cửa sổ khác:
cloudflared tunnel --url http://localhost:8080
```

> ⚠️ URL `trycloudflare.com` đổi mỗi lần chạy lại → chỉ để test.
> Muốn cố định phải tạo Named Tunnel + domain riêng.

---

## 12. Bước 10 — Test trên iPhone

Thứ tự **bắt buộc**:

1. Mở trang web **bằng Safari** (Chrome/Firefox trên iOS tải file nhưng không mở được bảng cài đặt)
2. Nhập username Locket → chọn ngày đăng ký → nhấn tạo
3. Tải file `.mobileconfig` → iOS hỏi **"Đã tải profile"**
4. **Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị → profile vừa tải → Cài đặt** (nhập mật khẩu máy)
5. **Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ** → bật công tắc cho
   `Locket Gold Root CA` ← **bước nhiều người quên nhất**
6. Mở Locket → nếu đã đăng nhập, thoát app rồi mở lại
7. Xem log trên VPS: phải xuất hiện dòng `REWRITE`

Nếu Gold chưa bật: xem bảng dưới.

---

## 13. Xử lý sự cố

| Triệu chứng | Nguyên nhân | Cách sửa |
|---|---|---|
| iPhone báo "Không có kết nối Internet" sau khi cài profile | DoH không trả lời | `curl https://doh.tenmien.com` xem Worker sống không; kiểm tra custom domain đã Active |
| Không tải được `.mobileconfig` | DNS profile không hợp lệ | Phải dùng Safari; URL DoH phải là custom domain, không phải `*.workers.dev` |
| Profile cài xong, Locket vẫn không Gold | Chưa **tin cậy** CA | Cài đặt → Cài đặt chung → Giới thiệu → Cài đặt tin cậy chứng chỉ |
| Log **không có** dòng `REWRITE` | Traffic không vào tới proxy | Test `https://IP/` bằng 4G: phải thấy cảnh báo chứng chỉ. Không thấy → 443 chưa map |
| Log có dòng request nhưng không `REWRITE` | `accept_any_host` = false | Sửa `mitm/config.json` → `true` → restart task |
| Gold bật nhưng hết hạn sau vài ngày | App gọi endpoint khác | Bật `log_rewrites`, mở app, xem path thật, thêm vào `TARGET_PATH` trong `addon.py` |
| Locket báo lỗi mạng / trắng màn hình | MITM trả JSON sai định dạng cho endpoint khác | Kiểm tra `REWRITE` có đúng `/v1/receipts` hoặc `/v1/subscribers/...` |
| `mitmdump` báo `address already in use` | IIS hoặc app khác chiếm 443 | `Get-NetTCPConnection -LocalPort 443 -State Listen` → tắt process đó |
| `install-windows.ps1` báo thiếu Python | Chưa có Python 3.11+ | Cài từ python.org (tick *Add python.exe to PATH*), chạy lại |
| `pip install` treo | VPS không ra được Internet | `ping 1.1.1.1`, `nslookup pypi.org` |
| Proxy chạy nhưng log im lặng hoàn toàn | DNS của người dùng chưa trỏ về (profile chưa bật) | Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị → xem profile DNS đang bật chưa |
| Nhiều user bị nhầm ngày đăng ký | Mạng CGNAT dùng chung IP | Dùng `default.date` trong config, hoặc nâng cấp cách map user |
| App cập nhật xong mất Gold | Locket đổi field/endpoint | Kiểm tra log path thật, cập nhật `TARGET_PATH` |

Xem log realtime:

```powershell
Get-Content C:\locket-gold\logs\mitm.log -Wait -Tail 30
```

---

## 14. Bảo mật

- `PROXY_SECRET` phải **giống hệt** ở Worker và `config.json`, không commit lên git.
- Proxy chỉ sửa đúng 2 path của RevenueCat; traffic khác đi xuyên bình thường.
- Không log `Authorization`, không lưu ảnh người dùng.
- `rootCA.cer` / `CA_BASE64` là chìa khoá đọc được HTTPS của máy đã cài → giữ kín.
- Nên giới hạn RDP: đổi port, bật firewall chỉ cho IP của bạn, hoặc dùng Cloudflare Tunnel cho RDP.
- Worker `/api/ua` đã yêu cầu header `x-auth` đúng secret, đừng bỏ đoạn kiểm tra đó.

---

## 15. Cấu trúc thư mục sau khi cài

```
C:\locket-gold\
├── mitm\
│   ├── addon.py            ← logic sửa response
│   ├── config.json         ← bạn sửa file này
│   ├── SETUP.md            ← bản Linux (không dùng trên Windows)
│   └── make-cert.sh, start.sh, .venv/  ← bản Linux
├── windows\
│   ├── install-windows.ps1
│   ├── start-mitm.ps1
│   ├── install-service.ps1
│   ├── check-status.ps1
│   ├── uninstall-service.ps1
│   └── config.windows.json
├── doh-worker\             ← deploy Cloudflare
├── image-worker\           ← deploy Cloudflare
├── web\                    ← deploy Pages
├── certs\                  ← Root CA (sinh ra khi cài)
├── logs\mitm.log
├── .venv\
├── CA_BASE64.txt
└── rootCA.cer
```

---

## 16. Khác biệt so với bản Linux

| Nội dung | Linux (bản cũ) | Windows (bản này) |
|---|---|---|
| Chế độ proxy | `transparent@8443` + iptables REDIRECT | `reverse:https://api.revenuecat.com@443` |
| Cần iptables | có | không |
| Bắt buộc `accept_any_host` | không | **có** |
| Khởi động nền | systemd | Scheduled Task (SYSTEM) |
| Script | `make-cert.sh`, `start.sh` | `install-windows.ps1`, `start-mitm.ps1` |

Logic sửa response (`addon.py`) **dùng chung một file** cho cả hai hệ điều hành.

---

## 17. Giới hạn cần biết

- **Bắt buộc TCP 443 công khai.** Không có ngoại lệ.
- iOS chỉ nhận profile cài qua **Safari**.
- Phải bật **tin cậy CA** thủ công, nếu không app báo lỗi mạng.
- Nhận diện user dựa trên **IP công cộng**; mạng CGNAT dùng chung IP có thể nhầm user.
- App update có thể đổi field → bật `log_rewrites` để dò lại.
- Nếu Locket bật **certificate pinning** thì cách này sẽ hỏng (hiện tại chưa thấy).
- Mỗi lần đổi domain phải **phát lại profile** cho người dùng.

---

## Phụ lục A — Làm Worker hoàn toàn trên Dashboard (không cần Node)

1. **Workers & Pages → Create → Worker** → đặt tên `locket-gold-doh` → Deploy
2. **Edit code** → xoá nội dung mẫu → dán toàn bộ `doh-worker/src/index.js` → **Deploy**
3. **Storage & Databases → KV → Create namespace** → tên `LG_KV`
4. Quay lại Worker → **Settings → Bindings → Add → KV namespace**
   - Variable name: `LG_KV` → chọn namespace vừa tạo
5. **Settings → Variables and Secrets**:

| Tên | Loại | Giá trị |
|---|---|---|
| `PROXY_IP` | Text | `103.78.3.222` |
| `SINKHOLE_HOSTS` | Text | `api.revenuecat.com` |
| `DEFAULT_APP_VERSION` | Text | `9692` |
| `CA_BASE64` | Text | dán từ `CA_BASE64.txt` |
| `PROXY_SECRET` | **Secret** | chuỗi random |

6. **Settings → Domains & Routes → Add → Custom domain** → `doh.tenmien-cua-ban.com`
7. Test bằng các lệnh `curl` ở mục 9.7

---

## Phụ lục B — Lệnh kiểm tra nhanh (copy dán)

```powershell
# 1. Task có chạy?
schtasks /Query /TN LocketGoldMITM /FO LIST

# 2. 443 đang nghe?
Get-NetTCPConnection -LocalPort 443 -State Listen

# 3. Proxy trả lời?
curl.exe -k https://127.0.0.1/v1/subscribers/selftest -H "Host: api.revenuecat.com"

# 4. Worker sống?
curl.exe https://doh.tenmien-cua-ban.com/api/ca

# 5. Có sửa response chưa?
Select-String -Path C:\locket-gold\logs\mitm.log -Pattern "REWRITE" | Select -Last 5

# 6. Restart proxy
schtasks /End /TN LocketGoldMITM
schtasks /Run /TN LocketGoldMITM
```

---

## Phụ lục C — Gỡ hoàn toàn

```powershell
# dừng + xoá task + xoá firewall rule
powershell -ExecutionPolicy Bypass -File C:\locket-gold\windows\uninstall-service.ps1

# xoá project
Remove-Item C:\locket-gold -Recurse -Force
```

Trên iPhone: **Cài đặt → Cài đặt chung → VPN & Quản lý thiết bị** → xoá profile
`Locket Gold — <username>`; sau đó vào **Cài đặt tin cậy chứng chỉ** xoá `Locket Gold Root CA`.
