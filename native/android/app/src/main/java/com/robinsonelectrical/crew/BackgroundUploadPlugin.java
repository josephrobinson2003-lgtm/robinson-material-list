package com.robinsonelectrical.crew;

import android.Manifest;
import android.os.Build;
import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import com.robinsonelectrical.crew.upload.PhotoUploadWorker;
import com.robinsonelectrical.crew.upload.UploadStore;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;

/**
 * The app hands each saved job photo to this queue once. Android then uploads it in the background (WorkManager),
 * even after the app is swiped closed. The app reads the results back when it opens to mark photos uploaded.
 */
@CapacitorPlugin(
    name = "RobinsonUploader",
    permissions = { @Permission(strings = { Manifest.permission.POST_NOTIFICATIONS }, alias = "notifications") }
)
public class BackgroundUploadPlugin extends Plugin {
    private UploadStore store() { return new UploadStore(getContext()); }

    @PluginMethod
    public void configure(PluginCall call) {
        UploadStore store = store();
        String token = call.getString("token", "");
        store.setAuth(call.getString("url", ""), token);
        if (token != null && !token.isEmpty() && "signed-out".equals(store.state())) {
            store.setState("idle", "");
            if (store.pendingCount() > 0) PhotoUploadWorker.schedule(getContext(), true);
        }
        call.resolve();
    }

    @PluginMethod
    public void enqueue(PluginCall call) {
        String base64 = call.getString("contentBase64", "");
        byte[] bytes;
        try {
            bytes = Base64.decode(base64 == null ? "" : base64, Base64.DEFAULT);
        } catch (IllegalArgumentException err) {
            bytes = null;
        }
        String result = store().add(
            call.getString("photoId", ""),
            call.getString("route", ""),
            call.getString("jobId", ""),
            call.getString("dateStamp", ""),
            call.getString("uniqueId", ""),
            call.getString("label", ""),
            bytes);
        JSObject out = new JSObject();
        out.put("result", result);
        call.resolve(out);
    }

    @PluginMethod
    public void start(PluginCall call) {
        PhotoUploadWorker.schedule(getContext(), true);
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        try {
            JSObject out = JSObject.fromJSONObject(store().status());
            out.put("work", PhotoUploadWorker.workState(getContext()));
            call.resolve(out);
        } catch (JSONException err) {
            call.reject("status-failed");
        }
    }

    @PluginMethod
    public void ackResults(PluginCall call) {
        JSArray ids = call.getArray("photoIds", new JSArray());
        List<String> list = new ArrayList<>();
        for (int i = 0; i < ids.length(); i++) {
            String id = ids.optString(i, "");
            if (!id.isEmpty()) list.add(id);
        }
        store().ack(list);
        call.resolve();
    }

    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (Build.VERSION.SDK_INT < 33 || getPermissionState("notifications") == PermissionState.GRANTED) {
            JSObject out = new JSObject();
            out.put("state", "granted");
            call.resolve(out);
            return;
        }
        requestPermissionForAlias("notifications", call, "notificationsAnswered");
    }

    @PermissionCallback
    private void notificationsAnswered(PluginCall call) {
        JSObject out = new JSObject();
        out.put("state", getPermissionState("notifications") == PermissionState.GRANTED ? "granted" : "denied");
        call.resolve(out);
    }
}
