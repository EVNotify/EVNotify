const tiers = [
    { id: 'evnotify_support_02', description: 'SUPPORT_TIER_02' },
    { id: 'evnotify_support_05', description: 'SUPPORT_TIER_05' },
    { id: 'evnotify_support_10', description: 'SUPPORT_TIER_10' },
    { id: 'evnotify_support_20', description: 'SUPPORT_TIER_20' },
    { id: 'evnotify_support_50', description: 'SUPPORT_TIER_50' }
];

export default function createSupportBilling() {
    const state = {
        supported: false,
        loading: false,
        checkingOut: false,
        refreshing: false,
        notice: '',
        tiers: []
    };
    const productIds = new Set(tiers.map(tier => tier.id));
    const finishing = new Set();
    let purchase;
    let store;
    let platform;
    let ready = false;
    let catalogTimeout;

    function getOffer(id) {
        const product = store.get(id, platform);
        return product && product.getOffer();
    }

    function getTransactions() {
        return store.localTransactions.filter(transaction => transaction.platform === platform);
    }

    function updateCatalog() {
        const transactions = getTransactions();
        state.tiers = tiers.map(tier => {
            const offer = getOffer(tier.id);
            const phase = offer && offer.pricingPhases[0];
            const outstanding = transactions.find(transaction =>
                ((transaction.isPending && transaction.state === purchase.TransactionState.INITIATED) ||
                    transaction.state === purchase.TransactionState.APPROVED) &&
                transaction.products.some(product => product.id === tier.id)
            );
            let status = '';
            if (outstanding) {
                status = outstanding.isPending ? 'SUPPORT_PAYMENT_PENDING' : 'SUPPORT_PAYMENT_PROCESSING';
            }
            return {
                id: tier.id,
                description: tier.description,
                price: phase ? phase.price : '',
                available: Boolean(ready && phase && phase.price && offer.canPurchase && !outstanding),
                status
            };
        });
    }

    async function consume(transaction) {
        const token = transaction.purchaseId || transaction.transactionId;
        if (transaction.platform !== platform || transaction.isPending ||
            transaction.state !== purchase.TransactionState.APPROVED ||
            !transaction.products.some(product => productIds.has(product.id)) ||
            !token || finishing.has(token)) return;

        finishing.add(token);
        updateCatalog();
        try {
            // The adapter returns Google's result. Transaction.finish() does not forward it.
            const error = await store.getAdapter(platform).finish(transaction);
            if (!error) {
                transaction.isConsumed = true;
                state.notice = 'SUPPORT_THANK_YOU';
            }
        } catch (error) {
            // Keep the purchase recoverable through the next Play receipts refresh.
        } finally {
            finishing.delete(token);
            updateCatalog();
        }
    }

    function recoverPurchases() {
        const recoveries = getTransactions().map(consume);
        updateCatalog();
        return Promise.all(recoveries);
    }

    function initialize(cdvPurchase) {
        if (store || !cdvPurchase || !cdvPurchase.store) return;
        purchase = cdvPurchase;
        store = purchase.store;
        platform = purchase.Platform.GOOGLE_PLAY;
        state.supported = true;
        state.loading = true;
        catalogTimeout = setTimeout(stopLoading, 10000);

        store.register(tiers.map(tier => ({
            id: tier.id, type: purchase.ProductType.CONSUMABLE, platform
        })));
        store.when()
            .productUpdated(updateCatalog)
            .receiptUpdated(updateCatalog)
            .receiptsReady(recoverPurchases)
            .approved(consume);
        store.ready(() => {
            ready = true;
            stopLoading();
            recoverPurchases();
        });
        store.initialize([platform]).then(stopLoading, stopLoading);
    }

    function stopLoading() {
        clearTimeout(catalogTimeout);
        state.loading = false;
        updateCatalog();
    }

    async function refresh() {
        if (!ready || state.refreshing || state.checkingOut) return;
        state.refreshing = true;
        try {
            await store.restorePurchases();
        } catch (error) {
            // A locally known completed purchase can still be retried.
        } finally {
            state.refreshing = false;
        }
        await recoverPurchases();
    }

    async function order(id) {
        if (state.checkingOut || state.refreshing || !state.tiers.some(tier => tier.id === id && tier.available)) return;
        const offer = getOffer(id);
        if (!offer || !offer.canPurchase) return;
        state.checkingOut = true;
        state.notice = '';
        try {
            const error = await offer.order();
            if (error && error.code !== purchase.ErrorCode.PAYMENT_CANCELLED) {
                state.notice = 'SUPPORT_CHECKOUT_ERROR';
            }
        } catch (error) {
            state.notice = 'SUPPORT_CHECKOUT_ERROR';
        } finally {
            state.checkingOut = false;
            updateCatalog();
        }
    }

    return { state, initialize, refresh, order };
}
