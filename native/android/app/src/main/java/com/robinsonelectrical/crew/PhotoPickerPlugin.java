package com.robinsonelectrical.crew;

import android.app.Activity;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import android.os.StatFs;
import android.provider.OpenableColumns;
import android.database.Cursor;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;

/**
 * Chooses job photos with the phone's file picker (ACTION_OPEN_DOCUMENT, several at a time).
 * The web view's own photo picker stops at 100 pictures on Android; this one has no such cap.
 * Chosen photos are copied into the app cache one at a time, so 200 full-size photos never sit in memory,
 * and the page reads them back through the app's local file address.
 */
@CapacitorPlugin(name = "RobinsonPhotoPicker")
public class PhotoPickerPlugin extends Plugin {
    static final int MAX_PER_PICK = 200;
    private static final String DIR = "picked-photos";
    private static final long KEEP_MS = 2L * 60L * 60L * 1000L;

    @PluginMethod
    public void pick(PluginCall call) {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("image/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try {
            startActivityForResult(call, intent, "picked");
        } catch (Exception err) {
            call.reject("no-picker");
        }
    }

    @ActivityCallback
    private void picked(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject out = new JSObject();
        JSArray files = new JSArray();
        int skipped = 0;
        int failed = 0;
        Intent data = result.getData();
        if (result.getResultCode() != Activity.RESULT_OK || data == null) {
            out.put("files", files);
            out.put("cancelled", true);
            call.resolve(out);
            return;
        }
        Set<Uri> uris = new LinkedHashSet<>();
        ClipData clip = data.getClipData();
        if (clip != null) {
            for (int i = 0; i < clip.getItemCount(); i++) {
                Uri uri = clip.getItemAt(i).getUri();
                if (uri != null) uris.add(uri);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        File dir = new File(getContext().getCacheDir(), DIR);
        dir.mkdirs();
        sweep(dir);
        int index = 0;
        for (Uri uri : uris) {
            if (index >= MAX_PER_PICK) { skipped++; continue; }
            if (!enoughSpace()) { failed++; continue; }
            String name = displayName(uri, index);
            File target = new File(dir, System.currentTimeMillis() + "-" + index + "-" + safeName(name));
            if (copy(uri, target)) {
                JSObject file = new JSObject();
                file.put("name", name);
                file.put("path", target.getAbsolutePath());
                file.put("size", target.length());
                file.put("type", typeOf(uri));
                files.put(file);
                index++;
            } else {
                target.delete();
                failed++;
            }
        }
        out.put("files", files);
        out.put("skipped", skipped);
        out.put("failed", failed);
        out.put("chosen", uris.size());
        call.resolve(out);
    }

    @PluginMethod
    public void clear(PluginCall call) {
        File dir = new File(getContext().getCacheDir(), DIR);
        File[] files = dir.listFiles();
        if (files != null) for (File file : files) file.delete();
        call.resolve();
    }

    private boolean enoughSpace() {
        try {
            StatFs stat = new StatFs(getContext().getCacheDir().getAbsolutePath());
            return stat.getAvailableBytes() > 300L * 1024L * 1024L;
        } catch (Exception err) {
            return true;
        }
    }

    private boolean copy(Uri uri, File target) {
        try (InputStream in = getContext().getContentResolver().openInputStream(uri);
             OutputStream out = new FileOutputStream(target)) {
            if (in == null) return false;
            byte[] buffer = new byte[64 * 1024];
            int n;
            long total = 0;
            while ((n = in.read(buffer)) != -1) {
                out.write(buffer, 0, n);
                total += n;
            }
            return total > 0;
        } catch (Exception err) {
            return false;
        }
    }

    private String displayName(Uri uri, int index) {
        try (Cursor cursor = getContext().getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                String name = cursor.getString(0);
                if (name != null && !name.isEmpty()) return name;
            }
        } catch (Exception err) {
            // fall through to a made-up name
        }
        return "photo-" + (index + 1) + ".jpg";
    }

    private String typeOf(Uri uri) {
        try {
            String type = getContext().getContentResolver().getType(uri);
            return type == null ? "image/jpeg" : type;
        } catch (Exception err) {
            return "image/jpeg";
        }
    }

    static String safeName(String name) {
        String clean = name == null ? "photo" : name.replaceAll("[^A-Za-z0-9._-]", "_");
        return clean.length() > 60 ? clean.substring(clean.length() - 60) : clean;
    }

    private void sweep(File dir) {
        File[] files = dir.listFiles();
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        if (files != null) for (File file : files) if (file.lastModified() < cutoff) file.delete();
    }
}
