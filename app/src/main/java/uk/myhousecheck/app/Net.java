package uk.myhousecheck.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;

/**
 * HTTPS requests for the page (data sources and the Claude API). Made here rather than in the
 * page so that sites without cross-origin headers still work.
 */
final class Net {
    private Net() {}

    private static final java.util.regex.Pattern THOUGHT = java.util.regex.Pattern.compile("\"thought\"\\s*:\\s*true");

    static final String UA = "MyHouseCheck/1.0 (Android; https://github.com/BDS2929/House-check-app-and)";

    /**
     * Told how many bytes of a streamed answer have arrived so far (about twice a second), and
     * whether the latest part was the AI's thinking rather than the report itself.
     */
    interface Progress {
        void onBytes(long bytes, boolean thinking);
    }

    /**
     * The page the buyer has open in the app's browser, fetched once more as that browser (same
     * sign-in cookies, same browser name) so the app can read it without running anything in the
     * website. Returns the page's text, or "" if it could not be read.
     */
    static String page(String url, String cookie, String userAgent) {
        HttpURLConnection c = null;
        try {
            if (url == null || !url.startsWith("https://")) return "";
            c = (HttpURLConnection) new URL(url).openConnection();
            c.setConnectTimeout(20000);
            c.setReadTimeout(30000);
            c.setInstanceFollowRedirects(true);
            if (cookie != null && !cookie.isEmpty()) c.setRequestProperty("Cookie", cookie);
            if (userAgent != null && !userAgent.isEmpty()) c.setRequestProperty("User-Agent", userAgent);
            c.setRequestProperty("Accept", "text/html,application/xhtml+xml");
            if (c.getResponseCode() / 100 != 2) return "";
            byte[] b = read(c.getInputStream(), null);
            if (b.length > 8 * 1024 * 1024) return "";
            return new String(b, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Plain GET returning {"status": code, "body": text}. */
    static String get(String url) throws Exception {
        JSONObject spec = new JSONObject();
        spec.put("url", url);
        return request(spec.toString());
    }

    /**
     * spec: {"url", "method" (GET/POST), "headers": {..}, "body": text, "binary": true/false, "timeout": seconds,
     * "follow": false to get a redirect's "location" instead of following it}.
     * Returns {"status", "body"} for text, or {"status", "type", "base64"} for binary answers.
     * Throws only if the request could not be made at all.
     */
    private static final java.util.Set<String> ALLOWED_HEADERS = new java.util.HashSet<>(java.util.Arrays.asList(
            "authorization", "x-api-key", "x-goog-api-key", "anthropic-version", "anthropic-beta", "content-type", "accept",
            "ocp-apim-subscription-key", "referer"));

    static String request(String specJson) throws Exception {
        return request(specJson, null);
    }

    static String request(String specJson, Progress progress) throws Exception {
        JSONObject spec = new JSONObject(specJson);
        boolean stream = spec.optBoolean("stream", false);
        String url = spec.getString("url");
        if (!url.startsWith("https://")) throw new IllegalArgumentException("Only https addresses are allowed");
        String method = spec.optString("method", "GET").toUpperCase(java.util.Locale.ROOT);
        if (!"GET".equals(method) && !"POST".equals(method)) throw new IllegalArgumentException("Only GET and POST are used");
        boolean binary = spec.optBoolean("binary", false);
        int timeout = Math.max(10, Math.min(900, spec.optInt("timeout", 60)));
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(20000);
            c.setReadTimeout(timeout * 1000);
            c.setRequestMethod(method);
            if (spec.has("follow") && !spec.optBoolean("follow", true)) c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", UA);
            c.setRequestProperty("Accept", binary ? "*/*" : stream ? "text/event-stream, application/json" : "application/json");
            JSONObject headers = spec.optJSONObject("headers");
            if (headers != null) {
                Iterator<String> keys = headers.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    // only the headers the app's own requests need (keys for the services, content type, referer for pictures)
                    if (ALLOWED_HEADERS.contains(k.toLowerCase(java.util.Locale.ROOT))) c.setRequestProperty(k, headers.getString(k));
                }
            }
            if (spec.has("body") && !"GET".equals(method)) {
                byte[] body = spec.getString("body").getBytes(StandardCharsets.UTF_8);
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = c.getOutputStream()) {
                    os.write(body);
                }
            }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            byte[] bytes = in == null ? new byte[0] : read(in, code < 400 ? progress : null);
            JSONObject o = new JSONObject();
            o.put("status", code);
            String location = c.getHeaderField("Location");
            if (location != null) o.put("location", location);
            if (binary && code < 400) {
                o.put("type", c.getContentType() == null ? "" : c.getContentType());
                o.put("base64", android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP));
            } else {
                o.put("body", new String(bytes, StandardCharsets.UTF_8));
            }
            return o.toString();
        } finally {
            c.disconnect();
        }
    }

    private static byte[] read(InputStream in, Progress progress) throws Exception {
        try (InputStream s = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[16384];
            int n;
            long last = 0;
            boolean thinking = false;
            while ((n = s.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > 12_000_000) throw new IllegalStateException("Response too large");
                if (progress != null) {
                    String part = new String(buf, 0, n, java.nio.charset.StandardCharsets.ISO_8859_1);
                    if (THOUGHT.matcher(part).find()) thinking = true;
                    else if (part.contains("\"text\"") || part.contains("partial_json")) thinking = false;
                    long now = System.currentTimeMillis();
                    if (now - last > 450) {
                        last = now;
                        progress.onBytes(out.size(), thinking);
                    }
                }
            }
            if (progress != null) progress.onBytes(out.size(), false);
            return out.toByteArray();
        }
    }
}
