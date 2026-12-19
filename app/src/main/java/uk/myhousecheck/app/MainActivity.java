package uk.myhousecheck.app;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.Toast;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.window.OnBackInvokedDispatcher;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** One web screen (the app itself is in assets/) plus the phone-side helpers it needs. */
public class MainActivity extends Activity {
    static final String HOST = "appassets.androidplatform.net";
    static final String ORIGIN = "https://" + HOST + "/";
    private static final String TAG = "MyHouseCheck";
    private static final int REQ_FILES = 8;

    private FrameLayout root;
    private WebView web;
    private SharedPreferences prefs;
    private float density = 1f;
    private final ExecutorService executor = Executors.newFixedThreadPool(6);
    private final Handler main = new Handler(Looper.getMainLooper());
    private volatile String insetsJson = "{}";
    private int barTopPx = 0, barBottomPx = 0;
    // The in-app browser for listings and the EPC register
    private Browser browser;

    // Screenshots chosen in the page
    private ValueCallback<Uri[]> filesCallback;
    // Screenshots or a link shared into the app from another app, waiting for the page to take them
    private final Object sharedLock = new Object();
    private JSONArray sharedImages = new JSONArray();
    private String sharedText = "";
    // A report to open, from a tapped "Report ready" notification
    private volatile String openReportId = null;
    // Whether the app is on screen (no "Report ready" notification is needed then)
    private volatile boolean resumed = false;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("house-check", MODE_PRIVATE);
        density = getResources().getDisplayMetrics().density;
        // Look for a newer build on GitHub (also from the crash screen, as the new build may fix it)
        if (!BuildConfig.STORE) Updater.onOpen(this);

        String crash = App.readCrash(this);
        if (crash != null) {
            showReport("The app stopped last time. This report says why. Take a screenshot and send it to Claude, then tap Try again.", crash);
            return;
        }

        try {
            root = new FrameLayout(this);
            root.setBackgroundColor(0xFF0B0F1A);
            web = new WebView(this);
            web.setBackgroundColor(Color.rgb(11, 15, 26));
            WebSettings s = web.getSettings();
            s.setJavaScriptEnabled(true);
            s.setDomStorageEnabled(true);
            s.setAllowFileAccess(false);
            s.setAllowContentAccess(true);
            web.setWebChromeClient(new WebChromeClient() {
                @Override
                public boolean onConsoleMessage(ConsoleMessage m) {
                    Log.d(TAG, m.message() + " (" + m.sourceId() + ":" + m.lineNumber() + ")");
                    return true;
                }

                @Override
                public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                    return chooseFiles(callback, params == null || params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
                }
            });
            web.setWebViewClient(new WebViewClient() {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri u = request.getUrl();
                    if (HOST.equals(u.getHost())) return serveAsset(u.getPath());
                    return null;
                }

                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    Uri u = request.getUrl();
                    if (HOST.equals(u.getHost())) return false;
                    openExternal(u);
                    return true;
                }

                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    try {
                        ViewGroup parent = (ViewGroup) view.getParent();
                        if (parent != null) parent.removeView(view);
                        view.destroy();
                    } catch (Throwable ignored) {
                    }
                    web = null;
                    recreate();
                    return true;
                }
            });
            web.addJavascriptInterface(new Bridge(), "Android");
            root.addView(web, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
            browser = new Browser(this, root, new Browser.Sink() {
                @Override
                public void captured(String kind, String dataUrl) {
                    js("window.__captured && window.__captured(" + JSONObject.quote(kind) + "," + JSONObject.quote(dataUrl) + ")");
                }

                @Override
                public void closed() {
                    js("window.__browserClosed && window.__browserClosed()");
                }

                @Override
                public void advert(String jsonLiteral) {
                    js("window.__advert && window.__advert(" + jsonLiteral + ")");
                }
            });
            setContentView(root);
            setUpEdgeToEdge();
            if (Build.VERSION.SDK_INT >= 33) BackApi33.register(this);
            web.loadUrl(ORIGIN + "index.html");
            takeShareIntent(getIntent());
            takeOpenIntent(getIntent());
        } catch (Throwable t) {
            web = null;
            showReport("The screen could not start (Android System WebView may be updating or switched off). Take a screenshot and send it to Claude.", App.describe(this, t));
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeShareIntent(intent);
        takeOpenIntent(intent);
    }

    @Override
    protected void onResume() {
        super.onResume();
        resumed = true;
        js("window.__resumed && window.__resumed()");
    }

    @Override
    protected void onPause() {
        resumed = false;
        super.onPause();
    }

    /** "Report ready" notification tapped: the page opens that report. */
    private void takeOpenIntent(Intent intent) {
        if (intent == null) return;
        String id = intent.getStringExtra("report");
        if (id == null || id.isEmpty()) return;
        intent.removeExtra("report");
        openReportId = id;
        js("window.__openReady && window.__openReady()");
    }

    @Override
    protected void onDestroy() {
        hideFreeze();
        // The page does the check, so closing the app stops it: say so rather than leave the progress showing
        if (ReportService.running && isFinishing()) {
            ReportService.finish(this, null, "House check stopped", "The app was closed before the report was finished. Open it and run the check again.", true);
        }
        super.onDestroy();
        executor.shutdownNow();
        if (web != null) {
            try { web.destroy(); } catch (Throwable ignored) { }
            web = null;
        }
    }

    /* ------------------------------------------------------------------ Android 15+ edge-to-edge screens */

    @SuppressWarnings("deprecation")
    private void setUpEdgeToEdge() {
        Window w = getWindow();
        if (Build.VERSION.SDK_INT >= 30) {
            w.setDecorFitsSystemWindows(false);
        } else {
            w.getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
        if (Build.VERSION.SDK_INT < 35) {
            w.setStatusBarColor(Color.TRANSPARENT);
            w.setNavigationBarColor(Color.TRANSPARENT);
        }
        root.setOnApplyWindowInsetsListener((v, insets) -> {
            applyInsets(insets);
            return insets;
        });
        root.requestApplyInsets();
    }

    /** Tells the page how much room the status bar, navigation bar and keyboard take. */
    @SuppressWarnings("deprecation")
    private void applyInsets(WindowInsets insets) {
        int top, bottom, left, right, ime = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets kb = insets.getInsets(WindowInsets.Type.ime());
            top = bars.top;
            bottom = bars.bottom;
            left = bars.left;
            right = bars.right;
            ime = kb.bottom;
        } else {
            top = insets.getSystemWindowInsetTop();
            bottom = insets.getSystemWindowInsetBottom();
            left = insets.getSystemWindowInsetLeft();
            right = insets.getSystemWindowInsetRight();
            int stable = insets.getStableInsetBottom();
            if (bottom > stable + 100 * density) {
                ime = bottom;
                bottom = stable;
            }
        }
        barTopPx = top;
        barBottomPx = bottom;
        // With the keyboard up, the web screen shrinks so text boxes can scroll into view.
        if (web != null) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) web.getLayoutParams();
            int margin = Math.max(0, ime);
            if (lp != null && lp.bottomMargin != margin) {
                lp.bottomMargin = margin;
                web.setLayoutParams(lp);
            }
        }
        try {
            JSONObject o = new JSONObject();
            o.put("top", top / density);
            o.put("bottom", (ime > 0 ? 0 : bottom) / density);
            o.put("left", left / density);
            o.put("right", right / density);
            insetsJson = o.toString();
            js("window.__insets && window.__insets(" + o.getDouble("top") + "," + o.getDouble("bottom") + ","
                    + o.getDouble("left") + "," + o.getDouble("right") + ")");
        } catch (Exception ignored) {
        }
    }

    /* ------------------------------------------------------------------ back gesture */

    /** Android 13+: the back gesture is delivered here (Android 16 no longer calls onBackPressed). */
    static final class BackApi33 {
        static void register(MainActivity a) {
            a.getOnBackInvokedDispatcher().registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, a::handleBack);
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        handleBack();
    }

    void handleBack() {
        if (browser != null && browser.isOpen()) {
            browser.back();
            return;
        }
        final WebView w = web;
        if (w == null) { finish(); return; }
        try {
            w.evaluateJavascript("(window.onBack && window.onBack()) ? 'yes' : 'no'", value -> {
                if (value == null || !value.contains("yes")) finish();
            });
        } catch (Throwable t) {
            finish();
        }
    }

    /* ------------------------------------------------------------------ assets, errors, links */

    /** Serves files from the app's assets folder for the appassets web address. */
    private WebResourceResponse serveAsset(String path) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Cache-Control", "no-cache");
        if (path == null || path.equals("/") || path.isEmpty()) path = "/index.html";
        String name = path.startsWith("/") ? path.substring(1) : path;
        if (name.contains("..")) return notFound(headers);
        try {
            InputStream in = getAssets().open(name);
            return new WebResourceResponse(mimeFor(name), "UTF-8", 200, "OK", headers, in);
        } catch (Exception e) {
            return notFound(headers);
        }
    }

    private static WebResourceResponse notFound(Map<String, String> headers) {
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", headers,
                new ByteArrayInputStream("Not found".getBytes(StandardCharsets.UTF_8)));
    }

    private static String mimeFor(String name) {
        String n = name.toLowerCase(Locale.ROOT);
        if (n.endsWith(".html")) return "text/html";
        if (n.endsWith(".js")) return "text/javascript";
        if (n.endsWith(".css")) return "text/css";
        if (n.endsWith(".json")) return "application/json";
        if (n.endsWith(".svg")) return "image/svg+xml";
        if (n.endsWith(".png")) return "image/png";
        return "application/octet-stream";
    }

    /** Plain screen (no WebView) showing an error report with Try again and Share buttons. */
    private void showReport(String intro, final String report) {
        int pad = (int) (16 * getResources().getDisplayMetrics().density);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(pad, pad * 3, pad, pad * 3);

        TextView head = new TextView(this);
        head.setText(intro);
        head.setTextSize(16);
        box.addView(head);

        LinearLayout buttons = new LinearLayout(this);
        buttons.setOrientation(LinearLayout.HORIZONTAL);
        Button retry = new Button(this);
        retry.setText("Try again");
        retry.setOnClickListener(v -> {
            App.clearCrash(this);
            recreate();
        });
        Button share = new Button(this);
        share.setText("Share report");
        share.setOnClickListener(v -> {
            Intent send = new Intent(Intent.ACTION_SEND);
            send.setType("text/plain");
            send.putExtra(Intent.EXTRA_TEXT, report);
            try { startActivity(Intent.createChooser(send, "Share crash report")); } catch (Throwable ignored) { }
        });
        buttons.addView(retry);
        buttons.addView(share);
        box.addView(buttons);

        TextView body = new TextView(this);
        body.setText(report);
        body.setTextSize(12);
        body.setTypeface(Typeface.MONOSPACE);
        body.setTextIsSelectable(true);
        body.setPadding(0, pad, 0, 0);
        box.addView(body);

        ScrollView scroll = new ScrollView(this);
        scroll.addView(box, new ViewGroup.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        setContentView(scroll);
    }

    private void openExternal(Uri u) {
        String scheme = u.getScheme();
        if (!"https".equals(scheme) && !"http".equals(scheme)) return;
        try { startActivity(new Intent(Intent.ACTION_VIEW, u)); } catch (Throwable ignored) { }
    }

    private void js(final String code) {
        main.post(() -> {
            WebView w = web;
            if (w == null) return;
            try { w.evaluateJavascript(code, null); } catch (Throwable ignored) { }
        });
    }

    /* ------------------------------------------------------------------ "Export in progress": the screen stays still */

    /*
     * While the PDF is made, the flood map is moved and switched between layers so that each one
     * can be copied. A window of its own goes over the app with a still picture of the screen and
     * the message. PixelCopy reads only the app's own window, so the copies are of the map, not of
     * this cover.
     */
    private android.app.Dialog freezeDialog;
    private TextView freezeLabel;
    private Bitmap freezeShot;
    private boolean freezeWanted = false;
    private final Runnable freezeTimeout = this::hideFreeze;

    private void showFreeze(final String text, final Runnable then) {
        freezeWanted = true;
        main.removeCallbacks(freezeTimeout);
        main.postDelayed(freezeTimeout, 90_000);   // never leaves the app covered if the page stops answering
        if (freezeDialog != null) { freezeLabel.setText(text); then.run(); return; }
        final View decor = getWindow().getDecorView();
        final int w = decor.getWidth(), h = decor.getHeight();
        if (w < 1 || h < 1) { coverWith(null, text); then.run(); return; }
        try {
            final Bitmap shot = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
            android.view.PixelCopy.request(getWindow(), shot, result -> {
                if (result != android.view.PixelCopy.SUCCESS) { shot.recycle(); coverWith(null, text); }
                else coverWith(shot, text);
                then.run();
            }, main);
        } catch (Exception e) {
            coverWith(null, text);
            then.run();
        }
    }

    private void coverWith(Bitmap shot, String text) {
        if (!freezeWanted || freezeDialog != null || isFinishing()) { if (shot != null) shot.recycle(); return; }
        android.app.Dialog dlg = new android.app.Dialog(this, android.R.style.Theme_Black_NoTitleBar);
        FrameLayout cover = new FrameLayout(this);
        if (shot != null) {
            android.widget.ImageView still = new android.widget.ImageView(this);
            still.setScaleType(android.widget.ImageView.ScaleType.FIT_XY);
            still.setImageBitmap(shot);
            cover.addView(still, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        }
        View shade = new View(this);
        shade.setBackgroundColor(0xB30B1220);
        cover.addView(shade, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(android.view.Gravity.CENTER);
        int pad = Math.round(22 * density);
        box.setPadding(pad, pad, pad, pad);
        android.graphics.drawable.GradientDrawable bg = new android.graphics.drawable.GradientDrawable();
        bg.setColor(0xFF1B2436);
        bg.setCornerRadius(16 * density);
        box.setBackground(bg);
        android.widget.ProgressBar spin = new android.widget.ProgressBar(this);
        box.addView(spin, new LinearLayout.LayoutParams(Math.round(40 * density), Math.round(40 * density)));
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextColor(Color.WHITE);
        label.setTextSize(17);
        label.setTypeface(Typeface.DEFAULT_BOLD);
        label.setGravity(android.view.Gravity.CENTER);
        label.setPadding(0, Math.round(14 * density), 0, 0);
        box.addView(label, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        FrameLayout.LayoutParams at = new FrameLayout.LayoutParams(Math.round(280 * density), ViewGroup.LayoutParams.WRAP_CONTENT);
        at.gravity = android.view.Gravity.CENTER;
        cover.addView(box, at);
        dlg.setContentView(cover);
        dlg.setCancelable(false);
        Window win = dlg.getWindow();
        if (win != null) {
            win.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
            win.setWindowAnimations(0);
            win.addFlags(android.view.WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS | android.view.WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN);
            win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND);
            win.setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(0xFF0B1220));
        }
        try { dlg.show(); } catch (Exception e) { if (shot != null) shot.recycle(); return; }
        freezeDialog = dlg;
        freezeLabel = label;
        freezeShot = shot;
    }

    private void hideFreeze() {
        freezeWanted = false;
        main.removeCallbacks(freezeTimeout);
        if (freezeDialog != null) { try { freezeDialog.dismiss(); } catch (Exception ignored) { } }
        freezeDialog = null;
        freezeLabel = null;
        if (freezeShot != null) { freezeShot.recycle(); freezeShot = null; }
    }

    /** Sends a result back to the page: window.__native(id, ok, data). */
    private void reply(final String id, final boolean ok, final String data) {
        js("window.__native && window.__native(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(data == null ? "" : data) + ")");
    }

    /* ------------------------------------------------------------------ screenshots from the page */

    /** The page's "Add screenshots" button: pick one or more pictures from the phone. */
    private boolean chooseFiles(ValueCallback<Uri[]> callback, boolean multiple) {
        if (filesCallback != null) filesCallback.onReceiveValue(null);
        filesCallback = callback;
        try {
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("image/*");
            if (multiple) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
            startActivityForResult(Intent.createChooser(pick, "Choose screenshots"), REQ_FILES);
            return true;
        } catch (Throwable t) {
            Log.w(TAG, "files", t);
            filesCallback.onReceiveValue(null);
            filesCallback = null;
            return true;
        }
    }

    @Override
    @SuppressWarnings("deprecation")
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode != REQ_FILES) return;
        List<Uri> out = new ArrayList<>();
        if (resultCode == RESULT_OK && data != null) {
            ClipData clip = data.getClipData();
            if (clip != null) {
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) out.add(u);
                }
            } else if (data.getData() != null) {
                out.add(data.getData());
            }
        }
        if (filesCallback != null) {
            filesCallback.onReceiveValue(out.isEmpty() ? null : out.toArray(new Uri[0]));
            filesCallback = null;
        }
    }

    /* ------------------------------------------------------------------ sharing into the app */

    /** Screenshots or a Rightmove/Zoopla link shared from another app: kept until the page takes them. */
    @SuppressWarnings("deprecation")
    private void takeShareIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) return;
        final List<Uri> uris = new ArrayList<>();
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            }
            if (uris.isEmpty() && intent.getClipData() != null) {
                ClipData clip = intent.getClipData();
                for (int i = 0; i < clip.getItemCount(); i++) {
                    Uri u = clip.getItemAt(i).getUri();
                    if (u != null) uris.add(u);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "share", t);
        }
        final String text = intent.getStringExtra(Intent.EXTRA_TEXT);
        // Handled once: a later rotation or relaunch must not add the same pictures again
        intent.setAction(Intent.ACTION_MAIN);
        executor.execute(() -> {
            JSONArray images = new JSONArray();
            for (Uri u : uris) {
                try {
                    images.put(readImage(u));
                } catch (Throwable t) {
                    Log.w(TAG, "shared image", t);
                }
            }
            synchronized (sharedLock) {
                for (int i = 0; i < images.length(); i++) sharedImages.put(images.opt(i));
                if (text != null && !text.trim().isEmpty()) sharedText = text.trim();
            }
            js("window.__sharedReady && window.__sharedReady()");
        });
    }

    /** A picture as a JPEG data address, at most 1800 pixels on its long side. */
    private String readImage(Uri u) throws Exception {
        byte[] bytes;
        try (InputStream in = getContentResolver().openInputStream(u)) {
            if (in == null) throw new IllegalStateException("could not open the picture");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) {
                buf.write(b, 0, n);
                if (buf.size() > 40_000_000) throw new IllegalStateException("picture too large");
            }
            bytes = buf.toByteArray();
        }
        BitmapFactory.Options bounds = new BitmapFactory.Options();
        bounds.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
        int sample = 1;
        while (Math.max(bounds.outWidth, bounds.outHeight) / (sample * 2) >= 1800) sample *= 2;
        BitmapFactory.Options opts = new BitmapFactory.Options();
        opts.inSampleSize = sample;
        Bitmap bmp = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, opts);
        if (bmp == null) throw new IllegalStateException("not a picture");
        int max = Math.max(bmp.getWidth(), bmp.getHeight());
        if (max > 1800) {
            float k = 1800f / max;
            bmp = Bitmap.createScaledBitmap(bmp, Math.round(bmp.getWidth() * k), Math.round(bmp.getHeight() * k), true);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        bmp.compress(Bitmap.CompressFormat.JPEG, 88, out);
        return "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
    }

    /* ------------------------------------------------------------------ saved reports and PDF files */

    private File reportsDir() {
        File d = new File(getFilesDir(), "reports");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static String safeName(String name) {
        String n = name == null ? "" : name.replaceAll("[^A-Za-z0-9_-]", "");
        if (n.isEmpty()) throw new IllegalArgumentException("bad name");
        return n;
    }

    private static String readText(File f) throws Exception {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] b = new byte[16384];
            int n;
            while ((n = in.read(b)) > 0) out.write(b, 0, n);
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** Saves a PDF into Downloads/My House Check and returns its address (content URI). */
    private String savePdf(String name, String base64) throws Exception {
        if (Build.VERSION.SDK_INT < 29) throw new IllegalStateException("saving needs Android 10 or newer");
        byte[] bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT);
        android.content.ContentValues cv = new android.content.ContentValues();
        cv.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name);
        cv.put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/pdf");
        cv.put(android.provider.MediaStore.Downloads.RELATIVE_PATH, "Download/My House Check");
        Uri uri = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
        if (uri == null) throw new IllegalStateException("could not create the file");
        try (java.io.OutputStream os = getContentResolver().openOutputStream(uri)) {
            if (os == null) throw new IllegalStateException("could not write the file");
            os.write(bytes);
        }
        return uri.toString();
    }

    private void openOrShare(String uri, boolean share) {
        try {
            Uri u = Uri.parse(uri);
            Intent i;
            if (share) {
                i = new Intent(Intent.ACTION_SEND);
                i.setType("application/pdf");
                i.putExtra(Intent.EXTRA_STREAM, u);
            } else {
                i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(u, "application/pdf");
            }
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(Intent.createChooser(i, share ? "Share the report" : "Open the report"));
        } catch (Throwable t) {
            Log.w(TAG, "pdf", t);
        }
    }

    /* ------------------------------------------------------------------ bridge */

    final class Bridge {
        @JavascriptInterface
        public String getPref(String name) {
            return prefs.getString(name, "");
        }

        @JavascriptInterface
        public void setPref(String name, String value) {
            prefs.edit().putString(name, value).apply();
        }

        @JavascriptInterface
        public String version() {
            return BuildConfig.VERSION_NAME;
        }

        @JavascriptInterface
        public boolean isStore() {
            return BuildConfig.STORE;
        }

        @JavascriptInterface
        public void checkUpdate() {
            if (BuildConfig.STORE) return;
            runOnUiThread(() -> Updater.check(MainActivity.this, true));
        }

        @JavascriptInterface
        public void open(String url) {
            if (url != null && url.startsWith("https://")) runOnUiThread(() -> openExternal(Uri.parse(url)));
        }

        @JavascriptInterface
        public String insets() {
            return insetsJson;
        }

        /** spec: see Net.request. Answers through window.__native(id, ok, data); streamed answers report progress through window.__progress(id, bytes). */
        @JavascriptInterface
        public void http(final String id, final String spec) {
            final boolean stream = spec != null && spec.contains("\"stream\":true");
            executor.execute(() -> {
                try {
                    Net.Progress p = stream ? (bytes, thinking) -> js("window.__progress && window.__progress(" + JSONObject.quote(id) + "," + bytes + "," + thinking + ")") : null;
                    reply(id, true, Net.request(spec, p));
                } catch (Throwable t) {
                    reply(id, false, t.getClass().getSimpleName() + ": " + t.getMessage());
                }
            });
        }

        /** Android 13+: asks once for permission to show notifications (progress and "Report ready"). */
        @JavascriptInterface
        public void askNotify() {
            if (Build.VERSION.SDK_INT < 33) return;
            runOnUiThread(() -> {
                try {
                    if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                        requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 9);
                    }
                } catch (Throwable t) {
                    Log.w(TAG, "notify permission", t);
                }
            });
        }

        @JavascriptInterface
        public void bgStart(String title) {
            ReportService.start(getApplicationContext(), title);
        }

        @JavascriptInterface
        public void bgProgress(int pct, String text) {
            ReportService.progress(getApplicationContext(), pct, text);
        }

        /** The report is saved: stop the service and, if the app is not on screen, say it is ready. */
        @JavascriptInterface
        public void bgDone(String reportId, String title, String text) {
            ReportService.finish(getApplicationContext(), reportId, title, text, !resumed);
        }

        @JavascriptInterface
        public void bgFail(String text) {
            ReportService.finish(getApplicationContext(), null, "House check stopped", text, !resumed);
        }

        /** Opens a page (listing, agent's site, EPC register) in the in-app browser with capture buttons. */
        /**
         * Copies part of the app's own screen (a box in page pixels: {x, y, w, h}) as a JPEG, for
         * pictures in the PDF that match what the app shows (the Google flood map).
         * Answers through window.__native(id, ok, dataUrl).
         */
        @JavascriptInterface
        public void snap(final String id, final String specJson) {
            runOnUiThread(() -> {
                try {
                    JSONObject spec = new JSONObject(specJson);
                    float d = getResources().getDisplayMetrics().density;
                    int[] loc = new int[2];
                    web.getLocationInWindow(loc);
                    int left = Math.max(0, Math.round(loc[0] + (float) spec.getDouble("x") * d));
                    int top = Math.max(0, Math.round(loc[1] + (float) spec.getDouble("y") * d));
                    int right = Math.min(getWindow().getDecorView().getWidth(), Math.round(loc[0] + (float) (spec.getDouble("x") + spec.getDouble("w")) * d));
                    int bottom = Math.min(getWindow().getDecorView().getHeight(), Math.round(loc[1] + (float) (spec.getDouble("y") + spec.getDouble("h")) * d));
                    if (right - left < 20 || bottom - top < 20) { reply(id, false, "the map is not on screen"); return; }
                    final android.graphics.Rect rect = new android.graphics.Rect(left, top, right, bottom);
                    final Bitmap bmp = Bitmap.createBitmap(right - left, bottom - top, Bitmap.Config.ARGB_8888);
                    android.view.PixelCopy.request(getWindow(), rect, bmp, result -> {
                        if (result != android.view.PixelCopy.SUCCESS) { reply(id, false, "screen copy failed (" + result + ")"); return; }
                        new Thread(() -> {
                            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                            bmp.compress(Bitmap.CompressFormat.JPEG, 88, out);
                            bmp.recycle();
                            reply(id, true, "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP));
                        }).start();
                    }, new Handler(Looper.getMainLooper()));
                } catch (Exception e) {
                    reply(id, false, String.valueOf(e.getMessage()));
                }
            });
        }

        /** Covers the app with a still picture of the screen and a message ({text}); answers when it shows. */
        @JavascriptInterface
        public void freeze(final String id, final String specJson) {
            runOnUiThread(() -> {
                String text = "Export in progress…";
                try { text = new JSONObject(specJson).optString("text", text); } catch (Exception ignored) { }
                showFreeze(text, () -> reply(id, true, ""));
            });
        }

        @JavascriptInterface
        public void unfreeze(final String id, final String specJson) {
            runOnUiThread(() -> { hideFreeze(); reply(id, true, ""); });
        }

        /** A short message that shows over the app's browser too. */
        @JavascriptInterface
        public void say(final String msg) {
            runOnUiThread(() -> Toast.makeText(MainActivity.this, msg == null ? "" : msg, Toast.LENGTH_LONG).show());
        }

        @JavascriptInterface
        public void browse(final String url) {
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
            runOnUiThread(() -> {
                if (browser != null) browser.open(url, barTopPx, barBottomPx);
            });
        }

        /** Opens the advert the buyer gave and reads it once it has loaded; the page shows and then closes by itself. */
        @JavascriptInterface
        public void browseRead(final String url) {
            if (url == null || !(url.startsWith("https://") || url.startsWith("http://"))) return;
            runOnUiThread(() -> {
                if (browser != null) browser.open(url, barTopPx, barBottomPx, true);
            });
        }

        /** The report id from a tapped notification, once. */
        @JavascriptInterface
        public String takeOpenReport() {
            String id = openReportId;
            openReportId = null;
            return id == null ? "" : id;
        }

        /** {"images": [data addresses], "text": shared text}; empties the waiting list. */
        @JavascriptInterface
        public String takeShared() {
            synchronized (sharedLock) {
                try {
                    JSONObject o = new JSONObject();
                    o.put("images", sharedImages);
                    o.put("text", sharedText);
                    sharedImages = new JSONArray();
                    sharedText = "";
                    return o.toString();
                } catch (Exception e) {
                    return "{\"images\":[],\"text\":\"\"}";
                }
            }
        }

        @JavascriptInterface
        public boolean saveReport(String name, String json) {
            try (FileOutputStream out = new FileOutputStream(new File(reportsDir(), safeName(name) + ".json"))) {
                out.write(json.getBytes(StandardCharsets.UTF_8));
                return true;
            } catch (Throwable t) {
                Log.w(TAG, "save report", t);
                return false;
            }
        }

        @JavascriptInterface
        public String loadReport(String name) {
            try {
                return readText(new File(reportsDir(), safeName(name) + ".json"));
            } catch (Throwable t) {
                return "";
            }
        }

        /** Names of the saved reports, newest first. */
        @JavascriptInterface
        public String listReports() {
            JSONArray out = new JSONArray();
            File[] files = reportsDir().listFiles();
            if (files != null) {
                Arrays.sort(files, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
                for (File f : files) {
                    String n = f.getName();
                    if (n.endsWith(".json")) out.put(n.substring(0, n.length() - 5));
                }
            }
            return out.toString();
        }

        @JavascriptInterface
        public boolean deleteReport(String name) {
            try {
                return new File(reportsDir(), safeName(name) + ".json").delete();
            } catch (Throwable t) {
                return false;
            }
        }

        @JavascriptInterface
        public void savePdf(final String id, final String json) {
            executor.execute(() -> {
                try {
                    JSONObject o = new JSONObject(json);
                    reply(id, true, MainActivity.this.savePdf(o.getString("name"), o.getString("data")));
                } catch (Throwable t) {
                    reply(id, false, String.valueOf(t.getMessage()));
                }
            });
        }

        @JavascriptInterface
        public void openFile(final String uri) {
            runOnUiThread(() -> openOrShare(uri, false));
        }

        @JavascriptInterface
        public void shareFile(final String uri) {
            runOnUiThread(() -> openOrShare(uri, true));
        }

        /** Shares plain text (the check log) through Android's share sheet, or copies it if nothing can take it. */
        @JavascriptInterface
        public void shareText(final String title, final String text) {
            runOnUiThread(() -> {
                try {
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType("text/plain");
                    send.putExtra(Intent.EXTRA_SUBJECT, title);
                    send.putExtra(Intent.EXTRA_TEXT, text);
                    startActivity(Intent.createChooser(send, title));
                } catch (Exception e) {
                    copy(text);
                }
            });
        }

        @JavascriptInterface
        public void copyText(final String text) {
            runOnUiThread(() -> copy(text));
        }
    }

    private void copy(String text) {
        android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
        if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("My House Check log", text));
        Toast.makeText(this, "Log copied", Toast.LENGTH_SHORT).show();
    }
}
