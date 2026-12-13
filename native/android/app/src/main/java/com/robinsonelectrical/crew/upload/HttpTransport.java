package com.robinsonelectrical.crew.upload;

import android.util.Base64;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.SocketTimeoutException;
import java.net.URL;
import java.net.URLEncoder;
import java.net.UnknownHostException;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Sends one photo the same way the app does: POST to the web app with ?path= and the token in the JSON body.
 * Apps Script answers a POST with a 302 to script.googleusercontent.com, which is read with a GET.
 * Running natively means no browser CORS rules, and every failure keeps its real status.
 */
public final class HttpTransport implements UploadEngine.Transport {
    private static final int CONNECT_MS = 30000;
    private static final int UPLOAD_READ_MS = 150000;
    private static final int PROBE_READ_MS = 45000;
    private final String url;
    private final String token;
    private final UploadStore store;

    public HttpTransport(String url, String token, UploadStore store) {
        this.url = url;
        this.token = token;
        this.store = store;
    }

    @Override
    public UploadEngine.Reply send(UploadEngine.Item item) {
        JSONObject meta = store.meta(item.id);
        byte[] bytes = store.bytes(item.id);
        if (meta == null || bytes == null) return UploadEngine.Reply.json(410, false, null, null, "bytes-missing", null);
        try {
            JSONObject body = new JSONObject();
            body.put("path", item.route);
            body.put("token", token);
            body.put("contentBase64", Base64.encodeToString(bytes, Base64.NO_WRAP));
            body.put("dateStamp", meta.optString("dateStamp"));
            body.put("uniqueId", meta.optString("uniqueId"));
            body.put("jobId", meta.optString("jobId"));
            return post(item.route, body.toString(), UPLOAD_READ_MS);
        } catch (JSONException err) {
            return UploadEngine.Reply.json(400, false, null, null, "bad-photo-record", null);
        }
    }

    @Override
    public UploadEngine.Reply probe() {
        try {
            JSONObject body = new JSONObject();
            body.put("path", "/api/jobs");
            body.put("token", token);
            return post("/api/jobs", body.toString(), PROBE_READ_MS);
        } catch (JSONException err) {
            return UploadEngine.Reply.io("probe");
        }
    }

    private UploadEngine.Reply post(String route, String body, int readMs) {
        HttpURLConnection conn = null;
        try {
            URL target = new URL(url + "?path=" + URLEncoder.encode(route, "UTF-8").replace("+", "%20"));
            byte[] out = body.getBytes(StandardCharsets.UTF_8);
            conn = (HttpURLConnection) target.openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(CONNECT_MS);
            conn.setReadTimeout(readMs);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "text/plain;charset=utf-8");
            conn.setFixedLengthStreamingMode(out.length);
            try (OutputStream stream = conn.getOutputStream()) { stream.write(out); }
            int code = conn.getResponseCode();
            int hops = 0;
            while (isRedirect(code) && hops < 5) {
                String location = conn.getHeaderField("Location");
                conn.disconnect();
                conn = null;
                if (location == null || location.isEmpty()) break;
                target = new URL(target, location);
                conn = (HttpURLConnection) target.openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(CONNECT_MS);
                conn.setReadTimeout(readMs);
                conn.setRequestMethod("GET");
                code = conn.getResponseCode();
                hops++;
            }
            if (conn == null) return UploadEngine.Reply.io("redirect without an address");
            String text = readAll(code >= 400 ? conn.getErrorStream() : conn.getInputStream());
            return parse(code, text);
        } catch (SocketTimeoutException err) {
            return UploadEngine.Reply.io("timed out");
        } catch (UnknownHostException err) {
            return UploadEngine.Reply.io("no connection");
        } catch (IOException err) {
            String message = err.getMessage();
            return UploadEngine.Reply.io(err.getClass().getSimpleName() + (message == null ? "" : ": " + (message.length() > 60 ? message.substring(0, 60) : message)));
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    static boolean isRedirect(int code) {
        return code == 301 || code == 302 || code == 303 || code == 307 || code == 308;
    }

    static UploadEngine.Reply parse(int httpStatus, String text) {
        try {
            JSONObject data = new JSONObject(text == null ? "" : text);
            String remote = data.isNull("remoteItemId") ? null : data.optString("remoteItemId", null);
            String uploaded = data.isNull("uploadedAt") ? null : data.optString("uploadedAt", null);
            String error = data.isNull("error") ? null : data.optString("error", null);
            String detail = data.isNull("detail") ? null : data.optString("detail", null);
            return new UploadEngine.Reply(false, httpStatus, true, data.optInt("status", httpStatus), data.optBoolean("acknowledged", false), remote, uploaded, error, detail);
        } catch (JSONException err) {
            return new UploadEngine.Reply(false, httpStatus, false, httpStatus, false, null, null, null, null);
        }
    }

    private static String readAll(InputStream in) throws IOException {
        if (in == null) return "";
        try (InputStream stream = in) {
            ByteArrayOutputStream buffer = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            while ((n = stream.read(chunk)) != -1) {
                buffer.write(chunk, 0, n);
                if (buffer.size() > 2 * 1024 * 1024) break;
            }
            return new String(buffer.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
