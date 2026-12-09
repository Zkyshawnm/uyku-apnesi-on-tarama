package com.team24.uykutarama;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.ActivityNotFoundException;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.os.Build;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.Uri;
import android.os.Bundle;
import android.os.Environment;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.URLUtil;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

/**
 * Uyku Tarama: bilgisayardaki sunucunun web arayüzünü tam ekran gösteren Android kabuğu.
 *
 * ESP32 verisini bilgisayardaki sunucuya yollar; bu uygulama yalnızca o sunucunun sayfalarını açar
 * (canlı sinyal, kaydı başlat/bitir, sabah raporu, anket). Analiz tamamen sunucudadır.
 */
public class MainActivity extends Activity {

    private static final String PREFS = "ayarlar";
    private static final String KEY_SERVER = "sunucu";
    private static final int PORT = 8003;
    private static final int PROBE_TIMEOUT_MS = 700;

    private WebView web;
    private long pendingDownload = -1;   // indirme bitince açılacak dosya
    private String pendingMime = "";
    private final BroadcastReceiver downloadDone = new BroadcastReceiver() {
        @Override
        public void onReceive(Context c, Intent i) {
            long id = i.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
            if (id == pendingDownload) { pendingDownload = -1; openDownloaded(id, pendingMime); }
        }
    };
    private SharedPreferences prefs;
    private final ExecutorService bg = Executors.newCachedThreadPool();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String server = prefs.getString(KEY_SERVER, null);
        if (server == null) showSetup(null);
        else showWeb(server);
    }

    // ---------------------------------------------------------------- sunucu adresi ekranı

    private void showSetup(String problem) {
        web = null;
        int pad = dp(24);

        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, dp(40), pad, pad);

        TextView title = text("Uyku Tarama", 26, Color.parseColor("#17375E"));
        title.setTypeface(Typeface.DEFAULT_BOLD);
        box.addView(title);

        TextView intro = text("Uygulama, bilgisayarında çalışan sunucuya bağlanır. Telefon ile bilgisayar "
                + "aynı Wi-Fi ağında olmalı ve bilgisayarda sunucu (./run.sh) açık olmalı.", 16, Color.parseColor("#5F6B7A"));
        intro.setPadding(0, dp(12), 0, dp(20));
        box.addView(intro);

        if (problem != null) {
            TextView err = text(problem, 15, Color.parseColor("#C0392B"));
            err.setPadding(0, 0, 0, dp(16));
            box.addView(err);
        }

        Button find = button("Sunucuyu otomatik bul", true);
        box.addView(find, fullWidth());

        TextView status = text("", 15, Color.parseColor("#5F6B7A"));
        status.setPadding(0, dp(10), 0, dp(10));
        box.addView(status);

        ProgressBar spin = new ProgressBar(this);
        spin.setVisibility(View.GONE);
        box.addView(spin);

        TextView or = text("ya da adresi elle yaz (bilgisayarın IP adresi):", 15, Color.parseColor("#5F6B7A"));
        or.setPadding(0, dp(14), 0, dp(6));
        box.addView(or);

        EditText input = new EditText(this);
        input.setSingleLine(true);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        input.setImeOptions(EditorInfo.IME_ACTION_GO);
        input.setHint("192.168.1.101:8003");
        String saved = prefs.getString(KEY_SERVER, null);
        if (saved != null) input.setText(saved.replaceFirst("^http://", ""));
        input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        box.addView(input, fullWidth());

        Button connect = button("Bağlan", false);
        LinearLayout.LayoutParams lp = fullWidth();
        lp.topMargin = dp(10);
        box.addView(connect, lp);

        Runnable manual = () -> {
            String url = normalize(input.getText().toString());
            if (url == null) { status.setText("Adres boş."); return; }
            setBusy(spin, find, connect, true);
            status.setText("Bağlanılıyor: " + url);
            bg.execute(() -> {
                boolean ok = probe(url, 3000);
                runOnUiThread(() -> {
                    setBusy(spin, find, connect, false);
                    if (ok) { save(url); showWeb(url); }
                    else status.setText("Bu adreste sunucu bulunamadı. Bilgisayar açık mı, sunucu çalışıyor mu, aynı Wi-Fi'de misiniz?");
                });
            });
        };
        connect.setOnClickListener(v -> manual.run());
        input.setOnEditorActionListener((v, actionId, event) -> { manual.run(); return true; });

        find.setOnClickListener(v -> {
            setBusy(spin, find, connect, true);
            status.setText("Ağ taranıyor (birkaç saniye sürer)…");
            bg.execute(() -> {
                String found = scanSubnet();
                runOnUiThread(() -> {
                    setBusy(spin, find, connect, false);
                    if (found != null) {
                        save(found);
                        Toast.makeText(this, "Sunucu bulundu: " + found, Toast.LENGTH_SHORT).show();
                        showWeb(found);
                    } else {
                        status.setText("Bu Wi-Fi ağında sunucu bulunamadı. Bilgisayarda sunucunun açık olduğundan ve "
                                + "telefonun aynı ağda olduğundan emin ol ya da adresi elle yaz.");
                    }
                });
            });
        });

        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(Color.parseColor("#E4E9FB"));
        scroll.addView(box);
        setContentView(scroll);
    }

    private void setBusy(ProgressBar spin, Button a, Button b, boolean busy) {
        spin.setVisibility(busy ? View.VISIBLE : View.GONE);
        a.setEnabled(!busy);
        b.setEnabled(!busy);
    }

    private void save(String url) {
        prefs.edit().putString(KEY_SERVER, url).apply();
    }

    /** "192.168.1.5" → "http://192.168.1.5:8003"; port ya da şema verilmişse korunur. */
    static String normalize(String raw) {
        String s = raw.trim().replaceAll("/+$", "");
        if (s.isEmpty()) return null;
        if (!s.startsWith("http://") && !s.startsWith("https://")) s = "http://" + s;
        Uri u = Uri.parse(s);
        if (u.getHost() == null) return null;
        if (u.getPort() == -1) s = u.getScheme() + "://" + u.getHost() + ":" + PORT;
        return s;
    }

    /** Sunucu mu? /api/live, giriş yapılmamışken 401 ve Türkçe bir JSON döndürür; o da sunucunun bu olduğunu gösterir. */
    static boolean probe(String base, int timeoutMs) {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(base + "/api/live").openConnection();
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (in == null) return false;
            byte[] buf = new byte[512];
            int n = in.read(buf);
            String body = n > 0 ? new String(buf, 0, n, StandardCharsets.UTF_8) : "";
            return (code == 200 || code == 401) && body.trim().startsWith("{");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Telefonun Wi-Fi ağındaki (/24) bütün adreslerde 8003 portunu dener; ilk bulunan sunucuyu döndürür. */
    private String scanSubnet() {
        String prefix = localPrefix();
        if (prefix == null) return null;
        ExecutorService pool = Executors.newFixedThreadPool(48);
        List<Future<String>> jobs = new ArrayList<>();
        for (int i = 1; i < 255; i++) {
            final String base = "http://" + prefix + i + ":" + PORT;
            jobs.add(pool.submit(() -> probe(base, PROBE_TIMEOUT_MS) ? base : null));
        }
        String found = null;
        for (Future<String> f : jobs) {
            try {
                String r = f.get(5, TimeUnit.SECONDS);
                if (r != null) { found = r; break; }
            } catch (Exception ignored) { }
        }
        pool.shutdownNow();
        return found;
    }

    /** Etkin ağdaki IPv4 adresinin ilk üç bölümü, ör. "192.168.1.". */
    private String localPrefix() {
        ConnectivityManager cm = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        Network net = cm.getActiveNetwork();
        if (net == null) return null;
        LinkProperties lp = cm.getLinkProperties(net);
        if (lp == null) return null;
        for (LinkAddress la : lp.getLinkAddresses()) {
            if (la.getAddress() instanceof Inet4Address) {
                String ip = la.getAddress().getHostAddress();
                return ip.substring(0, ip.lastIndexOf('.') + 1);
            }
        }
        return null;
    }

    // ---------------------------------------------------------------- web arayüzü

    private void showWeb(String server) {
        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#E4E9FB"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setUserAgentString(s.getUserAgentString() + " UykuTaramaApp/1.0");
        CookieManager.getInstance().setAcceptCookie(true);

        // Yalnızca kendi sunucumuzun sayfalarında: rapordaki "Doktor için yazdır / PDF" düğmesi
        web.addJavascriptInterface(new Bridge(), "UykuApp");

        final String host = Uri.parse(server).getHost();
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                Uri u = req.getUrl();
                if (host != null && host.equals(u.getHost())) return false;
                // Dış bağlantılar (kaynaklar vb.) telefonun tarayıcısında açılsın
                startActivity(new Intent(Intent.ACTION_VIEW, u));
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                // window.print() WebView'da çalışmaz: Android'in yazdırma ekranına yönlendir (PDF olarak kaydet dahil)
                view.evaluateJavascript("window.print = function(){ UykuApp.print(document.title); };", null);
                CookieManager.getInstance().flush();
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest req, WebResourceError err) {
                if (req.isForMainFrame()) {
                    showSetup("Sunucuya ulaşılamadı (" + server + "). Bilgisayar açık ve aynı Wi-Fi'de mi?");
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient()); // alert/confirm pencereleri için

        web.setDownloadListener((url, userAgent, contentDisposition, mimeType, length) -> {
            try {
                DownloadManager.Request r = new DownloadManager.Request(Uri.parse(url));
                r.addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url));
                r.addRequestHeader("User-Agent", userAgent);
                String name = URLUtil.guessFileName(url, contentDisposition, mimeType);
                r.setTitle(name);
                r.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
                r.setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, name);
                pendingMime = name.endsWith(".csv") ? "text/csv" : (mimeType == null ? "" : mimeType);
                pendingDownload = ((DownloadManager) getSystemService(DOWNLOAD_SERVICE)).enqueue(r);
                Toast.makeText(this, "İndiriliyor: " + name, Toast.LENGTH_SHORT).show();
            } catch (Exception e) {
                Toast.makeText(this, "İndirilemedi: " + e.getMessage(), Toast.LENGTH_LONG).show();
            }
        });

        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(downloadDone, f, Context.RECEIVER_EXPORTED);
        else registerReceiver(downloadDone, f);

        setContentView(web);
        web.loadUrl(server + "/");
    }

    private class Bridge {
        @JavascriptInterface
        public void print(String title) {
            runOnUiThread(() -> {
                if (web == null) return;
                PrintManager pm = (PrintManager) getSystemService(Context.PRINT_SERVICE);
                String job = (title == null || title.isEmpty()) ? "Uyku raporu" : title;
                PrintDocumentAdapter adapter = web.createPrintDocumentAdapter(job);
                pm.print(job, adapter, new PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4).build());
            });
        }
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) { web.goBack(); return; }
        if (web == null) { super.onBackPressed(); return; }
        new AlertDialog.Builder(this)
                .setTitle("Uyku Tarama")
                .setItems(new CharSequence[]{"Uygulamadan çık", "Sunucu adresini değiştir", "Sayfayı yenile"}, (d, which) -> {
                    if (which == 0) finish();
                    else if (which == 1) showSetup(null);
                    else web.reload();
                })
                .show();
    }

    @Override
    protected void onPause() {
        super.onPause();
        CookieManager.getInstance().flush(); // oturum çerezi uygulama kapanınca kaybolmasın
    }

    @Override
    protected void onDestroy() {
        bg.shutdownNow();
        try { unregisterReceiver(downloadDone); } catch (Exception ignored) { }
        super.onDestroy();
    }

    /** İnen dosyayı açar: önce kendi türüyle, olmazsa düz metin olarak; hiçbiri yoksa yol gösterir. */
    private void openDownloaded(long id, String mime) {
        DownloadManager dm = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
        Uri uri = dm.getUriForDownloadedFile(id);
        if (uri == null) {
            Toast.makeText(this, "İndirme tamamlanamadı", Toast.LENGTH_LONG).show();
            return;
        }
        String[] types = mime.isEmpty() ? new String[]{dm.getMimeTypeForDownloadedFile(id), "text/plain"}
                                        : new String[]{mime, "text/comma-separated-values", "text/plain"};
        for (String t : types) {
            if (t == null) continue;
            Intent v = new Intent(Intent.ACTION_VIEW).setDataAndType(uri, t)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            try { startActivity(v); return; } catch (ActivityNotFoundException ignored) { }
        }
        new AlertDialog.Builder(this)
                .setTitle("Dosya indirildi")
                .setMessage("Dosya telefonun İndirilenler klasörüne kaydedildi, ama bu telefonda onu açacak "
                        + "bir uygulama yok.\n\nPlay Store'dan \"Google E-Tablolar\" ya da \"Microsoft Excel\" "
                        + "kurarsan dosyaya dokununca tablo olarak açılır.")
                .setPositiveButton("Tamam", null)
                .show();
    }

    // ---------------------------------------------------------------- küçük yardımcılar

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }

    private TextView text(String s, int sp, int color) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        return t;
    }

    private Button button(String label, boolean primary) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 17);
        if (primary) {
            b.setBackgroundColor(Color.parseColor("#2563EB"));
            b.setTextColor(Color.WHITE);
        }
        b.setMinHeight(dp(52));
        return b;
    }

    private LinearLayout.LayoutParams fullWidth() {
        return new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
    }
}
