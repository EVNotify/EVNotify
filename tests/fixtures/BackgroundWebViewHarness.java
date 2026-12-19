package de.appplant.cordova.plugin.background;

import java.util.*;

public class BackgroundWebViewHarness {
    static void check(boolean value, String message) { if (!value) throw new AssertionError(message); }
    static class Scheduler implements BackgroundWebViewController.Scheduler {
        final Map<Runnable, Long> tasks = new LinkedHashMap<>();
        public void postDelayed(Runnable task, long delay) { check(delay == 1000, "Must run after visibility transition"); tasks.put(task, delay); }
        public void remove(Runnable task) { tasks.remove(task); }
        Runnable pending() { check(tasks.size() == 1, "Expected one pending keepalive"); return tasks.keySet().iterator().next(); }
        void run() { List<Runnable> ready = new ArrayList<>(tasks.keySet()); tasks.clear(); ready.forEach(Runnable::run); }
    }
    static class View implements BackgroundWebViewController.Driver {
        boolean actualVisible = true;
        boolean visible = true;
        boolean enginePaused;
        boolean listening;
        int registrations, unregistrations, keeps, restores;
        public void listenForScreenChanges(boolean listen) {
            check(listen != listening, "Duplicate receiver registration/removal");
            listening = listen;
            if (listen) registrations++; else unregistrations++;
        }
        public void keepRunning() { visible = true; enginePaused = false; keeps++; }
        public void restoreVisibility() { visible = actualVisible; restores++; }
        void hidden() { actualVisible = visible = false; enginePaused = true; }
    }
    public static void main(String[] args) {
        Scheduler queue = new Scheduler(); View view = new View();
        BackgroundWebViewController controller = new BackgroundWebViewController(queue, view);
        String scenario = args[0];
        if (scenario.equals("off")) {
            controller.backgrounded(); controller.screenChanged(); queue.run();
            check(view.keeps == 0 && !view.listening, "Disabled/download-only monitoring forced the WebView");
        } else if (scenario.equals("lateBinding")) {
            controller.backgrounded(); view.hidden();
            check(queue.tasks.isEmpty(), "Kept running before service activation");
            controller.enable(); queue.run();
            check(view.visible && !view.enginePaused, "Late service binding did not resume background polling");
        } else {
            controller.enable();
            check(queue.tasks.isEmpty() && view.keeps == 0, "Activation while visible must not be the only workaround");
            controller.backgrounded();
            if (scenario.equals("latePause")) {
                controller.backgrounded(); // onStop after onPause
                view.hidden(); // OS hides the window after both plugin callbacks
                queue.run();
                check(view.visible && !view.enginePaused && view.keeps == 1, "Pause ordering left WebView suspended");
            } else if (scenario.equals("screenOff")) {
                queue.run(); view.hidden(); controller.screenChanged(); queue.run();
                check(view.visible && !view.enginePaused && view.keeps == 2, "Screen-off while already backgrounded was missed");
            } else if (scenario.equals("resume")) {
                Runnable stale = queue.pending(); controller.foregrounded(); stale.run();
                check(view.keeps == 0 && queue.tasks.isEmpty(), "Resume failed to invalidate deferred work");
                controller.backgrounded(); view.hidden(); queue.run();
                view.actualVisible = true; controller.foregrounded();
                check(view.visible && view.restores == 1, "Resume failed to restore real visibility");
            } else if (scenario.equals("disable")) {
                view.hidden(); queue.run(); controller.screenChanged();
                Runnable stale = queue.pending(); controller.disable(); stale.run();
                check(!view.visible && !view.listening && view.restores == 1 && view.keeps == 1, "Disable left keepalive active");
                controller.enable(); Runnable current = queue.pending(); stale.run();
                check(queue.pending() == current, "Old generation replaced the current task");
                queue.run(); check(view.keeps == 2, "Re-enable did not work");
                controller.disable();
                check(view.registrations == 2 && view.unregistrations == 2, "Receiver lifetime leaked");
            } else if (scenario.equals("destroy")) {
                Runnable stale = queue.pending(); controller.destroy(); stale.run();
                controller.enable(); controller.backgrounded(); controller.screenChanged(); queue.run();
                check(view.keeps == 0 && !view.listening && queue.tasks.isEmpty(), "Destroyed activity received keepalive work");
            } else if (scenario.equals("coalesce")) {
                for (int i = 0; i < 100; i++) { controller.backgrounded(); controller.screenChanged(); }
                check(queue.tasks.size() == 1 && view.registrations == 1, "Repeated transitions accumulated tasks/receivers");
                queue.run(); check(view.keeps == 1, "Repeated transitions ran duplicate keepalives");
            } else if (scenario.equals("cycles")) {
                for (int i = 0; i < 10; i++) {
                    controller.backgrounded(); view.hidden(); queue.run();
                    view.actualVisible = true; controller.foregrounded();
                }
                controller.disable();
                check(view.registrations == 1 && view.unregistrations == 1 && view.keeps == 10 && view.restores == 10, "Resume duplicated lifecycle resources");
            } else throw new AssertionError("Unknown scenario");
        }
        System.out.println("PASS " + scenario);
    }
}
