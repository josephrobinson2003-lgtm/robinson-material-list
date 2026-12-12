package com.robinsonelectrical.crew;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.util.Base64;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;

/**
 * Saves a proposal or T&M file the server sent into the app's cache and hands it to the phone's own viewer.
 * The file never leaves the app's private cache except through a FileProvider grant for that one file.
 * No OneDrive or Microsoft sign-in is involved.
 */
@CapacitorPlugin(name = "RobinsonFileOpener")
public class FileOpenerPlugin extends Plugin {
    private static final String DIR = "job-files";
    private static final long KEEP_MS = 24L * 60L * 60L * 1000L;
    private static final int MAX_BYTES = 12 * 1024 * 1024;

    @PluginMethod
    public void openFile(PluginCall call) {
        String name = call.getString("name", "");
        String mimeType = call.getString("mimeType", "");
        String base64 = call.getString("contentBase64", "");
        String extension = extensionFor(mimeType);
        if (extension == null || base64 == null || base64.isEmpty()) {
            call.reject("bad-file", "bad-file");
            return;
        }
        byte[] bytes;
        try {
            bytes = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException err) {
            call.reject("bad-file", "bad-file");
            return;
        }
        if (bytes.length == 0 || bytes.length > MAX_BYTES) {
            call.reject("bad-file", "bad-file");
            return;
        }
        File dir = new File(getContext().getCacheDir(), DIR);
        if (!dir.exists() && !dir.mkdirs()) {
            call.reject("cannot-save", "cannot-save");
            return;
        }
        sweep(dir);
        File file = new File(dir, safeName(name, extension));
        try (FileOutputStream out = new FileOutputStream(file)) {
            out.write(bytes);
        } catch (IOException err) {
            call.reject("cannot-save", "cannot-save");
            return;
        }
        Uri uri;
        try {
            uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
        } catch (IllegalArgumentException err) {
            call.reject("cannot-save", "cannot-save");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(uri, mimeType);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            getContext().startActivity(intent);
        } catch (ActivityNotFoundException err) {
            call.reject("no-viewer", "no-viewer");
            return;
        }
        JSObject result = new JSObject();
        result.put("opened", true);
        call.resolve(result);
    }

    private static String extensionFor(String mimeType) {
        if ("application/pdf".equals(mimeType)) return "pdf";
        if ("text/plain".equals(mimeType)) return "txt";
        if ("application/msword".equals(mimeType)) return "doc";
        if ("application/vnd.openxmlformats-officedocument.wordprocessingml.document".equals(mimeType)) return "docx";
        return null;
    }

    /** Letters, digits, dot, dash, underscore, and space only, ending in the right extension. */
    static String safeName(String name, String extension) {
        String base = name == null ? "" : name.replaceAll("[^A-Za-z0-9._ -]", "_").trim();
        String suffix = "." + extension;
        if (base.toLowerCase().endsWith(suffix)) base = base.substring(0, base.length() - suffix.length());
        base = base.replaceAll("^[. ]+", "");
        if (base.length() > 80) base = base.substring(0, 80);
        if (base.isEmpty()) base = "job-file";
        return base + suffix;
    }

    /** Remove files older than a day so proposals do not pile up in the cache. */
    private static void sweep(File dir) {
        File[] old = dir.listFiles();
        if (old == null) return;
        long cutoff = System.currentTimeMillis() - KEEP_MS;
        for (File item : old) {
            if (item.isFile() && item.lastModified() < cutoff) item.delete();
        }
    }
}
