# SSL Pinning Bypass — Muse AI (Meta)

> **Frida Server script to bypass SSL pinning in the Meta AI / Muse AI Android app — for traffic inspection on your own device.**
>
> Works from a **PC** or from **Termux** (on-device). **Not tested with Frida Gadget.**

[![Frida](https://img.shields.io/badge/Frida-16.x-black?style=flat-square&logo=frida)](https://frida.re/)
[![Android](https://img.shields.io/badge/Android-10%2B-3DDC84?style=flat-square&logo=android)](https://www.android.com/)
[![Target](https://img.shields.io/badge/Target-com.facebook.stella-0081FB?style=flat-square)](https://play.google.com/store/apps/details?id=com.facebook.stella)
[![Mode](https://img.shields.io/badge/Mode-frida--server-orange?style=flat-square)](https://frida.re/docs/android/)
[![License](https://img.shields.io/badge/License-MIT-green?style=flat-square)](LICENSE)

---

## What is this?

**Muse AI** is Meta's personal AI assistant — built with **Muse Spark** — available as the **Meta AI** app on Android (`com.facebook.stella`), and across WhatsApp, Messenger, Instagram, Facebook, AI glasses, and [meta.ai](https://www.meta.ai/).

Like most Meta apps, it pins its TLS certificates. That means a proxy (mitmproxy, Reqable, HTTP Toolkit, Burp Suite) with its own CA installed normally gets:

```
SSLPeerUnverifiedException / Certificate pinning failure / no internet
```

This project ships **one Frida script** — `muse-ssl-pinning.js` — that hooks the common Java / OkHttp / Conscrypt TLS checks and makes the app trust your proxy CA, so you can see the traffic on **your own device, with your own account**.

No repackaging. No modified APK. No Gadget.

---

## What it hooks

| # | Layer | Hook | Effect |
|---|-------|------|--------|
| 1 | OkHttp | `okhttp3.CertificatePinner.check()` | Pin check skipped |
| 2 | OkHttp | `okhttp3.internal.tls.OkHostnameVerifier.verify()` | Always `true` |
| 3 | Conscrypt | `TrustManagerImpl.checkTrustedRecursive()` | Returns empty list |
| 4 | Conscrypt | `TrustManagerImpl.verifyChain()` | Returns empty list |
| 5 | Conscrypt | `TrustManagerImpl.checkTrusted()` | Returns empty list |
| 6 | Conscrypt | `CertPinManager.isChainValid()` | Always `true` |
| 7 | Conscrypt | `OpenSSLSocketImpl.verifyCertificateChain()` | Skipped |
| 8 | Javax | `SSLContext.init()` | TrustManager replaced with trust-all |
| 9 | Javax | `HttpsURLConnection.setHostnameVerifier()` | Allow-all verifier |
| 10 | WebView | `WebViewClient.onReceivedSslError()` | `handler.proceed()` |
| 11 | Cronet | `CronetUrlRequest.start()` | Logged only — see Limitations |

Every hook is wrapped in `try/catch`. If a class or method does not exist in the installed app version, that hook is skipped and the script keeps running. The log tells you exactly which hooks landed:

```
[MUSE-SSL] [+] hooked: okhttp3.CertificatePinner.check [...]
[MUSE-SSL] Hooks installed: 12
```

---

## Target

| Field | Value |
|---|---|
| App | Meta AI — Muse AI |
| Package | `com.facebook.stella` |
| Platform | Android 10+ (arm64-v8a) |
| Model | Muse Spark (Meta Superintelligence Labs) |
| Script | `muse-ssl-pinning.js` |

> The hooks are generic (OkHttp / Conscrypt / Javax), so the same script is a good starting point for other Meta apps too — change the package name in the commands below.

---

## Requirements

### Option A — From a PC (recommended)

- A rooted Android phone, or a phone with `frida-server` running
- `adb` + Python 3 + `frida-tools`
- `frida-server` matching your phone's architecture and Frida version
- A proxy: **mitmproxy**, **Reqable**, **HTTP Toolkit**, or **Burp Suite**
- The proxy CA installed as a **system CA** (or user CA + the script's trust-all path)

```bash
pip install frida-tools
adb devices
```

Push and run `frida-server` on the phone:

```bash
adb push frida-server /data/local/tmp/frida-server
adb shell "chmod 755 /data/local/tmp/frida-server"
adb shell "/data/local/tmp/frida-server &"
```

### Option B — From Termux (on-device, no PC)

- Termux on the same rooted phone
- `frida-server` binary for `android-arm64`
- Frida client in Termux (`pip install frida-tools`, or `pkg install frida`)

```bash
pkg install python
pip install frida-tools
./frida-server &
```

> Termux and `frida-server` must use the **same Frida version**, otherwise the client refuses to connect (`protocol version mismatch`).

---

## Usage

### 1. Spawn the app (clean start)

```bash
frida -U -f com.facebook.stella -l muse-ssl-pinning.js --no-pause
```

### 2. Attach to a running app

```bash
frida -U -n "Meta AI" -l muse-ssl-pinning.js
```

### 3. From Termux (same commands, on-device)

```bash
frida -U -f com.facebook.stella -l muse-ssl-pinning.js --no-pause
```

### 4. Point the phone at your proxy

Set the Wi-Fi proxy (or the proxy app's VPN mode) to your PC / Termux proxy, install the proxy CA, then open Meta AI and use it normally.

**Expected output in the Frida console:**

```
[MUSE-SSL] ==============================================
[MUSE-SSL]   Muse AI — SSL Pinning Bypass
[MUSE-SSL]   Target : com.facebook.stella
[MUSE-SSL]   Mode   : frida-server (PC / Termux)
[MUSE-SSL]   Gadget : NOT tested / NOT supported here
[MUSE-SSL] ==============================================
[MUSE-SSL] [+] hooked: okhttp3.CertificatePinner.check [...]
[MUSE-SSL] [*] CertificatePinner.check bypassed for: graph.facebook.com
[MUSE-SSL] Hooks installed: 12
```

If you see the `CertificatePinner.check bypassed` lines and requests appear in your proxy — it works. Enjoy.

---

## Verifying it works

1. Run the script, open Meta AI, send a message.
2. Check the proxy: you should see HTTPS requests to Meta hosts instead of TLS errors.
3. Check the Frida console: `bypassed for: <hostname>` lines confirm the hook fired.
4. If **no** bypass line appears for a failing host, that host is pinned in **native** code — see Limitations.

---

## Limitations — read this first

- **Frida Gadget: NOT tested.** This script was designed for `frida-server` only. Do not expect it to work by injecting Gadget into a repackaged APK — that path was never tried here.
- **Native pinning is out of scope.** Meta apps use Cronet / BoringSSL for part of their traffic. If a request still fails after the Java hooks, the pin lives in native code and needs a native hook (e.g. `SSL_CTX_set_verify`, `SSL_get_verify_result`, Cronet's `CertVerifier`).
- **Play Integrity / app attestation is untouched.** This script only affects TLS trust. It does not bypass integrity checks, and it is not meant to.
- **Server-side checks are untouched.** Authentication, entitlements, and anything validated by Meta's servers stay server-side.
- **Version drift.** Meta updates the app often. A class name or method signature can change in a new release — the script logs every skipped hook so you can see what moved.

---

## Project structure

```
ssl-pinning-muse-ai-meta/
├── muse-ssl-pinning.js   # the Frida script (frida-server mode)
├── README.md             # this file
├── LICENSE               # MIT
└── .gitignore
```

---

## Legal & ethical use

For **security research and education only**, on a device you own, with an account you own. Inspecting your own traffic to understand how an app works is legitimate research. Do not use this to intercept anyone else's traffic, to steal credentials, or to bypass paid features or access controls. You are responsible for complying with the laws in your country and with Meta's Terms of Service.

---

## Contributing

Issues and pull requests are welcome — especially:

- A confirmed working run (app version + Frida version + PC / Termux)
- A native Cronet / BoringSSL hook that covers the remaining hosts
- A tested Gadget variant (clearly labelled as such)

---

## Author

**Khaled** — reverse engineering, Android security research.

Built with **Muse** (Meta's personal AI agent).

Enjoy. 👿
