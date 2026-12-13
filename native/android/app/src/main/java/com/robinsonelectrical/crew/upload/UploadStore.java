package com.robinsonelectrical.crew.upload;

import android.content.Context;
import android.content.SharedPreferences;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Photos waiting to go up, kept in the app's private files so they survive the app being closed or the phone restarting.
 * Each photo is one .bin (the already-shrunk JPEG) plus one .json with where it goes. Finished photos leave a small
 * result file until the app has read it, so the app can mark them uploaded and never send them twice.
 */
public final class UploadStore {
    private static final Object LOCK = new Object();
    private static final String PREFS = "robinson_photo_uploader";
    private final File queueDir;
    private final File resultDir;
    private final SharedPreferences prefs;

    public UploadStore(Context context) {
        File root = new File(context.getFilesDir(), "photo-upload");
        queueDir = new File(root, "queue");
        resultDir = new File(root, "results");
        queueDir.mkdirs();
        resultDir.mkdirs();
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    public static String safeId(String id) {
        if (id == null) return "";
        String clean = id.replaceAll("[^A-Za-z0-9_-]", "");
        return clean.length() > 80 ? clean.substring(0, 80) : clean;
    }

    public void setAuth(String url, String token) {
        synchronized (LOCK) {
            prefs.edit().putString("url", url == null ? "" : url).putString("token", token == null ? "" : token).apply();
        }
    }

    public String url() { return prefs.getString("url", ""); }
    public String token() { return prefs.getString("token", ""); }

    public void setState(String state, String lastError) {
        synchronized (LOCK) {
            prefs.edit().putString("state", state).putString("lastError", lastError == null ? "" : lastError).putLong("stateAt", System.currentTimeMillis()).apply();
        }
    }

    public String state() { return prefs.getString("state", "idle"); }

    /** Returns queued, already-queued, already-uploaded, or bad. */
    public String add(String photoId, String route, String jobId, String dateStamp, String uniqueId, String label, byte[] bytes) {
        String id = safeId(photoId);
        if (id.isEmpty() || route == null || !route.startsWith("/api/job-photos/") || bytes == null || bytes.length == 0) return "bad";
        synchronized (LOCK) {
            File result = new File(resultDir, id + ".json");
            if (result.exists()) {
                JSONObject done = readJson(result);
                if (done != null && done.optBoolean("ok")) return "already-uploaded";
                result.delete();
            }
            if (new File(queueDir, id + ".json").exists()) return "already-queued";
            if (pendingCountLocked() == 0) {
                prefs.edit().putInt("batchTotal", 0).putInt("batchSent", 0).putInt("batchFailed", 0).apply();
            }
            try {
                writeBytes(new File(queueDir, id + ".bin"), bytes);
                JSONObject meta = new JSONObject();
                meta.put("photoId", photoId);
                meta.put("id", id);
                meta.put("route", route);
                meta.put("jobId", jobId == null ? "" : jobId);
                meta.put("dateStamp", dateStamp == null ? "" : dateStamp);
                meta.put("uniqueId", uniqueId == null ? "" : uniqueId);
                meta.put("label", label == null ? "" : label);
                meta.put("createdAt", System.currentTimeMillis());
                writeBytes(new File(queueDir, id + ".json"), meta.toString().getBytes(StandardCharsets.UTF_8));
            } catch (IOException | JSONException err) {
                new File(queueDir, id + ".bin").delete();
                new File(queueDir, id + ".json").delete();
                return "bad";
            }
            prefs.edit().putInt("batchTotal", prefs.getInt("batchTotal", 0) + 1).apply();
            return "queued";
        }
    }

    public List<UploadEngine.Item> pending() {
        synchronized (LOCK) {
            List<JSONObject> metas = new ArrayList<>();
            File[] files = queueDir.listFiles();
            if (files != null) {
                for (File file : files) {
                    if (!file.getName().endsWith(".json")) continue;
                    JSONObject meta = readJson(file);
                    if (meta != null) metas.add(meta);
                }
            }
            metas.sort(Comparator.comparingLong(m -> m.optLong("createdAt")));
            List<UploadEngine.Item> items = new ArrayList<>();
            for (JSONObject meta : metas) items.add(new UploadEngine.Item(meta.optString("id"), meta.optString("route")));
            return items;
        }
    }

    public int pendingCount() { synchronized (LOCK) { return pendingCountLocked(); } }

    private int pendingCountLocked() {
        String[] names = queueDir.list();
        int count = 0;
        if (names != null) for (String name : names) if (name.endsWith(".json")) count++;
        return count;
    }

    public JSONObject meta(String id) { return readJson(new File(queueDir, safeId(id) + ".json")); }

    public byte[] bytes(String id) {
        File file = new File(queueDir, safeId(id) + ".bin");
        if (!file.exists()) return null;
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] out = new byte[(int) file.length()];
            int read = 0;
            while (read < out.length) {
                int n = in.read(out, read, out.length - read);
                if (n < 0) break;
                read += n;
            }
            return read == out.length ? out : null;
        } catch (IOException err) {
            return null;
        }
    }

    public void finish(String id, boolean ok, String remoteItemId, String uploadedAt, String error) {
        String clean = safeId(id);
        synchronized (LOCK) {
            JSONObject meta = readJson(new File(queueDir, clean + ".json"));
            try {
                JSONObject result = new JSONObject();
                result.put("photoId", meta != null ? meta.optString("photoId", clean) : clean);
                result.put("ok", ok);
                result.put("remoteItemId", remoteItemId == null ? "" : remoteItemId);
                result.put("uploadedAt", uploadedAt == null ? "" : uploadedAt);
                result.put("error", error == null ? "" : error);
                result.put("jobId", meta != null ? meta.optString("jobId") : "");
                result.put("at", System.currentTimeMillis());
                writeBytes(new File(resultDir, clean + ".json"), result.toString().getBytes(StandardCharsets.UTF_8));
            } catch (IOException | JSONException err) {
                if (ok) return; // keep it queued rather than lose track of an upload
            }
            new File(queueDir, clean + ".bin").delete();
            new File(queueDir, clean + ".json").delete();
            String key = ok ? "batchSent" : "batchFailed";
            prefs.edit().putInt(key, prefs.getInt(key, 0) + 1).apply();
        }
    }

    public int batchTotal() { return prefs.getInt("batchTotal", 0); }
    public int batchSent() { return prefs.getInt("batchSent", 0); }
    public int batchFailed() { return prefs.getInt("batchFailed", 0); }

    public JSONObject status() throws JSONException {
        synchronized (LOCK) {
            JSONObject out = new JSONObject();
            out.put("state", state());
            out.put("lastError", prefs.getString("lastError", ""));
            out.put("stateAt", prefs.getLong("stateAt", 0));
            out.put("queued", pendingCountLocked());
            out.put("batchTotal", batchTotal());
            out.put("batchSent", batchSent());
            out.put("batchFailed", batchFailed());
            out.put("hasToken", !token().isEmpty());
            JSONArray queuedIds = new JSONArray();
            for (UploadEngine.Item item : pending()) {
                JSONObject meta = meta(item.id);
                queuedIds.put(meta != null ? meta.optString("photoId", item.id) : item.id);
            }
            out.put("queuedIds", queuedIds);
            JSONArray results = new JSONArray();
            File[] files = resultDir.listFiles();
            if (files != null) {
                Arrays.sort(files);
                for (File file : files) {
                    JSONObject result = readJson(file);
                    if (result != null) results.put(result);
                }
            }
            out.put("results", results);
            return out;
        }
    }

    public void ack(List<String> photoIds) {
        synchronized (LOCK) {
            for (String photoId : photoIds) new File(resultDir, safeId(photoId) + ".json").delete();
        }
    }

    private static JSONObject readJson(File file) {
        if (!file.exists()) return null;
        try (FileInputStream in = new FileInputStream(file)) {
            byte[] data = new byte[(int) file.length()];
            int read = 0;
            while (read < data.length) {
                int n = in.read(data, read, data.length - read);
                if (n < 0) break;
                read += n;
            }
            return new JSONObject(new String(data, 0, read, StandardCharsets.UTF_8));
        } catch (IOException | JSONException err) {
            return null;
        }
    }

    private static void writeBytes(File file, byte[] data) throws IOException {
        File temp = new File(file.getParentFile(), file.getName() + ".tmp");
        try (FileOutputStream out = new FileOutputStream(temp)) {
            out.write(data);
            out.getFD().sync();
        }
        if (!temp.renameTo(file)) {
            temp.delete();
            throw new IOException("rename failed");
        }
    }
}
