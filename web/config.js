/* ==================================================================
 *  CẤU HÌNH — sửa 3 dòng dưới sau khi deploy Worker
 * ================================================================== */
window.LG_CONFIG = {

  /* Domain Cloudflare Worker DoH (không có dấu / ở cuối)
   * vd: "https://doh.locketgold.com" */
  apiBase: "https://doh.yourdomain.com",

  /* Domain Cloudflare Worker AI filter
   * vd: "https://img.locketgold.com" */
  imageApi: "https://img.yourdomain.com",

  /* Root CA dạng base64 DER.
   * Chạy mitm/make-cert.sh rồi dán chuỗi đó vào đây.
   * (Bỏ trống cũng được — web sẽ tự lấy từ /api/ca của Worker) */
  caBase64: "",

  /* Giá trị mặc định trong form */
  defaultDate: "2022-03-01",
  defaultVersion: "9692"
};
