package de.appplant.cordova.plugin.background;

/** Main-thread controller for the enabled polling service's WebView. */
final class BackgroundWebViewController {
    interface Scheduler {
        void postDelayed(Runnable task, long delay);
        void remove(Runnable task);
    }
    interface Driver {
        void listenForScreenChanges(boolean listen);
        void keepRunning();
        void restoreVisibility();
    }
    private final Scheduler scheduler;
    private final Driver driver;
    private boolean enabled;
    private boolean background;
    private boolean destroyed;
    private boolean forced;
    private int generation;
    private Runnable pending;

    BackgroundWebViewController(Scheduler scheduler, Driver driver) {
        this.scheduler = scheduler;
        this.driver = driver;
    }
    void enable() {
        if (destroyed) return;
        if (!enabled) {
            driver.listenForScreenChanges(true);
            enabled = true;
        }
        schedule();
    }
    void backgrounded() {
        if (destroyed) return;
        background = true;
        schedule();
    }
    void foregrounded() {
        if (destroyed) return;
        background = false;
        cancel();
        restore();
    }
    void screenChanged() { if (!destroyed) schedule(); }
    void disable() {
        cancel();
        if (enabled) {
            enabled = false;
            driver.listenForScreenChanges(false);
        }
        restore();
    }
    void destroy() {
        disable();
        destroyed = true;
    }
    private void schedule() {
        cancel();
        if (!enabled || !background || destroyed) return;
        final int request = generation;
        pending = () -> {
            if (request != generation || !enabled || !background || destroyed) return;
            pending = null;
            driver.keepRunning();
            forced = true;
        };
        // Android can hide the window after Cordova's pause callback returns.
        scheduler.postDelayed(pending, 1000);
    }
    private void cancel() {
        generation++;
        if (pending != null) scheduler.remove(pending);
        pending = null;
    }
    private void restore() {
        if (forced) {
            forced = false;
            driver.restoreVisibility();
        }
    }
}
