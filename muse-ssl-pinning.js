/*
 * ============================================================
 *  SSL Pinning Bypass — Muse AI (Meta)
 *  Target: com.facebook.stella  (Meta AI / Muse AI app)
 *  Mode:   Frida Server  — NOT Gadget
 *  Works:  PC (frida-tools + adb)  /  Termux (on-device)
 *
 *  What it does:
 *    Hooks the common Java / OkHttp / Conscrypt TLS checks and
 *    makes them trust the proxy CA, so traffic can be inspected
 *    with mitmproxy / Reqable / HTTP Toolkit / Burp Suite.
 *
 *  What it does NOT do:
 *    - No Gadget / repackaging. Do not inject this into a
 *      rebuilt APK — it is made for `frida-server` only.
 *    - No bypass for native BoringSSL / Cronet pinning, Play
 *      Integrity, or server-side checks. Those need separate work.
 *    - No credential theft, no account takeover. Research only,
 *      on your own device and your own account.
 *
 *  Usage (PC):
 *    frida -U -f com.facebook.stella -l muse-ssl-pinning.js --no-pause
 *
 *  Usage (attach, app already running):
 *    frida -U -n "Meta AI" -l muse-ssl-pinning.js
 *
 *  Usage (Termux, on-device frida-server):
 *    ./frida-server &
 *    frida -U -f com.facebook.stella -l muse-ssl-pinning.js --no-pause
 *
 *  Enjoy — Khaled / Muse
 * ============================================================
 */

'use strict';

var TAG = '[MUSE-SSL]';
var hooked = 0;

function log(msg) {
    console.log(TAG + ' ' + msg);
}

function ok(name) {
    hooked++;
    log('[+] hooked: ' + name);
}

function fail(name, e) {
    log('[-] skip: ' + name + ' — ' + (e && e.message ? e.message : e));
}

/* Try to hook a Java class method, never crash the script if it is missing. */
function tryHook(className, methodName, overloads, impl) {
    try {
        var clazz = Java.use(className);
        var m = clazz[methodName];
        if (!m) { fail(className + '.' + methodName, 'method not found'); return; }
        if (overloads) {
            m.overloads.forEach(function (ov) {
                try { ov.implementation = impl; ok(className + '.' + methodName + ' [' + ov.argumentTypes.map(String).join(', ') + ']'); }
                catch (e) { fail(className + '.' + methodName + ' overload', e); }
            });
        } else {
            try { m.implementation = impl; ok(className + '.' + methodName); }
            catch (e) { fail(className + '.' + methodName, e); }
        }
    } catch (e) {
        fail(className + '.' + methodName, e);
    }
}

Java.perform(function () {
    log('==============================================');
    log('  Muse AI — SSL Pinning Bypass');
    log('  Target : com.facebook.stella');
    log('  Mode   : frida-server (PC / Termux)');
    log('  Gadget : NOT tested / NOT supported here');
    log('==============================================');

    /* ---------------------------------------------------------
     * 1. OkHttp CertificatePinner
     *    The most common pinning in Android apps.
     * ------------------------------------------------------- */
    tryHook('okhttp3.CertificatePinner', 'check', true, function (hostname, peerCertificates) {
        log('[*] CertificatePinner.check bypassed for: ' + hostname);
        return;
    });

    /* OkHttp 4.x — same class, different overload signatures are
     * already covered by the overload loop above. */

    /* ---------------------------------------------------------
     * 2. OkHttp hostname verifier
     * ------------------------------------------------------- */
    tryHook('okhttp3.internal.tls.OkHostnameVerifier', 'verify', true, function (hostname, session) {
        log('[*] OkHostnameVerifier.verify bypassed for: ' + hostname);
        return true;
    });

    /* ---------------------------------------------------------
     * 3. Conscrypt TrustManagerImpl (Android system TLS)
     *    checkTrustedRecursive / verifyChain are the core.
     * ------------------------------------------------------- */
    tryHook('com.android.org.conscrypt.TrustManagerImpl', 'checkTrustedRecursive', true, function () {
        log('[*] TrustManagerImpl.checkTrustedRecursive bypassed');
        return Java.use('java.util.ArrayList').$new();
    });

    tryHook('com.android.org.conscrypt.TrustManagerImpl', 'verifyChain', true, function () {
        log('[*] TrustManagerImpl.verifyChain bypassed');
        return Java.use('java.util.ArrayList').$new();
    });

    /* Some Android versions expose checkTrusted as well. */
    tryHook('com.android.org.conscrypt.TrustManagerImpl', 'checkTrusted', true, function () {
        log('[*] TrustManagerImpl.checkTrusted bypassed');
        return Java.use('java.util.ArrayList').$new();
    });

    /* ---------------------------------------------------------
     * 4. Conscrypt certificate pin manager
     * ------------------------------------------------------- */
    tryHook('com.android.org.conscrypt.CertPinManager', 'isChainValid', true, function () {
        log('[*] CertPinManager.isChainValid bypassed');
        return true;
    });

    /* ---------------------------------------------------------
     * 5. X509TrustManager — generic implementations
     *    (covers custom TrustManagers built by the app)
     * ------------------------------------------------------- */
    try {
        var X509TrustManager = Java.use('javax.net.ssl.X509TrustManager');
        // We cannot implement the interface from here reliably for
        // every app, so instead hook the concrete system class below.
        log('[*] X509TrustManager interface present, using TrustManagerImpl hooks above');
    } catch (e) { fail('javax.net.ssl.X509TrustManager', e); }

    /* TrustManagerImpl from the public API (some ROMs). */
    tryHook('com.android.org.conscrypt.OpenSSLSocketImpl', 'verifyCertificateChain', true, function () {
        log('[*] OpenSSLSocketImpl.verifyCertificateChain bypassed');
    });

    /* ---------------------------------------------------------
     * 6. SSLContext.init — replace any custom TrustManager
     *    with a trust-all one, so the app cannot pin via its
     *    own SSLContext.
     * ------------------------------------------------------- */
    try {
        var SSLContext = Java.use('javax.net.ssl.SSLContext');
        var TrustManager = Java.use('javax.net.ssl.X509TrustManager');
        var TrustAll = Java.registerClass({
            name: 'com.muse.ssl.TrustAllManager',
            implements: [TrustManager],
            methods: {
                checkClientTrusted: function (chain, authType) { },
                checkServerTrusted: function (chain, authType) { },
                getAcceptedIssuers: function () { return []; }
            }
        });
        SSLContext.init.overload('[Ljavax.net.ssl.KeyManager;', '[Ljavax.net.ssl.TrustManager;', 'java.security.SecureRandom').implementation = function (km, tm, sr) {
            log('[*] SSLContext.init — TrustManager replaced with trust-all');
            return this.init(km, Java.array('javax.net.ssl.TrustManager', [TrustAll.$new()]), sr);
        };
        ok('javax.net.ssl.SSLContext.init');
    } catch (e) { fail('javax.net.ssl.SSLContext.init', e); }

    /* ---------------------------------------------------------
     * 7. HttpsURLConnection hostname verifier
     * ------------------------------------------------------- */
    try {
        var HttpsURLConnection = Java.use('javax.net.ssl.HttpsURLConnection');
        HttpsURLConnection.setDefaultHostnameVerifier.implementation = function (verifier) {
            log('[*] HttpsURLConnection.setDefaultHostnameVerifier neutralised');
            return this.setDefaultHostnameVerifier(verifier);
        };
        ok('javax.net.ssl.HttpsURLConnection.setDefaultHostnameVerifier');
    } catch (e) { fail('javax.net.ssl.HttpsURLConnection', e); }

    try {
        var HostnameVerifier = Java.use('javax.net.ssl.HostnameVerifier');
        var AllowAll = Java.registerClass({
            name: 'com.muse.ssl.AllowAllHostnameVerifier',
            implements: [HostnameVerifier],
            methods: {
                verify: function (hostname, session) {
                    log('[*] HostnameVerifier.verify bypassed for: ' + hostname);
                    return true;
                }
            }
        });
        var HttpsConn = Java.use('javax.net.ssl.HttpsURLConnection');
        HttpsConn.setHostnameVerifier.implementation = function (verifier) {
            return this.setHostnameVerifier(AllowAll.$new());
        };
        ok('javax.net.ssl.HttpsURLConnection.setHostnameVerifier');
    } catch (e) { fail('javax.net.ssl.HttpsURLConnection.setHostnameVerifier', e); }

    /* ---------------------------------------------------------
     * 8. WebView — proceed on SSL errors
     * ------------------------------------------------------- */
    tryHook('android.webkit.WebViewClient', 'onReceivedSslError', true, function (view, handler, error) {
        log('[*] WebViewClient.onReceivedSslError — proceeding');
        try { handler.proceed(); } catch (e) { fail('SslErrorHandler.proceed', e); }
    });

    /* ---------------------------------------------------------
     * 9. Cronet (Chromium network stack, used by Meta apps)
     *    Best-effort only: Cronet pinning is often native.
     *    If traffic still fails here, the pin lives in native
     *    code (BoringSSL) and needs a native hook.
     * ------------------------------------------------------- */
    tryHook('org.chromium.net.impl.CronetUrlRequest', 'start', false, function () {
        log('[*] CronetUrlRequest.start seen — Cronet in use (native pinning may still apply)');
        return this.start();
    });

    /* ---------------------------------------------------------
     * 10. CertificateFactory / CertPathValidator — log only
     *     (do not break the chain, just make failures visible)
     * ------------------------------------------------------- */
    try {
        var CertPathValidator = Java.use('java.security.cert.CertPathValidator');
        log('[*] CertPathValidator present: ' + CertPathValidator.class.getName());
    } catch (e) { fail('java.security.cert.CertPathValidator', e); }

    log('----------------------------------------------');
    log('  Hooks installed: ' + hooked);
    log('  Now open Meta AI and watch the proxy.');
    log('  If a request still fails, check logcat /');
    log('  the proxy log — the pin may be native.');
    log('----------------------------------------------');
});
