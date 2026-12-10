'use strict';
const TAG = '[muse-unpin]';
const log = (...a) => console.log(TAG, ...a);

log('Starting Stable SSL Unpinning (v14)...');

Java.perform(function () {
    log('Injecting SSL hooks...');

    // 1) OkHttp CertificatePinner
    try {
        const Pinner = Java.use('okhttp3.CertificatePinner');
        Pinner.check.overloads.forEach(ov => {
            ov.implementation = function () {
                log('OkHttp Pinner.check → BYPASS');
                return; 
            };
        });
        log('✓ Hooked okhttp3.CertificatePinner');
    } catch (e) { log('✗ OkHttp Pinner not found'); }

    // 2) TrustManager
    try {
        const X509TrustManager = Java.use('javax.net.ssl.X509TrustManager');
        const SSLContext = Java.use('javax.net.ssl.SSLContext');
        
        const TrustManager = Java.registerClass({
            name: 'com.muse.BypassTrustManager',
            implements: [X509TrustManager],
            methods: {
                checkClientTrusted: function () {},
                checkServerTrusted: function () {
                    log('X509TrustManager.checkServerTrusted → BYPASS');
                },
                getAcceptedIssuers: function () { return []; }
            }
        });

        const TrustManagers = [TrustManager.$new()];
        const init = SSLContext.init.overload(
            '[Ljavax.net.ssl.KeyManager;', '[Ljavax.net.ssl.TrustManager;', 'java.security.SecureRandom'
        );
        init.implementation = function (km, tm, sr) {
            log('SSLContext.init → injecting Bypass TrustManager');
            init.call(this, km, TrustManagers, sr);
        };
        log('✓ Hooked SSLContext.init');
    } catch (e) { log('✗ TrustManager hook failed:', e.message); }

    // 3) HostnameVerifier
    try {
        const HostnameVerifier = Java.use('javax.net.ssl.HostnameVerifier');
        const BypassHV = Java.registerClass({
            name: 'com.muse.BypassHostnameVerifier',
            implements: [HostnameVerifier],
            methods: {
                verify: function (hostname, session) {
                    return true;
                }
            }
        });
        const HttpsURLConnection = Java.use('javax.net.ssl.HttpsURLConnection');
        HttpsURLConnection.setDefaultHostnameVerifier(BypassHV.$new());
        
        HttpsURLConnection.setHostnameVerifier.overloads.forEach(ov => {
            ov.implementation = function (hv) {
                ov.call(this, BypassHV.$new());
            };
        });
        log('✓ Hooked HostnameVerifier');
    } catch (e) { log('✗ HostnameVerifier hook failed:', e.message); }

    // 4) CertificateVerifier (الإصلاح الجوهري هنا)
    try {
        const CV = Java.use('com.facebook.mobilenetwork.internal.certificateverifier.CertificateVerifier');
        
        CV.verify.overloads.forEach((ov, i) => {
            const retType = ov.returnType.className;
            
            ov.implementation = function () {
                log(`CertificateVerifier.verify[${i}] → ACCEPT`);
                
                // إرجاع القيمة المناسبة حسب نوع الدالة
                if (retType === 'boolean') return true;
                if (retType === 'void') return;
                if (retType === 'int') return 1;
                return null;
            };
        });
        log('✓ Hooked MNS CertificateVerifier (Safe Mode)');
    } catch (e) { log('✗ MNS CV not found'); }

    log('All hooks installed! App is now stable and capturing traffic.');
});