/* ==================================================================
 *  Sinh file .mobileconfig cho iOS
 *  Chạy được cả trên browser (window.LGProfile) và Node (module.exports)
 * ================================================================== */
(function (root) {
  "use strict";

  function uuid() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, function (c) {
      var r = (Math.random() * 16) | 0;
      return (c === "x" ? r : (r & 0x3) | 0x8).toString(16);
    });
  }

  function esc(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * @param {{username:string, dohUrl:string, caBase64:string}} o
   * @returns {string} XML plist
   */
  function buildMobileconfig(o) {
    var rootId = "com.locketgold." + uuid();
    var dnsUuid = uuid();
    var caUuid = uuid();
    var payloadUuid = uuid();

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<plist version="1.0">',
      "<dict>",
      "  <key>PayloadContent</key>",
      "  <array>",
      "    <dict>",
      "      <key>PayloadType</key><string>com.apple.dnsSettings.managed</string>",
      "      <key>PayloadVersion</key><integer>1</integer>",
      "      <key>PayloadIdentifier</key><string>" + rootId + ".dns</string>",
      "      <key>PayloadUUID</key><string>" + dnsUuid + "</string>",
      "      <key>PayloadDisplayName</key><string>Locket Gold DNS</string>",
      "      <key>DNSSettings</key>",
      "      <dict>",
      "        <key>DNSProtocol</key><string>HTTPS</string>",
      "        <key>ServerURL</key><string>" + esc(o.dohUrl) + "</string>",
      "      </dict>",
      "      <key>ProhibitDisablement</key><false/>",
      "    </dict>",
      "    <dict>",
      "      <key>PayloadType</key><string>com.apple.security.root</string>",
      "      <key>PayloadVersion</key><integer>1</integer>",
      "      <key>PayloadIdentifier</key><string>" + rootId + ".ca</string>",
      "      <key>PayloadUUID</key><string>" + caUuid + "</string>",
      "      <key>PayloadDisplayName</key><string>Locket Gold Root CA</string>",
      "      <key>PayloadCertificateFileName</key><string>rootCA.cer</string>",
      "      <key>PayloadContent</key><data>" + o.caBase64 + "</data>",
      "    </dict>",
      "  </array>",
      "  <key>PayloadType</key><string>Configuration</string>",
      "  <key>PayloadVersion</key><integer>1</integer>",
      "  <key>PayloadIdentifier</key><string>" + rootId + "</string>",
      "  <key>PayloadUUID</key><string>" + payloadUuid + "</string>",
      "  <key>PayloadDisplayName</key><string>Locket Gold — " + esc(o.username) + "</string>",
      "  <key>PayloadOrganization</key><string>LocketGold</string>",
      "  <key>PayloadDescription</key><string>DNS over HTTPS + Root CA cho Locket Gold</string>",
      "</dict>",
      "</plist>",
      "",
    ].join("\n");
  }

  var api = { buildMobileconfig: buildMobileconfig, uuid: uuid };

  if (typeof module !== "undefined" && module.exports) {
    module.exports = api;
  } else {
    root.LGProfile = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
