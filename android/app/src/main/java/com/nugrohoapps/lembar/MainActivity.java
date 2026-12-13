package com.nugrohoapps.lembar;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.ClipData;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.MimeTypeMap;
import android.webkit.PermissionRequest;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.activity.OnBackPressedCallback;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;

/**
 * Lembar versi Android: aplikasi web Lembar (folder assets/www) dijalankan di WebView,
 * ditambah jembatan ke Android untuk "Buka dengan", "Bagikan", simpan ke Download, kamera, dan pilih file.
 * Semua tetap diproses di perangkat, tanpa internet.
 */
public class MainActivity extends AppCompatActivity {
    private static final String HOST = "appassets.androidplatform.net";
    private static final String START = "https://" + HOST + "/www/index.html";
    private static final String AUTH = "com.nugrohoapps.lembar.files";
    private static final int REQ_FILE = 11, REQ_CAM_PERM = 12, REQ_CAPTURE_PERM = 13;

    private WebView web;
    private WebViewAssetLoader loader;
    private boolean pageReady = false;

    // File masuk dari aplikasi lain
    private final List<Uri> incoming = new ArrayList<>();
    private final List<String[]> incomingMeta = new ArrayList<>(); // {name, mime}
    private int incomingGen = 0;

    // Pemilih file
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraOut;
    private WebChromeClient.FileChooserParams pendingChooser;
    private PermissionRequest pendingPermission;

    // Bagikan beberapa file sekaligus
    private final ArrayList<Uri> shareBatch = new ArrayList<>();

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        web = new WebView(this);
        setContentView(web);

        loader = new WebViewAssetLoader.Builder()
                .setDomain(HOST)
                .addPathHandler("/www/", this::serveAsset)
                .addPathHandler("/__incoming/", this::serveIncoming)
                .build();

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setUserAgentString(s.getUserAgentString() + " LembarAndroid/0.4.1");

        web.addJavascriptInterface(new Bridge(), "LembarAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                return loader.shouldInterceptRequest(r.getUrl());
            }
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                Uri u = r.getUrl();
                if (HOST.equals(u.getHost())) return false;
                // tautan luar dibuka di browser
                try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Exception ignored) {}
                return true;
            }
            @Override
            public void onPageFinished(WebView v, String url) {
                pageReady = true;
                notifyIncoming();
            }
        });
        web.setWebChromeClient(new Chrome());

        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                // Riwayat halaman dipakai aplikasi untuk menutup lembar/menu → kembali di dalam aplikasi dulu
                if (web.canGoBack()) web.goBack();
                else finish();
            }
        });

        takeIntent(getIntent());
        if (savedInstanceState != null) web.restoreState(savedInstanceState);
        else web.loadUrl(START);
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        takeIntent(intent);
        notifyIncoming();
    }

    @Override
    protected void onSaveInstanceState(@NonNull Bundle out) {
        super.onSaveInstanceState(out);
        web.saveState(out);
    }

    // Aset aplikasi web, dengan jenis MIME yang benar untuk modul JS & wasm
    private WebViewAssetLoader.AssetsPathHandler assets;
    private WebResourceResponse serveAsset(@NonNull String path) {
        if (assets == null) assets = new WebViewAssetLoader.AssetsPathHandler(this);
        if (path.isEmpty() || path.endsWith("/")) path = path + "index.html";
        WebResourceResponse r = assets.handle(path);
        if (r == null) return null;
        String mime = null;
        if (path.endsWith(".mjs") || path.endsWith(".js")) mime = "text/javascript";
        else if (path.endsWith(".wasm")) mime = "application/wasm";
        else if (path.endsWith(".webmanifest")) mime = "application/manifest+json";
        else if (path.endsWith(".woff2")) mime = "font/woff2";
        else if (path.endsWith(".ttf")) mime = "font/ttf";
        else if (path.endsWith(".gz")) mime = "application/gzip";
        else if (path.endsWith(".css")) mime = "text/css";
        else if (path.endsWith(".svg")) mime = "image/svg+xml";
        if (mime != null) r.setMimeType(mime);
        return r;
    }

    // ---------- File masuk ----------
    private void takeIntent(Intent it) {
        if (it == null) return;
        String act = it.getAction();
        List<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(act) && it.getData() != null) uris.add(it.getData());
        else if (Intent.ACTION_SEND.equals(act)) {
            Uri u = it.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
            else if (it.getClipData() != null) addClip(it.getClipData(), uris);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
            ArrayList<Uri> list = it.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
            else if (it.getClipData() != null) addClip(it.getClipData(), uris);
        }
        if (uris.isEmpty()) return;
        synchronized (incoming) {
            incoming.clear(); incomingMeta.clear(); incomingGen++;
            for (Uri u : uris) { incoming.add(u); incomingMeta.add(describe(u, it.getType())); }
        }
        setIntent(new Intent(Intent.ACTION_MAIN)); // jangan diproses ulang saat rotasi
    }

    private void addClip(ClipData c, List<Uri> out) {
        for (int i = 0; i < c.getItemCount(); i++) if (c.getItemAt(i).getUri() != null) out.add(c.getItemAt(i).getUri());
    }

    private String[] describe(Uri u, String fallbackMime) {
        String name = null, mime = getContentResolver().getType(u);
        try (Cursor c = getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (c != null && c.moveToFirst()) name = c.getString(0);
        } catch (Exception ignored) {}
        if (name == null) name = u.getLastPathSegment() != null ? u.getLastPathSegment() : "dokumen";
        if (mime == null || mime.equals("application/octet-stream")) {
            String ext = MimeTypeMap.getFileExtensionFromUrl(name);
            String guess = ext != null ? MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext.toLowerCase()) : null;
            mime = guess != null ? guess : (fallbackMime != null && !fallbackMime.contains("*") ? fallbackMime : "application/pdf");
        }
        return new String[]{name, mime};
    }

    private void notifyIncoming() {
        if (!pageReady) return;
        synchronized (incoming) { if (incoming.isEmpty()) return; }
        web.post(() -> web.evaluateJavascript("window.lembarIncoming && window.lembarIncoming()", null));
    }

    // Dilayani di https://appassets.androidplatform.net/__incoming/<gen>/<index>
    private WebResourceResponse serveIncoming(@NonNull String path) {
        try {
            String[] p = path.split("/");
            int gen = Integer.parseInt(p[0]), idx = Integer.parseInt(p[1]);
            Uri u; String mime;
            synchronized (incoming) {
                if (gen != incomingGen || idx >= incoming.size()) return null;
                u = incoming.get(idx); mime = incomingMeta.get(idx)[1];
            }
            InputStream in = getContentResolver().openInputStream(u);
            return new WebResourceResponse(mime, null, in);
        } catch (Exception e) { return null; }
    }

    // ---------- Jembatan JavaScript ----------
    private class Bridge {
        @JavascriptInterface
        public String pending() {
            try {
                JSONObject o = new JSONObject();
                JSONArray a = new JSONArray();
                synchronized (incoming) {
                    o.put("gen", incomingGen);
                    for (String[] m : incomingMeta) a.put(new JSONObject().put("name", m[0]).put("type", m[1]));
                }
                o.put("files", a);
                return o.toString();
            } catch (Exception e) { return "{\"files\":[]}"; }
        }

        @JavascriptInterface
        public void clearPending() {
            synchronized (incoming) { incoming.clear(); incomingMeta.clear(); }
        }

        @JavascriptInterface
        public void shareAdd(String name, String mime, String b64) {
            try { shareBatch.add(writeShare(name, b64)); } catch (Exception e) { toast("Gagal menyiapkan file"); }
        }

        @JavascriptInterface
        public void shareCommit(String mime) {
            runOnUiThread(() -> {
                if (shareBatch.isEmpty()) return;
                Intent it;
                if (shareBatch.size() == 1) {
                    it = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM, shareBatch.get(0));
                    it.setClipData(ClipData.newRawUri("", shareBatch.get(0)));
                } else {
                    it = new Intent(Intent.ACTION_SEND_MULTIPLE).setType(mime).putParcelableArrayListExtra(Intent.EXTRA_STREAM, new ArrayList<>(shareBatch));
                    ClipData cd = ClipData.newRawUri("", shareBatch.get(0));
                    for (int i = 1; i < shareBatch.size(); i++) cd.addItem(new ClipData.Item(shareBatch.get(i)));
                    it.setClipData(cd);
                }
                it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                shareBatch.clear();
                startActivity(Intent.createChooser(it, "Bagikan"));
            });
        }

        @JavascriptInterface
        public void save(String name, String mime, String b64) {
            try {
                byte[] data = Base64.decode(b64, Base64.DEFAULT);
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.Downloads.DISPLAY_NAME, name);
                    v.put(MediaStore.Downloads.MIME_TYPE, mime);
                    v.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/Lembar");
                    Uri u = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    try (OutputStream os = getContentResolver().openOutputStream(u)) { os.write(data); }
                    toast("Tersimpan di Download/Lembar");
                } else {
                    // Android 8–9: bagikan saja (menyimpan butuh izin penyimpanan)
                    shareAdd(name, mime, b64); shareCommit(mime);
                }
            } catch (Exception e) { toast("Gagal menyimpan file"); }
        }

        @JavascriptInterface
        public String version() { return "0.4.1"; }
    }

    private Uri writeShare(String name, String b64) throws Exception {
        File dir = new File(getCacheDir(), "share");
        if (!dir.exists()) dir.mkdirs();
        String safe = name.replaceAll("[\\\\/:*?\"<>|]", " ").trim();
        File f = new File(dir, safe.isEmpty() ? "dokumen" : safe);
        try (FileOutputStream os = new FileOutputStream(f)) { os.write(Base64.decode(b64, Base64.DEFAULT)); }
        return FileProvider.getUriForFile(this, AUTH, f);
    }

    private void toast(String m) { runOnUiThread(() -> Toast.makeText(this, m, Toast.LENGTH_SHORT).show()); }

    // ---------- Kamera (getUserMedia) & pilih file ----------
    private class Chrome extends WebChromeClient {
        @Override
        public void onPermissionRequest(PermissionRequest req) {
            runOnUiThread(() -> {
                boolean wantsCam = false;
                for (String r : req.getResources()) if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r)) wantsCam = true;
                if (!wantsCam) { req.deny(); return; }
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
                    req.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
                } else {
                    pendingPermission = req;
                    requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAM_PERM);
                }
            });
        }

        @Override
        public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams params) {
            if (fileCallback != null) fileCallback.onReceiveValue(null);
            fileCallback = cb;
            if (params.isCaptureEnabled() && ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
                pendingChooser = params;
                requestPermissions(new String[]{Manifest.permission.CAMERA}, REQ_CAPTURE_PERM);
                return true;
            }
            openChooser(params);
            return true;
        }
    }

    private void openChooser(WebChromeClient.FileChooserParams params) {
        try {
            if (params.isCaptureEnabled()) {
                File dir = new File(getCacheDir(), "camera");
                if (!dir.exists()) dir.mkdirs();
                File f = new File(dir, "foto-" + System.currentTimeMillis() + ".jpg");
                cameraOut = FileProvider.getUriForFile(this, AUTH, f);
                Intent cam = new Intent(MediaStore.ACTION_IMAGE_CAPTURE).putExtra(MediaStore.EXTRA_OUTPUT, cameraOut)
                        .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
                startActivityForResult(cam, REQ_FILE);
                return;
            }
            cameraOut = null;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE);
            String[] types = mimeTypes(params.getAcceptTypes());
            if (types.length == 1) pick.setType(types[0]);
            else { pick.setType("*/*"); pick.putExtra(Intent.EXTRA_MIME_TYPES, types); }
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE);
            startActivityForResult(Intent.createChooser(pick, "Pilih file"), REQ_FILE);
        } catch (Exception e) {
            if (fileCallback != null) { fileCallback.onReceiveValue(null); fileCallback = null; }
            toast("Tidak bisa membuka pemilih file");
        }
    }

    // ".pdf,application/pdf,image/*" → daftar jenis MIME
    private String[] mimeTypes(String[] accept) {
        ArrayList<String> out = new ArrayList<>();
        if (accept != null) for (String a : accept) for (String part : a.split(",")) {
            String t = part.trim().toLowerCase();
            if (t.isEmpty()) continue;
            if (t.startsWith(".")) {
                String m = MimeTypeMap.getSingleton().getMimeTypeFromExtension(t.substring(1));
                if (m != null) t = m; else continue;
            }
            if (!out.contains(t)) out.add(t);
        }
        if (out.isEmpty()) out.add("*/*");
        return out.toArray(new String[0]);
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req != REQ_FILE || fileCallback == null) return;
        Uri[] result = null;
        if (res == RESULT_OK) {
            if (cameraOut != null) result = new Uri[]{cameraOut};
            else if (data != null) {
                if (data.getClipData() != null) {
                    ClipData c = data.getClipData();
                    result = new Uri[c.getItemCount()];
                    for (int i = 0; i < c.getItemCount(); i++) result[i] = c.getItemAt(i).getUri();
                } else if (data.getData() != null) result = new Uri[]{data.getData()};
            }
        }
        fileCallback.onReceiveValue(result);
        fileCallback = null;
        cameraOut = null;
    }

    @Override
    public void onRequestPermissionsResult(int req, @NonNull String[] perms, @NonNull int[] grants) {
        super.onRequestPermissionsResult(req, perms, grants);
        boolean ok = grants.length > 0 && grants[0] == PackageManager.PERMISSION_GRANTED;
        if (req == REQ_CAM_PERM && pendingPermission != null) {
            if (ok) pendingPermission.grant(new String[]{PermissionRequest.RESOURCE_VIDEO_CAPTURE});
            else pendingPermission.deny();
            pendingPermission = null;
        } else if (req == REQ_CAPTURE_PERM && pendingChooser != null) {
            if (ok) openChooser(pendingChooser);
            else if (fileCallback != null) { fileCallback.onReceiveValue(null); fileCallback = null; }
            pendingChooser = null;
        }
    }
}
