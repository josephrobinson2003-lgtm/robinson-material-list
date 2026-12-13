package com.robinsonelectrical.crew.upload;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Callable;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/**
 * The photo upload rules with no Android code in it, so the box can test it.
 * Same rules as the app: the first photo alone (it creates the folders), then 3 at a time,
 * two quick retries for no-signal or busy-server answers, and stop after 3 failures in a row
 * so the phone backs off and tries again later. A token is only treated as refused when a tiny
 * check with the same token is refused too. Photos are already shrunk before they reach the queue.
 */
public final class UploadEngine {
    public static final int CONCURRENCY = 3;
    public static final int STOP_AFTER = 3;
    public static final long[] RETRY_DELAYS = {1500L, 4000L};
    private static final Pattern TRANSIENT = Pattern.compile(
        "could not reach|no answer|status 5\\d\\d|server-error|graph-(429|5\\d\\d)|timeout|timed out|rate|not-connected|non-json",
        Pattern.CASE_INSENSITIVE);

    public static final class Item {
        public final String id;
        public final String route;
        public Item(String id, String route) { this.id = id; this.route = route; }
    }

    public static final class Reply {
        public final boolean ioError;
        public final int httpStatus;
        public final boolean json;
        public final int bodyStatus;
        public final boolean acknowledged;
        public final String remoteItemId;
        public final String uploadedAt;
        public final String error;
        public final String detail;

        public Reply(boolean ioError, int httpStatus, boolean json, int bodyStatus, boolean acknowledged,
                     String remoteItemId, String uploadedAt, String error, String detail) {
            this.ioError = ioError;
            this.httpStatus = httpStatus;
            this.json = json;
            this.bodyStatus = bodyStatus;
            this.acknowledged = acknowledged;
            this.remoteItemId = remoteItemId;
            this.uploadedAt = uploadedAt;
            this.error = error;
            this.detail = detail;
        }

        public static Reply io(String why) {
            return new Reply(true, 0, false, 0, false, null, null, null, why);
        }

        public static Reply json(int bodyStatus, boolean acknowledged, String remoteItemId, String uploadedAt, String error, String detail) {
            return new Reply(false, 200, true, bodyStatus, acknowledged, remoteItemId, uploadedAt, error, detail);
        }

        private static boolean has(String value) { return value != null && !value.isEmpty() && !"null".equals(value); }

        public boolean ok() { return json && acknowledged && has(remoteItemId) && has(uploadedAt); }

        public boolean unauthenticated() { return json && "unauthenticated".equals(error); }

        public String reason() {
            if (ioError) return "could not reach the server (" + (has(detail) ? detail : "no connection") + ")";
            if (!json) return "non-json answer from the server (status " + httpStatus + ")";
            String e = has(error) ? error : "not-acknowledged";
            return has(detail) ? e + ": " + detail : e;
        }

        public boolean worthRetrying() {
            if (ioError || !json || httpStatus >= 500) return true;
            if (unauthenticated()) return true;
            return TRANSIENT.matcher(reason()).find();
        }
    }

    public interface Transport {
        Reply send(Item item) throws InterruptedException;
        Reply probe() throws InterruptedException;
    }

    public interface Sink {
        List<Item> pending();
        void succeeded(Item item, Reply reply);
        void failed(Item item, String reason);
        void progress();
        boolean stopRequested();
    }

    public interface Sleeper { void sleep(long ms) throws InterruptedException; }

    public enum Outcome { DONE, RETRY_LATER, SIGNED_OUT, STOPPED }

    public static final class Result {
        public final Outcome outcome;
        public final String lastError;
        public final int sent;
        public final int failed;
        Result(Outcome outcome, String lastError, int sent, int failed) {
            this.outcome = outcome;
            this.lastError = lastError;
            this.sent = sent;
            this.failed = failed;
        }
    }

    private final Transport transport;
    private final Sink sink;
    private final Sleeper sleeper;
    private final int concurrency;
    private final AtomicInteger streak = new AtomicInteger();
    private final AtomicInteger sent = new AtomicInteger();
    private final AtomicInteger failed = new AtomicInteger();
    private final Set<String> attempted = ConcurrentHashMap.newKeySet();
    private final Map<String, String> routeReason = new HashMap<>();
    private final Map<String, Integer> routeCount = new HashMap<>();
    private volatile Outcome halt = null;
    private volatile String lastError = "";

    public UploadEngine(Transport transport, Sink sink, Sleeper sleeper, int concurrency) {
        this.transport = transport;
        this.sink = sink;
        this.sleeper = sleeper;
        this.concurrency = Math.max(1, concurrency);
    }

    public Result run() throws InterruptedException {
        boolean first = true;
        while (halt == null) {
            if (sink.stopRequested()) { halt = Outcome.STOPPED; break; }
            List<Item> items = new ArrayList<>();
            for (Item item : sink.pending()) if (!attempted.contains(item.id)) items.add(item);
            if (items.isEmpty()) break;
            int start = 0;
            if (first) {
                process(items.get(0), true);
                start = 1;
                first = false;
            }
            if (halt != null) break;
            runParallel(new ArrayList<>(items.subList(start, items.size())));
        }
        if (halt == null) {
            for (Item item : sink.pending()) {
                if (attempted.contains(item.id)) { halt = Outcome.RETRY_LATER; break; }
            }
        }
        return new Result(halt == null ? Outcome.DONE : halt, lastError, sent.get(), failed.get());
    }

    private void runParallel(List<Item> items) throws InterruptedException {
        if (items.isEmpty()) return;
        final ConcurrentLinkedQueue<Item> queue = new ConcurrentLinkedQueue<>(items);
        ExecutorService pool = Executors.newFixedThreadPool(concurrency);
        List<Future<Void>> lanes = new ArrayList<>();
        for (int i = 0; i < concurrency; i++) {
            lanes.add(pool.submit(new Callable<Void>() {
                @Override public Void call() throws Exception {
                    Item item;
                    while (halt == null && !sink.stopRequested() && (item = queue.poll()) != null) process(item, false);
                    return null;
                }
            }));
        }
        pool.shutdown();
        try {
            for (Future<Void> lane : lanes) lane.get();
        } catch (ExecutionException err) {
            Throwable cause = err.getCause();
            if (cause instanceof InterruptedException) throw (InterruptedException) cause;
            lastError = "unexpected: " + cause;
            if (halt == null) halt = Outcome.RETRY_LATER;
        } finally {
            pool.shutdownNow();
        }
        if (halt == null && sink.stopRequested()) halt = Outcome.STOPPED;
    }

    private void process(Item item, boolean first) throws InterruptedException {
        attempted.add(item.id);
        String known = sameRouteFailure(item.route);
        if (known != null) {
            sink.failed(item, known);
            failed.incrementAndGet();
            sink.progress();
            return;
        }
        Reply reply;
        int attempt = 0;
        while (true) {
            reply = transport.send(item);
            if (reply.ok()) {
                sink.succeeded(item, reply);
                sent.incrementAndGet();
                streak.set(0);
                clearRoute(item.route);
                sink.progress();
                return;
            }
            if (reply.unauthenticated()) {
                Reply probe = transport.probe();
                if (probe.unauthenticated()) {
                    lastError = "signed-out";
                    halt = Outcome.SIGNED_OUT;
                    return;
                }
            }
            if (!reply.worthRetrying() || attempt >= RETRY_DELAYS.length || halt != null) break;
            sleeper.sleep(RETRY_DELAYS[attempt]);
            attempt++;
        }
        if (halt != null && reply.worthRetrying()) return;
        String reason = reply.reason();
        lastError = reason;
        if (reply.worthRetrying()) {
            int inARow = streak.incrementAndGet();
            if (first || inARow >= STOP_AFTER) { if (halt == null) halt = Outcome.RETRY_LATER; }
        } else {
            sink.failed(item, reason);
            failed.incrementAndGet();
            noteRoute(item.route, reason);
            sink.progress();
        }
    }

    private synchronized String sameRouteFailure(String route) {
        Integer count = routeCount.get(route);
        return count != null && count >= STOP_AFTER ? routeReason.get(route) : null;
    }

    private synchronized void noteRoute(String route, String reason) {
        if (reason.equals(routeReason.get(route))) routeCount.put(route, routeCount.get(route) + 1);
        else { routeReason.put(route, reason); routeCount.put(route, 1); }
    }

    private synchronized void clearRoute(String route) {
        routeReason.remove(route);
        routeCount.remove(route);
    }
}
