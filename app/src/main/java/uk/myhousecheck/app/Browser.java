package uk.myhousecheck.app;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.PixelCopy;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.io.ByteArrayOutputStream;

/**
 * A browser inside the app for the listing (Rightmove, Zoopla, OnTheMarket, the agent's site) and
 * the EPC register. You look at the page yourself; each button captures what is on screen, like a
 * screenshot, into the matching slot of the check. Nothing is collected automatically.
 */
final class Browser {
    interface Sink {
        void captured(String kind, String dataUrl);
        void closed();

        /** What advert-reader.js read from the page, as a JSON string literal. */
        void advert(String jsonLiteral);
    }

    private static final int BG = 0xFF0D1321, BAR = 0xFF121A2B, YELLOW = 0xFFFACC15, INK = 0xFFF4F6FB, MUTED = 0xFF9AA6BF;

    private final MainActivity activity;
    private final FrameLayout root;
    private final Sink sink;
    private LinearLayout box;
    private WebView view;
    private TextView title;
    private final Handler main = new Handler(Looper.getMainLooper());
    // Automatic reading of the advert the buyer opened: the page stays on screen, is read once it has loaded,
    // and closes by itself when its price, photos or floor plan were found.
    private boolean auto;
    private boolean autoStarted;
    private int autoTries;

    Browser(MainActivity activity, FrameLayout root, Sink sink) {
        this.activity = activity;
        this.root = root;
        this.sink = sink;
    }

    boolean isOpen() {
        return box != null;
    }

    private int dp(float v) {
        return (int) TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, activity.getResources().getDisplayMetrics());
    }

    private TextView button(String text, boolean primary, View.OnClickListener click) {
        TextView b = new TextView(activity);
        b.setText(text);
        b.setTextSize(13);
        b.setGravity(Gravity.CENTER);
        b.setTextColor(primary ? 0xFF1B1300 : INK);
        b.setPadding(dp(6), dp(10), dp(6), dp(10));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(primary ? YELLOW : 0xFF18223A);
        bg.setCornerRadius(dp(12));
        b.setBackground(bg);
        b.setOnClickListener(click);
        return b;
    }

    /** Opens the page; insets are the status and navigation bar heights in pixels. */
    void open(String url, int topInset, int bottomInset) {
        open(url, topInset, bottomInset, false);
    }

    /** As open, and with auto the advert is read as soon as it has loaded, then the page closes by itself. */
    void open(String url, int topInset, int bottomInset, boolean readItself) {
        auto = readItself;
        autoStarted = false;
        autoTries = 0;
        if (box != null) {
            view.loadUrl(url);
            return;
        }
        box = new LinearLayout(activity);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(BG);
        box.setClickable(true);
        box.setPadding(0, topInset, 0, bottomInset);

        // Top bar: close, page title
        LinearLayout top = new LinearLayout(activity);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(BAR);
        top.setPadding(dp(8), dp(6), dp(8), dp(6));
        TextView close = button("✕  Done", false, v -> close());
        top.addView(close, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        title = new TextView(activity);
        title.setTextColor(MUTED);
        title.setTextSize(12);
        title.setSingleLine(true);
        title.setPadding(dp(10), 0, 0, 0);
        title.setText(url);
        top.addView(title, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f));
        box.addView(top, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        view = new WebView(activity);
        view.setBackgroundColor(Color.WHITE);
        WebSettings s = view.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setBuiltInZoomControls(true);   // pinch to zoom, for floor plans
        s.setDisplayZoomControls(false);
        s.setAllowFileAccess(false);
        view.setWebChromeClient(new WebChromeClient());
        view.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
                String scheme = r.getUrl().getScheme();
                return !("https".equals(scheme) || "http".equals(scheme));   // stay on web pages only
            }

            @Override
            public void onPageFinished(WebView v, String u) {
                if (auto) {
                    if (title != null) title.setText("Reading the advert… it closes by itself");
                    if (!autoStarted) {
                        autoStarted = true;
                        // listings finish drawing their photos and floor plan a moment after the page loads
                        main.postDelayed(() -> readAdvert(true), 2500);
                    }
                    return;
                }
                if (title != null) title.setText(v.getTitle() == null || v.getTitle().isEmpty() ? u : v.getTitle());
            }
        });
        box.addView(view, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, 0, 1f));

        // Bottom bar: take the advert's own pictures, or keep what is on screen
        LinearLayout advertRow = new LinearLayout(activity);
        advertRow.setBackgroundColor(BAR);
        advertRow.setPadding(dp(8), dp(8), dp(8), 0);
        advertRow.addView(button("Take photos, floor plan and price from this advert", true, v -> readAdvert(false)),
                new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        box.addView(advertRow, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        TextView hint = new TextView(activity);
        hint.setText("Or keep exactly what is on screen: scroll to it, then tap where it goes.");
        hint.setTextColor(MUTED);
        hint.setTextSize(11.5f);
        hint.setPadding(dp(12), dp(8), dp(12), dp(2));
        hint.setBackgroundColor(BAR);
        box.addView(hint, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        LinearLayout bar = new LinearLayout(activity);
        bar.setOrientation(LinearLayout.HORIZONTAL);
        bar.setBackgroundColor(BAR);
        bar.setPadding(dp(8), dp(6), dp(8), dp(10));
        String[][] kinds = {{"photo", "House photo"}, {"floorplan", "Floor plan"}, {"listing", "Listing"}, {"epc", "EPC"}};
        for (int i = 0; i < kinds.length; i++) {
            final String kind = kinds[i][0], label = kinds[i][1];
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f);
            if (i > 0) lp.setMargins(dp(6), 0, 0, 0);
            bar.addView(button(label, false, v -> capture(kind, label)), lp);
        }
        box.addView(bar, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        root.addView(box, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        view.loadUrl(url);
    }

    void close() {
        if (box == null) return;
        root.removeView(box);
        try {
            view.stopLoading();
            view.destroy();
        } catch (Throwable ignored) {
        }
        box = null;
        view = null;
        title = null;
        sink.closed();
    }

    /** Android back: previous page, or close the browser. */
    void back() {
        if (view != null && view.canGoBack()) view.goBack();
        else close();
    }

    /** Reads the open advert (photos, floor plans, price, description) with advert-reader.js. */
    private void readAdvert(final boolean itself) {
        final WebView v = view;
        if (v == null || (itself && !auto)) return;
        String script;
        try (java.io.InputStream in = activity.getAssets().open("advert-reader.js")) {
            java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            script = out.toString("UTF-8");
        } catch (Exception e) {
            Toast.makeText(activity, "Could not read the advert", Toast.LENGTH_SHORT).show();
            return;
        }
        if (!itself) Toast.makeText(activity, "Reading the advert…", Toast.LENGTH_SHORT).show();
        v.evaluateJavascript(script, value -> {
            boolean found = found(value);
            if (itself && !found) {
                // tried again while the page draws; then the buyer takes over with the buttons
                if (++autoTries < 4 && view == v) { main.postDelayed(() -> readAdvert(true), 2000); return; }
                auto = false;
                if (title != null) title.setText("Not read automatically: tap the yellow button, or keep what is on screen");
                return;
            }
            if (value == null || "null".equals(value) || value.length() < 4) {
                Toast.makeText(activity, "Nothing could be read from this page. Use the buttons below to keep what is on screen.", Toast.LENGTH_LONG).show();
                return;
            }
            sink.advert(value);
            if (itself) {
                auto = false;
                if (title != null) title.setText("Advert read: closing…");
                main.postDelayed(() -> { if (view == v) close(); }, 1200);
            }
        });
    }

    /** Whether advert-reader.js found a price, a photo or a floor plan (its answer is a JSON text in a JS string). */
    private static boolean found(String value) {
        if (value == null || "null".equals(value) || value.length() < 4) return false;
        try {
            org.json.JSONObject a = new org.json.JSONObject(new org.json.JSONArray("[" + value + "]").getString(0));
            org.json.JSONArray photos = a.optJSONArray("photos"), plans = a.optJSONArray("plans");
            return (photos != null && photos.length() > 0) || (plans != null && plans.length() > 0) || a.optString("price", "").length() > 0;
        } catch (Exception e) {
            return false;
        }
    }

    /** Keeps exactly what is on screen in the page area, like a screenshot of it. */
    private void capture(final String kind, final String label) {
        final WebView v = view;
        if (v == null || v.getWidth() == 0 || v.getHeight() == 0) return;
        final Bitmap bmp = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
        int[] at = new int[2];
        v.getLocationInWindow(at);
        Rect area = new Rect(at[0], at[1], at[0] + v.getWidth(), at[1] + v.getHeight());
        try {
            PixelCopy.request(activity.getWindow(), area, bmp, result -> {
                if (result == PixelCopy.SUCCESS) deliver(kind, label, bmp);
                else drawInstead(v, kind, label);
            }, main);
        } catch (Throwable t) {
            drawInstead(v, kind, label);
        }
    }

    private void drawInstead(WebView v, String kind, String label) {
        try {
            Bitmap b = Bitmap.createBitmap(v.getWidth(), v.getHeight(), Bitmap.Config.ARGB_8888);
            v.draw(new Canvas(b));
            deliver(kind, label, b);
        } catch (Throwable t) {
            Toast.makeText(activity, "Could not capture the page", Toast.LENGTH_SHORT).show();
        }
    }

    private void deliver(String kind, String label, Bitmap bmp) {
        Bitmap b = bmp;
        int max = Math.max(b.getWidth(), b.getHeight());
        if (max > 1800) {
            float k = 1800f / max;
            b = Bitmap.createScaledBitmap(b, Math.round(b.getWidth() * k), Math.round(b.getHeight() * k), true);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 88, out);
        sink.captured(kind, "data:image/jpeg;base64," + android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP));
        Toast.makeText(activity, "Added: " + label, Toast.LENGTH_SHORT).show();
    }
}
