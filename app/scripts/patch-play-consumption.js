const fs = require('fs');
const path = require('path');

function replaceRequired(source, original, replacement) {
    const found = typeof original === 'string' ? source.includes(original) : original.test(source);
    if (!found) {
        throw new Error('patch-play-consumption: unexpected PurchasePlugin.java source at ' + original);
    }
    return source.replace(original, replacement);
}

function patchPlayConsumption(source) {
    // Pinned for cordova-plugin-purchase 13.20.1.
    if (source.includes('// Consumption owns its callback')) return source;

    source = replaceRequired(source, 'import com.android.billingclient.api.ConsumeResponseListener;\n', '');
    source = replaceRequired(source, 'import java.util.Calendar;\n', 'import java.util.Calendar;\nimport java.util.Collections;\n');
    source = replaceRequired(source, '    ConsumeResponseListener,\n', '');
    source = replaceRequired(source, 'private Set<String> mTokensToBeConsumed = new HashSet<>();',
        'private final Set<String> mTokensToBeConsumed = Collections.synchronizedSet(new HashSet<>());');
    source = replaceRequired(source, '    this.mCallbackContext = callbackContext;\n', `
    // Consumption owns its callback so receipt queries and checkouts can overlap it.
    if ("consumePurchase".equals(action)) {
      try {
        consumePurchase(data.getString(0), callbackContext);
      } catch (JSONException e) {
        callError(callbackContext, Constants.ERR_UNKNOWN, e.getMessage());
      }
      return true;
    }
    if ("getPurchases".equals(action)) {
      queryPurchases(callbackContext);
      return true;
    }
    if ("getStorefront".equals(action)) {
      getStorefront(callbackContext);
      return true;
    }
    this.mCallbackContext = callbackContext;
`);
    source = replaceRequired(source, '      } else if ("getPurchases".equals(action)) {\n        getPurchases();\n', '');
    source = replaceRequired(source, '      } else if ("getStorefront".equals(action)) {\n        getStorefront(callbackContext);\n        return true;\n', '');
    source = replaceRequired(source, /    } else if \("consumePurchase"\.equals\(action\)\) \{\n[\s\S]*?consumePurchase\(purchaseToken\);\n/, '');
    source = replaceRequired(source, /  \/\/ Consume a purchase\n[\s\S]*?(?=  \/\/ Acknowledge a purchase)/, `  // Consume a purchase
  private void consumePurchase(final String purchaseToken, final CallbackContext callbackContext) {
    if (!mTokensToBeConsumed.add(purchaseToken)) {
      callError(callbackContext, Constants.ERR_FINISH, "Consumption in progress");
      return;
    }
    executeServiceRequest(() -> {
      final ConsumeParams params = ConsumeParams.newBuilder()
        .setPurchaseToken(purchaseToken)
        .build();
      mBillingClient.consumeAsync(params, (result, ignoredToken) -> {
        mTokensToBeConsumed.remove(purchaseToken);
        if (result.getResponseCode() != BillingResponseCode.OK) {
          callError(callbackContext, Constants.ERR_FINISH, result.getDebugMessage());
          return;
        }
        mPurchases.removeIf(purchase -> purchaseToken.equals(purchase.getPurchaseToken()));
        callbackContext.success();
      });
    }, () -> {
      mTokensToBeConsumed.remove(purchaseToken);
      callError(callbackContext, Constants.ERR_FINISH, format(getLastResult()));
    });
  }

`);
    source = replaceRequired(source, /  \/\/ Implements ConsumeResponseListener\n[\s\S]*?(?=  \/\/ We're being destroyed\.)/, '');
    // The pinned adapter interprets purchase-update payloads as complete snapshots.
    source = replaceRequired(source, /        for \(Purchase p : purchases\) \{\n          mPurchases.add\(0, p\);\n        \}\n        callSuccess\(\);\n        sendToListener\("purchasesUpdated", new JSONObject\(\)\n            .put\("purchases", toJSON\(purchases\)\)\);/, `        for (Purchase purchase : purchases) {
          mPurchases.removeIf(previous -> purchase.getPurchaseToken().equals(previous.getPurchaseToken()));
          mPurchases.add(purchase);
        }
        sendToListener("purchasesUpdated", new JSONObject()
            .put("purchases", toJSON(mPurchases)));
        callSuccess();`);
    source = replaceRequired(source, /  private void getPurchases\(\) \{\n[\s\S]*?(?=  \/\/ Convert list of purchases)/, `  private void onQueryPurchasesFinished(final CallbackContext callback,
      final BillingResult result, final List<Purchase> purchases) {
    if (result.getResponseCode() != BillingResponseCode.OK) {
      callError(callback, Constants.ERR_LOAD, format(result));
      return;
    }
    try {
      final JSONArray response = toJSON(purchases);
      mPurchases.clear();
      mPurchases.addAll(purchases);
      sendToListener("setPurchases", new JSONObject().put("purchases", response));
      callSuccess(callback, response);
    } catch (JSONException e) {
      callError(callback, Constants.ERR_LOAD, e.getMessage());
    }
  }

`);
    source = replaceRequired(source, /  BillingResult mInAppResult;\n[\s\S]*?(?=  \/\*\*\n   \* Checks if subscriptions are supported)/, `  private void queryPurchases(final CallbackContext callback) {
    executeServiceRequest(() -> mBillingClient.queryPurchasesAsync(
      QueryPurchasesParams.newBuilder().setProductType(ProductType.INAPP).build(),
      (inAppResult, inAppPurchases) -> {
        if (inAppResult.getResponseCode() != BillingResponseCode.OK || !areSubscriptionsSupported()) {
          onQueryPurchasesFinished(callback, inAppResult, inAppPurchases);
          return;
        }
        mBillingClient.queryPurchasesAsync(
          QueryPurchasesParams.newBuilder().setProductType(ProductType.SUBS).build(),
          (subsResult, subscriptions) -> {
            final List<Purchase> purchases = new ArrayList<>(inAppPurchases);
            if (subsResult.getResponseCode() == BillingResponseCode.OK) purchases.addAll(subscriptions);
            onQueryPurchasesFinished(callback, inAppResult, purchases);
          });
      }), () -> callError(callback, Constants.ERR_LOAD, format(getLastResult())));
  }

`);
    source = replaceRequired(source, '            queryPurchases();', '            queryPurchases(null);');
    source = replaceRequired(source, /^ +\/\/ Potentially callError[^\n]*/m, `          final int code = billingResult.getResponseCode() == BillingResponseCode.USER_CANCELED
              ? Constants.ERR_CANCELLED : isPlayStoreBlocked(billingResult)
                ? Constants.ERR_STORE_BLOCKED : Constants.ERR_PURCHASE;
            callError(code, format(billingResult));`);
    source = replaceRequired(source, /      \}\);\n    \}\);\n  \}\n\n(?=  \/\*\* Return point after the native purchase flow)/, `      });
    }, () -> callError(Constants.ERR_COMMUNICATION, format(getLastResult())));
  }

`);
    source = replaceRequired(source, '  private void executeServiceRequest(final Runnable runnable) {', `  private void executeServiceRequest(final Runnable runnable) {
    executeServiceRequest(runnable, () -> {});
  }

  private void executeServiceRequest(final Runnable runnable, final Runnable onFailure) {`);
    return replaceRequired(source, 'Log.d(mTag, "executeServiceRequest() -> Failed to reconnect to billing server...");',
        'Log.d(mTag, "executeServiceRequest() -> Failed to reconnect to billing server...");\n        onFailure.run();');
}

module.exports = function(context) {
    if (!context.opts.platforms.includes('android')) return;
    const root = context.opts.projectRoot;
    const paths = [
        'plugins/cordova-plugin-purchase/src/android/cc/fovea/PurchasePlugin.java',
        'platforms/android/app/src/main/java/cc/fovea/PurchasePlugin.java'
    ];
    const changes = paths.map(relative => {
        const target = path.join(root, relative);
        const source = fs.readFileSync(target, 'utf8');
        return { target, source, patched: patchPlayConsumption(source) };
    });
    for (const { target, source, patched } of changes) {
        if (source !== patched) fs.writeFileSync(target, patched);
    }
};

module.exports.patchPlayConsumption = patchPlayConsumption;
