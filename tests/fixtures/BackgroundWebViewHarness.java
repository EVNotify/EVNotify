package de.appplant.cordova.plugin.background;

import java.util.*;

public class BackgroundWebViewHarness {
    static void check(boolean value, String message) {
        if (!value) throw new AssertionError(message);
    }

    static class Scheduler implements BackgroundWebViewController.Scheduler {
        final Map<Runnable, Long> tasks = new LinkedHashMap<>();

        public void postDelayed(Runnable task, long delay) {
            check(delay == 1000, "Must run after visibility transition");
            tasks.put(task, delay);
        }

        public void remove(Runnable task) {
            tasks.remove(task);
        }

        Runnable pending() {
            check(tasks.size() == 1, "Expected one pending keepalive");
            return tasks.keySet().iterator().next();
        }

        void run() {
            List<Runnable> ready = new ArrayList<>(tasks.keySet());
            tasks.clear();
            ready.forEach(Runnable::run);
        }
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
            if (listen) registrations++;
            else unregistrations++;
        }

        public void keepRunning() {
            visible = true;
            enginePaused = false;
            keeps++;
        }

        public void restoreVisibility() {
            visible = actualVisible;
            restores++;
        }

        void hidden() {
            actualVisible = visible = false;
            enginePaused = true;
        }
    }

    private final Scheduler queue = new Scheduler();
    private final View view = new View();
    private final BackgroundWebViewController controller =
            new BackgroundWebViewController(queue, view);

    public static void main(String[] args) {
        String scenario = args[0];
        BackgroundWebViewHarness harness = new BackgroundWebViewHarness();
        if (scenario.equals("off")) {
            harness.off();
        } else if (scenario.equals("lateBinding")) {
            harness.lateBinding();
        } else {
            harness.runEnabled(scenario);
        }
        System.out.println("PASS " + scenario);
    }

    private void runEnabled(String scenario) {
        controller.enable();
        check(
                queue.tasks.isEmpty() && view.keeps == 0,
                "Activation while visible must not be the only workaround");
        controller.backgrounded();
        switch (scenario) {
            case "latePause":
                latePause();
                break;
            case "screenOff":
                screenOff();
                break;
            case "resume":
                resume();
                break;
            case "disable":
                disable();
                break;
            case "destroy":
                destroy();
                break;
            case "coalesce":
                coalesce();
                break;
            case "cycles":
                cycles();
                break;
            default:
                throw new AssertionError("Unknown scenario");
        }
    }

    private void off() {
        controller.backgrounded();
        controller.screenChanged();
        queue.run();
        check(
                view.keeps == 0 && !view.listening,
                "Disabled/download-only monitoring forced the WebView");
    }

    private void lateBinding() {
        controller.backgrounded();
        view.hidden();
        check(queue.tasks.isEmpty(), "Kept running before service activation");
        controller.enable();
        queue.run();
        check(
                view.visible && !view.enginePaused,
                "Late service binding did not resume background polling");
    }

    private void latePause() {
        controller.backgrounded(); // onStop after onPause
        view.hidden(); // OS hides the window after both plugin callbacks
        queue.run();
        check(
                view.visible && !view.enginePaused && view.keeps == 1,
                "Pause ordering left WebView suspended");
    }

    private void screenOff() {
        queue.run();
        view.hidden();
        controller.screenChanged();
        queue.run();
        check(
                view.visible && !view.enginePaused && view.keeps == 2,
                "Screen-off while already backgrounded was missed");
    }

    private void resume() {
        Runnable stale = queue.pending();
        controller.foregrounded();
        stale.run();
        check(
                view.keeps == 0 && queue.tasks.isEmpty(),
                "Resume failed to invalidate deferred work");
        controller.backgrounded();
        view.hidden();
        queue.run();
        view.actualVisible = true;
        controller.foregrounded();
        check(view.visible && view.restores == 1, "Resume failed to restore real visibility");
    }

    private void disable() {
        view.hidden();
        queue.run();
        controller.screenChanged();
        Runnable stale = queue.pending();
        controller.disable();
        stale.run();
        check(
                !view.visible && !view.listening && view.restores == 1 && view.keeps == 1,
                "Disable left keepalive active");
        controller.enable();
        Runnable current = queue.pending();
        stale.run();
        check(queue.pending() == current, "Old generation replaced the current task");
        queue.run();
        check(view.keeps == 2, "Re-enable did not work");
        controller.disable();
        check(view.registrations == 2 && view.unregistrations == 2, "Receiver lifetime leaked");
    }

    private void destroy() {
        Runnable stale = queue.pending();
        controller.destroy();
        stale.run();
        controller.enable();
        controller.backgrounded();
        controller.screenChanged();
        queue.run();
        check(
                view.keeps == 0 && !view.listening && queue.tasks.isEmpty(),
                "Destroyed activity received keepalive work");
    }

    private void coalesce() {
        for (int i = 0; i < 100; i++) {
            controller.backgrounded();
            controller.screenChanged();
        }
        check(
                queue.tasks.size() == 1 && view.registrations == 1,
                "Repeated transitions accumulated tasks/receivers");
        queue.run();
        check(view.keeps == 1, "Repeated transitions ran duplicate keepalives");
    }

    private void cycles() {
        for (int i = 0; i < 10; i++) {
            controller.backgrounded();
            view.hidden();
            queue.run();
            view.actualVisible = true;
            controller.foregrounded();
        }
        controller.disable();
        check(
                view.registrations == 1
                        && view.unregistrations == 1
                        && view.keeps == 10
                        && view.restores == 10,
                "Resume duplicated lifecycle resources");
    }
}
