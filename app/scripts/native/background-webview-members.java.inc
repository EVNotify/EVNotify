    private final android.os.Handler pollingHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private BackgroundWebViewController pollingWebView;
    private android.content.Context screenEventContext;
    private boolean screenEventsRegistered;
    private volatile boolean pollingDestroyed;

    private final android.content.BroadcastReceiver pollingScreenReceiver = new android.content.BroadcastReceiver() {
        @Override public void onReceive(android.content.Context context, Intent intent) {
            onPollingThread(() -> pollingController().screenChanged());
        }
    };

    private void onPollingThread(Runnable task) {
        Runnable guarded = () -> {
            try { task.run(); }
            catch (RuntimeException error) {
                android.util.Log.e("EVNotifyBackground", "WebView keepalive failed", error);
                fireEvent(Event.FAILURE, JSONObject.quote(error.toString()));
            }
        };
        if (android.os.Looper.myLooper() == android.os.Looper.getMainLooper()) guarded.run();
        else pollingHandler.post(guarded);
    }

    private BackgroundWebViewController pollingController() {
        if (pollingWebView == null) {
            pollingWebView = new BackgroundWebViewController(new BackgroundWebViewController.Scheduler() {
                @Override public void postDelayed(Runnable task, long delay) { pollingHandler.postDelayed(task, delay); }
                @Override public void remove(Runnable task) { pollingHandler.removeCallbacks(task); }
            }, new BackgroundWebViewController.Driver() {
                @Override public void listenForScreenChanges(boolean listen) { listenForPollingScreenChanges(listen); }
                @Override public void keepRunning() {
                    // A disable/resume can arrive from the bridge before its UI task runs.
                    if (isDisabled || !isBind || !inBackground || pollingDestroyed) return;
                    try {
                        webView.getEngine().setPaused(false);
                        webView.getEngine().getView().dispatchWindowVisibilityChanged(android.view.View.VISIBLE);
                    } catch (RuntimeException error) {
                        android.util.Log.e("EVNotifyBackground", "Could not resume polling WebView", error);
                        fireEvent(Event.FAILURE, JSONObject.quote(error.toString()));
                    }
                }
                @Override public void restoreVisibility() {
                    android.view.View view = webView.getEngine().getView();
                    view.dispatchWindowVisibilityChanged(view.getWindowVisibility());
                }
            });
        }
        return pollingWebView;
    }

    private void enablePollingWebView() {
        onPollingThread(() -> {
            if (!isDisabled && isBind && !pollingDestroyed) pollingController().enable();
        });
    }

    private void disablePollingWebView(boolean destroy) {
        onPollingThread(() -> {
            if (pollingWebView != null) {
                if (destroy) pollingWebView.destroy();
                else pollingWebView.disable();
            }
        });
    }

    private void listenForPollingScreenChanges(boolean listen) {
        if (listen && !screenEventsRegistered && !isDisabled && isBind && !pollingDestroyed) {
            screenEventContext = cordova.getActivity().getApplicationContext();
            android.content.IntentFilter filter = new android.content.IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            filter.addAction(Intent.ACTION_USER_PRESENT);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                screenEventContext.registerReceiver(pollingScreenReceiver, filter, android.content.Context.RECEIVER_NOT_EXPORTED);
            } else {
                screenEventContext.registerReceiver(pollingScreenReceiver, filter);
            }
            screenEventsRegistered = true;
        } else if (!listen && screenEventsRegistered) {
            screenEventContext.unregisterReceiver(pollingScreenReceiver);
            screenEventsRegistered = false;
            screenEventContext = null;
        }
    }
