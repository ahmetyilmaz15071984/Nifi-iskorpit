package com.iskorpit.nifi;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.TextUtils;
import android.view.Window;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.security.cert.X509Certificate;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

public class MainActivity extends Activity {

    // Sayfa sahte bir https kökünden sunulur: localStorage düzgün çalışsın diye.
    private static final String HOST = "nifi.iskorpit.app";
    private static final String BASE = "https://" + HOST + "/";

    private static final String TERMUX_PKG = "com.termux";
    private static final String TERMUX_PERM = "com.termux.permission.RUN_COMMAND";
    private static final String TERMUX_BASH = "/data/data/com.termux/files/usr/bin/bash";
    private static final String TERMUX_HOME = "/data/data/com.termux/files/home";
    private static final String TERMUX_FDROID = "https://f-droid.org/packages/com.termux/";

    private static final int REQ_TERMUX = 4242;
    private static final int REQ_PICK = 4343;
    private static final int REQ_SAVE = 4444;

    private static final int MAX_BODY = 8 * 1024 * 1024;

    private WebView web;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final Map<String, Process> procs = new ConcurrentHashMap<>();
    private String pendingTermuxCmd;
    private ValueCallback<Uri[]> fileCallback;
    private String pendingSave;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Window w = getWindow();
        w.setStatusBarColor(Color.BLACK);
        w.setNavigationBarColor(Color.BLACK);

        web = new WebView(this);
        web.setBackgroundColor(Color.BLACK);
        web.setOverScrollMode(WebView.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true);
        s.setMediaPlaybackRequiresUserGesture(true);
        s.setTextZoom(100);

        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (HOST.equals(u.getHost())) return false;
                String scheme = u.getScheme();
                if ("http".equals(scheme) || "https".equals(scheme)) {
                    openExternal(u.toString());
                    return true;
                }
                return false;
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri u = request.getUrl();
                if (!HOST.equals(u.getHost())) return null;
                return serve(u.getPath());
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = cb;
                String type = "*/*";
                String[] accept = params != null ? params.getAcceptTypes() : null;
                if (accept != null) {
                    for (String a : accept) {
                        if (a != null && a.startsWith("image")) {
                            type = "image/*";
                            break;
                        }
                    }
                }
                Intent i = new Intent(Intent.ACTION_GET_CONTENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(type);
                try {
                    startActivityForResult(Intent.createChooser(i, "İskorpit NiFi"), REQ_PICK);
                } catch (Exception e) {
                    fileCallback = null;
                    toast("File picker error");
                    return false;
                }
                return true;
            }
        });

        web.addJavascriptInterface(new Bridge(), "Android");
        web.loadUrl(BASE + "www/index.html");
        setContentView(web);
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("(window.nfBack && nfBack()) ? '1' : '0'", value -> {
            if (!"\"1\"".equals(value)) {
                MainActivity.super.onBackPressed();
            }
        });
    }

    @Override
    protected void onDestroy() {
        for (Process p : procs.values()) {
            try {
                p.destroy();
            } catch (Exception ignored) {
                // zaten kapanmış olabilir
            }
        }
        procs.clear();
        pool.shutdownNow();
        if (web != null) {
            web.removeJavascriptInterface("Android");
            web.destroy();
        }
        super.onDestroy();
    }

    // ---------------------------------------------------------------- local server

    private static final Map<String, String> MIME = new HashMap<>();

    static {
        MIME.put("html", "text/html");
        MIME.put("css", "text/css");
        MIME.put("js", "application/javascript");
        MIME.put("json", "application/json");
        MIME.put("jpg", "image/jpeg");
        MIME.put("jpeg", "image/jpeg");
        MIME.put("png", "image/png");
        MIME.put("svg", "image/svg+xml");
    }

    private WebResourceResponse serve(String path) {
        if (path == null) path = "/";
        try {
            if (path.startsWith("/www/") && !path.contains("..")) {
                String asset = path.substring(1);
                int dot = asset.lastIndexOf('.');
                String ext = dot >= 0 ? asset.substring(dot + 1).toLowerCase() : "";
                String mime = MIME.containsKey(ext) ? MIME.get(ext) : "application/octet-stream";
                String enc = mime.startsWith("text/") || mime.endsWith("javascript") || mime.endsWith("json") ? "utf-8" : null;
                return new WebResourceResponse(mime, enc, getAssets().open(asset));
            }
        } catch (Exception e) {
            return notFound();
        }
        return notFound();
    }

    private WebResourceResponse notFound() {
        WebResourceResponse r = new WebResourceResponse("text/plain", "utf-8",
                new java.io.ByteArrayInputStream(new byte[0]));
        r.setStatusCodeAndReasonPhrase(404, "Not Found");
        return r;
    }

    // ---------------------------------------------------------------- results

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_PICK) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            if (cb == null) return;
            Uri u = (resultCode == RESULT_OK && data != null) ? data.getData() : null;
            cb.onReceiveValue(u != null ? new Uri[]{u} : null);
        } else if (requestCode == REQ_SAVE) {
            String content = pendingSave;
            pendingSave = null;
            if (resultCode != RESULT_OK || data == null || data.getData() == null || content == null) return;
            Uri u = data.getData();
            pool.execute(() -> {
                ContentResolver cr = getContentResolver();
                try (OutputStream os = cr.openOutputStream(u, "wt")) {
                    if (os == null) throw new IllegalStateException("no stream");
                    os.write(content.getBytes(StandardCharsets.UTF_8));
                    js("window.nfSaved&&nfSaved(true)");
                } catch (Exception e) {
                    js("window.nfSaved&&nfSaved(false)");
                }
            });
        }
    }

    // ---------------------------------------------------------------- helpers

    private void js(String code) {
        main.post(() -> {
            if (web != null) web.evaluateJavascript(code, null);
        });
    }

    private void toast(String msg) {
        main.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    private boolean isInstalled(String pkg) {
        try {
            getPackageManager().getPackageInfo(pkg, 0);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private void openExternal(String url) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            toast(url);
        }
    }

    private void copyText(String text) {
        ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("NiFi", text));
    }

    private boolean openTermuxApp() {
        Intent li = getPackageManager().getLaunchIntentForPackage(TERMUX_PKG);
        if (li == null) return false;
        li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(li);
        return true;
    }

    private void termuxResult(String code) {
        js("window.nfTermux&&nfTermux(" + JSONObject.quote(code) + ")");
    }

    private void fallbackToTermux(String cmd, String code) {
        copyText(cmd);
        termuxResult(code);
        if (!openTermuxApp()) openExternal(TERMUX_FDROID);
    }

    private void runTermuxNow(String cmd) {
        if (!isInstalled(TERMUX_PKG)) {
            copyText(cmd);
            termuxResult("missing");
            openExternal(TERMUX_FDROID);
            return;
        }
        if (checkSelfPermission(TERMUX_PERM) != PackageManager.PERMISSION_GRANTED) {
            pendingTermuxCmd = cmd;
            requestPermissions(new String[]{TERMUX_PERM}, REQ_TERMUX);
            return;
        }
        copyText(cmd);
        try {
            Intent i = new Intent("com.termux.RUN_COMMAND");
            i.setClassName(TERMUX_PKG, "com.termux.app.RunCommandService");
            i.putExtra("com.termux.RUN_COMMAND_PATH", TERMUX_BASH);
            i.putExtra("com.termux.RUN_COMMAND_ARGUMENTS", new String[]{
                    "-c", cmd + "\necho\necho '[İskorpit NiFi] ✓'\nexec " + TERMUX_BASH});
            i.putExtra("com.termux.RUN_COMMAND_WORKDIR", TERMUX_HOME);
            i.putExtra("com.termux.RUN_COMMAND_BACKGROUND", false);
            i.putExtra("com.termux.RUN_COMMAND_SESSION_ACTION", "0");
            startService(i);
            termuxResult("sent");
        } catch (Exception e) {
            fallbackToTermux(cmd, "refused");
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_TERMUX) return;
        String cmd = pendingTermuxCmd;
        pendingTermuxCmd = null;
        if (cmd == null) return;
        if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            runTermuxNow(cmd);
        } else {
            fallbackToTermux(cmd, "denied");
        }
    }

    private static SSLSocketFactory trustAllFactory() throws Exception {
        TrustManager[] tm = new TrustManager[]{new X509TrustManager() {
            @Override
            public void checkClientTrusted(X509Certificate[] chain, String authType) {
                // kendinden imzalı NiFi sertifikası için bilinçli olarak boş (kullanıcı -k seçti)
            }

            @Override
            public void checkServerTrusted(X509Certificate[] chain, String authType) {
                // kendinden imzalı NiFi sertifikası için bilinçli olarak boş (kullanıcı -k seçti)
            }

            @Override
            public X509Certificate[] getAcceptedIssuers() {
                return new X509Certificate[0];
            }
        }};
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, tm, new SecureRandom());
        return ctx.getSocketFactory();
    }

    private static String readAll(InputStream in) throws Exception {
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] b = new byte[16384];
        int n;
        int total = 0;
        while ((n = in.read(b)) != -1) {
            int take = Math.min(n, MAX_BODY - total);
            if (take > 0) bo.write(b, 0, take);
            total += n;
            if (total >= MAX_BODY) break;
        }
        return new String(bo.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String errJson(Exception e) {
        try {
            JSONObject o = new JSONObject();
            o.put("status", 0);
            o.put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
            return o.toString();
        } catch (Exception ignored) {
            return "{\"status\":0,\"error\":\"?\"}";
        }
    }

    // ---------------------------------------------------------------- JS bridge

    public class Bridge {

        @JavascriptInterface
        public void copy(String text) {
            main.post(() -> copyText(text));
        }

        @JavascriptInterface
        public void toast(String msg) {
            MainActivity.this.toast(msg);
        }

        @JavascriptInterface
        public void openUrl(String url) {
            main.post(() -> openExternal(url));
        }

        @JavascriptInterface
        public void share(String text) {
            main.post(() -> {
                Intent i = new Intent(Intent.ACTION_SEND);
                i.setType("text/plain");
                i.putExtra(Intent.EXTRA_TEXT, text);
                startActivity(Intent.createChooser(i, "İskorpit NiFi"));
            });
        }

        @JavascriptInterface
        public void saveFile(String name, String mime, String content) {
            main.post(() -> {
                pendingSave = content;
                Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType(mime == null || mime.isEmpty() ? "text/plain" : mime);
                i.putExtra(Intent.EXTRA_TITLE, name);
                try {
                    startActivityForResult(i, REQ_SAVE);
                } catch (Exception e) {
                    pendingSave = null;
                    js("window.nfSaved&&nfSaved(false)");
                }
            });
        }

        @JavascriptInterface
        public boolean hasTermux() {
            return isInstalled(TERMUX_PKG);
        }

        @JavascriptInterface
        public void openTermux() {
            main.post(() -> {
                if (!openTermuxApp()) {
                    termuxResult("missing");
                    openExternal(TERMUX_FDROID);
                }
            });
        }

        @JavascriptInterface
        public void runInTermux(String cmd) {
            main.post(() -> runTermuxNow(cmd));
        }

        @JavascriptInterface
        public String homeDir() {
            return getFilesDir().getAbsolutePath();
        }

        @JavascriptInterface
        public String deviceInfo() {
            try {
                JSONObject o = new JSONObject();
                o.put("model", Build.MANUFACTURER + " " + Build.MODEL);
                o.put("android", Build.VERSION.RELEASE);
                o.put("sdk", Build.VERSION.SDK_INT);
                o.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "?");
                o.put("kernel", String.valueOf(System.getProperty("os.version")));
                o.put("termux", isInstalled(TERMUX_PKG));
                o.put("home", getFilesDir().getAbsolutePath());
                return o.toString();
            } catch (Exception e) {
                return "{}";
            }
        }

        /** Android kabuğunda (sh -c) komut çalıştırır; çıktı parça parça nfOut ile gelir. */
        @JavascriptInterface
        public void exec(String id, String cmd, String cwd, String envJson) {
            pool.execute(() -> {
                int code = -1;
                String qid = JSONObject.quote(id);
                Process p = null;
                try {
                    ProcessBuilder pb = new ProcessBuilder("/system/bin/sh", "-c", cmd);
                    File dir = (cwd == null || cwd.isEmpty()) ? getFilesDir() : new File(cwd);
                    if (!dir.isDirectory()) dir = getFilesDir();
                    pb.directory(dir);
                    pb.redirectErrorStream(true);
                    Map<String, String> env = pb.environment();
                    env.put("HOME", getFilesDir().getAbsolutePath());
                    env.put("TMPDIR", getCacheDir().getAbsolutePath());
                    env.put("TERM", "dumb");
                    if (envJson != null && !envJson.isEmpty()) {
                        JSONObject e = new JSONObject(envJson);
                        Iterator<String> it = e.keys();
                        while (it.hasNext()) {
                            String k = it.next();
                            env.put(k, e.optString(k, ""));
                        }
                    }
                    p = pb.start();
                    procs.put(id, p);
                    InputStreamReader r = new InputStreamReader(p.getInputStream(), StandardCharsets.UTF_8);
                    char[] cb = new char[4096];
                    StringBuilder buf = new StringBuilder();
                    int n;
                    while ((n = r.read(cb)) != -1) {
                        buf.append(cb, 0, n);
                        if (!r.ready() || buf.length() > 8192) {
                            js("window.nfOut&&nfOut(" + qid + "," + JSONObject.quote(buf.toString()) + ")");
                            buf.setLength(0);
                        }
                    }
                    if (buf.length() > 0) {
                        js("window.nfOut&&nfOut(" + qid + "," + JSONObject.quote(buf.toString()) + ")");
                    }
                    code = p.waitFor();
                } catch (Exception e) {
                    js("window.nfOut&&nfOut(" + qid + "," + JSONObject.quote("sh: " + e.getMessage() + "\n") + ")");
                } finally {
                    procs.remove(id);
                }
                js("window.nfDone&&nfDone(" + qid + "," + code + ")");
            });
        }

        /** Çalışan komuta klavye girdisi (stdin) gönderir. */
        @JavascriptInterface
        public void stdin(String id, String text) {
            Process p = procs.get(id);
            if (p == null) return;
            pool.execute(() -> {
                try {
                    OutputStream os = p.getOutputStream();
                    os.write(text.getBytes(StandardCharsets.UTF_8));
                    os.flush();
                } catch (Exception ignored) {
                    // süreç kapanmış olabilir
                }
            });
        }

        /** Ctrl+C: çalışan komutu durdurur. */
        @JavascriptInterface
        public void kill(String id) {
            Process p = procs.get(id);
            if (p != null) p.destroy();
        }

        /** NiFi REST API isteği (curl gibi). Sonuç nfHttp(id, {status, body, headers, ms}) ile döner. */
        @JavascriptInterface
        public void http(String id, String method, String url, String headersJson, String body,
                         boolean insecure, int timeoutMs) {
            pool.execute(() -> {
                String qid = JSONObject.quote(id);
                String out;
                HttpURLConnection c = null;
                long t0 = System.currentTimeMillis();
                try {
                    c = (HttpURLConnection) new URL(url).openConnection();
                    if (insecure && c instanceof HttpsURLConnection) {
                        HttpsURLConnection hc = (HttpsURLConnection) c;
                        hc.setSSLSocketFactory(trustAllFactory());
                        hc.setHostnameVerifier((h, sess) -> true);
                    }
                    int to = timeoutMs > 0 ? timeoutMs : 20000;
                    c.setConnectTimeout(to);
                    c.setReadTimeout(to);
                    c.setInstanceFollowRedirects(true);
                    c.setUseCaches(false);
                    String m = method == null || method.isEmpty() ? "GET" : method.toUpperCase();
                    c.setRequestMethod(m);
                    if (headersJson != null && !headersJson.isEmpty()) {
                        JSONObject h = new JSONObject(headersJson);
                        Iterator<String> it = h.keys();
                        while (it.hasNext()) {
                            String k = it.next();
                            c.setRequestProperty(k, h.optString(k, ""));
                        }
                    }
                    if (body != null && !body.isEmpty() && !"GET".equals(m) && !"DELETE".equals(m) && !"HEAD".equals(m)) {
                        byte[] b = body.getBytes(StandardCharsets.UTF_8);
                        c.setDoOutput(true);
                        c.setFixedLengthStreamingMode(b.length);
                        try (OutputStream os = c.getOutputStream()) {
                            os.write(b);
                        }
                    }
                    int code = c.getResponseCode();
                    InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
                    String text = in == null ? "" : readAll(in);
                    JSONObject res = new JSONObject();
                    res.put("status", code);
                    res.put("body", text);
                    res.put("ms", System.currentTimeMillis() - t0);
                    JSONObject rh = new JSONObject();
                    for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) {
                        if (e.getKey() != null && e.getValue() != null) {
                            rh.put(e.getKey(), TextUtils.join(", ", e.getValue()));
                        }
                    }
                    res.put("headers", rh);
                    out = res.toString();
                } catch (Exception e) {
                    out = errJson(e);
                } finally {
                    if (c != null) c.disconnect();
                }
                js("window.nfHttp&&nfHttp(" + qid + "," + out + ")");
            });
        }

        /** TCP port kontrolü (NiFi 8443 açık mı?). */
        @JavascriptInterface
        public void portCheck(String id, String host, int port, int timeoutMs) {
            pool.execute(() -> {
                String qid = JSONObject.quote(id);
                String out;
                long t0 = System.currentTimeMillis();
                try (Socket sock = new Socket()) {
                    InetAddress addr = InetAddress.getByName(host);
                    sock.connect(new InetSocketAddress(addr, port), timeoutMs > 0 ? timeoutMs : 4000);
                    JSONObject o = new JSONObject();
                    o.put("open", true);
                    o.put("ip", addr.getHostAddress());
                    o.put("ms", System.currentTimeMillis() - t0);
                    out = o.toString();
                } catch (Exception e) {
                    try {
                        JSONObject o = new JSONObject();
                        o.put("open", false);
                        o.put("error", e.getClass().getSimpleName() + ": " + e.getMessage());
                        out = o.toString();
                    } catch (Exception ignored) {
                        out = "{\"open\":false}";
                    }
                }
                js("window.nfPort&&nfPort(" + qid + "," + out + ")");
            });
        }
    }
}
