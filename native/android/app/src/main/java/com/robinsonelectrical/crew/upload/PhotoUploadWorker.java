package com.robinsonelectrical.crew.upload;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.util.Log;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.ExistingWorkPolicy;
import androidx.work.ForegroundInfo;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.OutOfQuotaPolicy;
import androidx.work.WorkInfo;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.util.List;
import java.util.concurrent.TimeUnit;

/**
 * Sends the photo queue with WorkManager, so it keeps going after the app is closed and after a restart.
 * It needs a network connection, runs as a dataSync foreground job with an "Uploading 12 of 97 photos"
 * notification when Android allows it, and backs off (30 s, doubling) after repeated failures.
 */
public class PhotoUploadWorker extends Worker {
    public static final String UNIQUE = "robinson-photo-upload";
    private static final String TAG = "RobinsonUpload";
    private static final String CHANNEL = "photo_uploads";
    private static final int NOTE_PROGRESS = 4107;
    private static final int NOTE_DONE = 4108;

    public PhotoUploadWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    /** Start the queue now. If it is already sending, the running job picks up new photos itself. */
    public static void schedule(Context context, boolean expedited) {
        WorkManager manager = WorkManager.getInstance(context);
        ExistingWorkPolicy policy = ExistingWorkPolicy.REPLACE;
        try {
            List<WorkInfo> infos = manager.getWorkInfosForUniqueWork(UNIQUE).get(5, TimeUnit.SECONDS);
            for (WorkInfo info : infos) if (info.getState() == WorkInfo.State.RUNNING) policy = ExistingWorkPolicy.KEEP;
        } catch (Exception err) {
            policy = ExistingWorkPolicy.KEEP;
        }
        Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
        OneTimeWorkRequest.Builder builder = new OneTimeWorkRequest.Builder(PhotoUploadWorker.class)
            .setConstraints(constraints)
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .addTag(UNIQUE);
        if (expedited) builder.setExpedited(OutOfQuotaPolicy.RUN_AS_NON_EXPEDITED_WORK_REQUEST);
        manager.enqueueUniqueWork(UNIQUE, policy, builder.build());
    }

    public static String workState(Context context) {
        try {
            List<WorkInfo> infos = WorkManager.getInstance(context).getWorkInfosForUniqueWork(UNIQUE).get(3, TimeUnit.SECONDS);
            for (WorkInfo info : infos) {
                if (!info.getState().isFinished()) return info.getState().name().toLowerCase();
            }
            return infos.isEmpty() ? "none" : "finished";
        } catch (Exception err) {
            return "unknown";
        }
    }

    @NonNull
    @Override
    public Result doWork() {
        final UploadStore store = new UploadStore(getApplicationContext());
        if (store.pendingCount() == 0) {
            store.setState("idle", "");
            return Result.success();
        }
        String url = store.url();
        String token = store.token();
        if (url.isEmpty() || token.isEmpty()) {
            store.setState("signed-out", "this phone has no saved token");
            notifyDone("Photo upload paused", "Open the app and sign in again (Timecards, Server). The photos are safe on this phone.");
            return Result.success();
        }
        try {
            setForegroundAsync(foregroundInfo(store)).get(10, TimeUnit.SECONDS);
        } catch (Exception err) {
            // Android may refuse a foreground job right now (for example right after a restart). The work still runs.
            Log.w(TAG, "foreground not allowed: " + err);
        }
        store.setState("running", "");
        UploadEngine engine = new UploadEngine(new HttpTransport(url, token, store), new UploadEngine.Sink() {
            @Override public List<UploadEngine.Item> pending() { return store.pending(); }
            @Override public void succeeded(UploadEngine.Item item, UploadEngine.Reply reply) { store.finish(item.id, true, reply.remoteItemId, reply.uploadedAt, ""); }
            @Override public void failed(UploadEngine.Item item, String reason) { store.finish(item.id, false, null, null, reason); }
            @Override public void progress() { updateProgress(store); }
            @Override public boolean stopRequested() { return isStopped(); }
        }, Thread::sleep, UploadEngine.CONCURRENCY);
        UploadEngine.Result result;
        try {
            result = engine.run();
        } catch (InterruptedException err) {
            Thread.currentThread().interrupt();
            store.setState("waiting", "stopped by Android");
            return Result.retry();
        }
        switch (result.outcome) {
            case DONE:
                store.setState("idle", "");
                if (store.batchSent() > 0 || store.batchFailed() > 0) {
                    String text = store.batchSent() + " of " + store.batchTotal() + " photos uploaded" + (store.batchFailed() > 0 ? ", " + store.batchFailed() + " not sent (open the app to see why)" : "") + ".";
                    notifyDone("Job photos uploaded", text);
                }
                return Result.success();
            case SIGNED_OUT:
                store.setState("signed-out", "the server no longer accepts this phone's token");
                notifyDone("Photo upload paused", "The server no longer accepts this phone's token. Open the app, Timecards, Server, and paste a new token.");
                return Result.success();
            case STOPPED:
                store.setState("waiting", "stopped by Android");
                return Result.retry();
            default:
                store.setState("backoff", result.lastError);
                return Result.retry();
        }
    }

    @NonNull
    @Override
    public ForegroundInfo getForegroundInfo() {
        return foregroundInfo(new UploadStore(getApplicationContext()));
    }

    private ForegroundInfo foregroundInfo(UploadStore store) {
        Notification note = progressNote(store);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            return new ForegroundInfo(NOTE_PROGRESS, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        }
        return new ForegroundInfo(NOTE_PROGRESS, note);
    }

    private void updateProgress(UploadStore store) {
        if (!canNotify()) return;
        try {
            NotificationManager manager = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.notify(NOTE_PROGRESS, progressNote(store));
        } catch (RuntimeException err) {
            Log.w(TAG, "progress note: " + err);
        }
    }

    private Notification progressNote(UploadStore store) {
        ensureChannel();
        int total = Math.max(store.batchTotal(), 1);
        int done = Math.min(store.batchSent() + store.batchFailed(), total);
        int showing = Math.min(done + 1, total);
        return new NotificationCompat.Builder(getApplicationContext(), CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload)
            .setContentTitle("Uploading job photos")
            .setContentText("Uploading " + showing + " of " + total + " photos")
            .setProgress(total, done, false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setSilent(true)
            .setContentIntent(openApp())
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build();
    }

    private void notifyDone(String title, String text) {
        if (!canNotify()) return;
        try {
            ensureChannel();
            Notification note = new NotificationCompat.Builder(getApplicationContext(), CHANNEL)
                .setSmallIcon(android.R.drawable.stat_sys_upload_done)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(openApp())
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .build();
            NotificationManager manager = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (manager != null) manager.notify(NOTE_DONE, note);
        } catch (RuntimeException err) {
            Log.w(TAG, "done note: " + err);
        }
    }

    private PendingIntent openApp() {
        Context context = getApplicationContext();
        Intent intent = context.getPackageManager().getLaunchIntentForPackage(context.getPackageName());
        if (intent == null) intent = new Intent();
        intent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private boolean canNotify() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ContextCompat.checkSelfPermission(getApplicationContext(), Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    private void ensureChannel() {
        NotificationManager manager = (NotificationManager) getApplicationContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Job photo uploads", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("Shows progress while job photos upload in the background.");
        manager.createNotificationChannel(channel);
    }
}
