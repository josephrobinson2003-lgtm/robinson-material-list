package com.robinsonelectrical.crew.upload;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Function;
import org.junit.Test;

public class UploadEngineTest {
    static UploadEngine.Reply ok() { return UploadEngine.Reply.json(202, true, "item-1", "2026-12-12T18:00:00Z", null, null); }
    static UploadEngine.Reply err(int status, String error, String detail) { return UploadEngine.Reply.json(status, false, null, null, error, detail); }

    static final class Fake implements UploadEngine.Transport, UploadEngine.Sink {
        final List<UploadEngine.Item> queue = Collections.synchronizedList(new ArrayList<UploadEngine.Item>());
        final List<String> order = Collections.synchronizedList(new ArrayList<String>());
        final Map<String, String> failed = new ConcurrentHashMap<>();
        final List<String> sent = Collections.synchronizedList(new ArrayList<String>());
        final AtomicInteger inFlight = new AtomicInteger();
        final AtomicInteger maxInFlight = new AtomicInteger();
        final AtomicInteger probes = new AtomicInteger();
        Function<UploadEngine.Item, UploadEngine.Reply> answer = item -> ok();
        UploadEngine.Reply probeAnswer = UploadEngine.Reply.json(200, false, null, null, null, null);
        Runnable afterFirst = null;

        Fake add(int n, String route) {
            for (int i = 0; i < n; i++) queue.add(new UploadEngine.Item(route + "#" + queue.size(), route));
            return this;
        }

        @Override public UploadEngine.Reply send(UploadEngine.Item item) throws InterruptedException {
            int now = inFlight.incrementAndGet();
            maxInFlight.accumulateAndGet(now, Math::max);
            order.add("start " + item.id);
            Thread.sleep(5);
            UploadEngine.Reply reply = answer.apply(item);
            order.add("end " + item.id);
            inFlight.decrementAndGet();
            if (afterFirst != null) { Runnable r = afterFirst; afterFirst = null; r.run(); }
            return reply;
        }
        @Override public UploadEngine.Reply probe() { probes.incrementAndGet(); return probeAnswer; }
        @Override public List<UploadEngine.Item> pending() { synchronized (queue) { return new ArrayList<>(queue); } }
        @Override public void succeeded(UploadEngine.Item item, UploadEngine.Reply reply) { sent.add(item.id); remove(item); }
        @Override public void failed(UploadEngine.Item item, String reason) { failed.put(item.id, reason); remove(item); }
        @Override public void progress() {}
        @Override public boolean stopRequested() { return false; }
        void remove(UploadEngine.Item item) { synchronized (queue) { queue.removeIf(q -> q.id.equals(item.id)); } }
        UploadEngine.Result run() throws InterruptedException { return new UploadEngine(this, this, ms -> {}, 3).run(); }
    }

    @Test public void firstPhotoGoesAloneThenThreeAtATime() throws Exception {
        Fake f = new Fake().add(10, "/api/job-photos/a");
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.DONE, r.outcome);
        assertEquals(10, f.sent.size());
        assertEquals("end /api/job-photos/a#0", f.order.get(1));
        assertTrue(f.maxInFlight.get() <= 3);
        assertTrue(f.maxInFlight.get() >= 2);
        assertEquals(0, f.queue.size());
    }

    @Test public void serverDownOnTheFirstPhotoBacksOffAndKeepsEverything() throws Exception {
        Fake f = new Fake().add(5, "/r");
        f.answer = item -> UploadEngine.Reply.io("no connection");
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.RETRY_LATER, r.outcome);
        assertEquals(3, f.order.size() / 2); // one photo, tried 3 times
        assertEquals(5, f.queue.size());
        assertTrue(f.failed.isEmpty());
        assertTrue(r.lastError.contains("could not reach the server"));
    }

    @Test public void threeFailuresInARowStopsTheBatch() throws Exception {
        Fake f = new Fake().add(20, "/r");
        f.answer = item -> item.id.endsWith("#0") ? ok() : err(502, "server-error", "boom");
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.RETRY_LATER, r.outcome);
        assertEquals(1, f.sent.size());
        assertTrue("most photos were not tried", f.queue.size() >= 15);
    }

    @Test public void refusedTokenConfirmedByTheCheckPauses() throws Exception {
        Fake f = new Fake().add(4, "/r");
        f.answer = item -> err(401, "unauthenticated", null);
        f.probeAnswer = err(401, "unauthenticated", null);
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.SIGNED_OUT, r.outcome);
        assertEquals(4, f.queue.size());
        assertEquals(1, f.probes.get());
    }

    @Test public void oneStrayUnauthenticatedIsRetriedNotASignOut() throws Exception {
        Fake f = new Fake().add(3, "/r");
        AtomicInteger calls = new AtomicInteger();
        f.answer = item -> calls.getAndIncrement() == 0 ? err(401, "unauthenticated", null) : ok();
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.DONE, r.outcome);
        assertEquals(3, f.sent.size());
    }

    @Test public void theSameRefusalThreeTimesFailsTheRestOfThatStageWithoutSending() throws Exception {
        Fake f = new Fake().add(1, "/ok").add(12, "/bad");
        f.answer = item -> item.route.equals("/bad") ? err(400, "unmatched-contractor", null) : ok();
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.DONE, r.outcome);
        assertEquals(12, f.failed.size());
        int badSends = 0;
        for (String line : f.order) if (line.startsWith("start /bad")) badSends++;
        assertTrue("stopped sending after the same answer came back", badSends <= 5);
        assertEquals("unmatched-contractor", f.failed.get("/bad#12"));
    }

    @Test public void photosAddedWhileSendingAreSentInTheSameRun() throws Exception {
        Fake f = new Fake().add(2, "/r");
        f.afterFirst = () -> f.add(3, "/r");
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.DONE, r.outcome);
        assertEquals(5, f.sent.size());
    }

    @Test public void oneBusyAnswerBetweenGoodOnesIsRetriedLaterNotLost() throws Exception {
        Fake f = new Fake().add(6, "/r");
        f.answer = item -> item.id.equals("/r#3") ? err(502, "upload-failed", "graph-503") : ok();
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.RETRY_LATER, r.outcome);
        assertEquals(5, f.sent.size());
        assertEquals(1, f.queue.size());
        assertTrue(f.failed.isEmpty());
    }

    @Test public void htmlErrorPageCountsAsBusyServer() {
        UploadEngine.Reply page = new UploadEngine.Reply(false, 500, false, 500, false, null, null, null, null);
        assertTrue(page.worthRetrying());
        assertTrue(page.reason().contains("non-json"));
    }

    @Test public void twoHundredPhotosAllSendWithAtMostThreeAtATime() throws Exception {
        Fake f = new Fake().add(200, "/r");
        UploadEngine.Result r = f.run();
        assertEquals(UploadEngine.Outcome.DONE, r.outcome);
        assertEquals(200, f.sent.size());
        assertEquals(0, f.queue.size());
        assertTrue(f.maxInFlight.get() <= 3);
        assertEquals("end /r#0", f.order.get(1));
    }
}
