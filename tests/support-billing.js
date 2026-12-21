const assert = require('assert');
const load = require('./helpers/load-script');
const createSupportBilling = load('app/www/js/support-billing.js', { setTimeout, clearTimeout });

const firstTier = 'evnotify_support_02';
const play = 'android-playstore';
const approval = 'approved';

function playStore(localTransactions = []) {
    const callbacks = {};
    const events = {};
    const products = new Map();
    const transactionState = { INITIATED: 'initiated', APPROVED: approval, FINISHED: 'finished' };
    const store = {
        localTransactions,
        finishCalls: [],
        orderCalls: 0,
        initializeCalls: 0,
        async initialize(platforms) {
            assert.deepStrictEqual(Array.from(platforms), [play]);
            this.initializeCalls++;
            callbacks.ready();
        },
        register(products) {
            this.registered = Array.from(products);
        },
        when() { return events; },
        ready(fn) { callbacks.ready = fn; },
        get(id) { return products.get(id); },
        getAdapter() {
            return { finish: async transaction => {
                this.finishCalls.push(transaction);
                const error = this.finishResult && await this.finishResult;
                if (!error) transaction.state = transactionState.FINISHED;
                return error;
            } };
        },
        async restorePurchases() {},
        addTier(id, price) {
            products.set(id, { getOffer: () => ({
                pricingPhases: [{ price }],
                canPurchase: true,
                order: () => {
                    this.orderCalls++;
                    return this.orderResult;
                }
            }) });
            callbacks.productUpdated();
        }
    };
    for (const event of ['productUpdated', 'receiptUpdated', 'receiptsReady', 'approved']) {
        events[event] = fn => {
            callbacks[event] = fn;
            return events;
        };
    }

    return {
        store, callbacks,
        Platform: { GOOGLE_PLAY: play },
        ProductType: { CONSUMABLE: 'consumable' },
        TransactionState: transactionState,
        ErrorCode: { PAYMENT_CANCELLED: 1 }
    };
}

function purchase(id, pending = false) {
    return {
        platform: play,
        purchaseId: id,
        products: [{ id: firstTier }],
        state: pending ? 'initiated' : approval,
        isPending: pending
    };
}

describe('Support billing', function() {
    it('registers the five consumables once and enables only products with a Play price', async function() {
        const billing = createSupportBilling();
        assert.strictEqual(billing.state.supported, false);
        await billing.order(firstTier);

        const plugin = playStore();
        billing.initialize(plugin);
        billing.initialize(plugin);
        assert.strictEqual(plugin.store.initializeCalls, 1);
        assert.deepStrictEqual(plugin.store.registered.map(product => product.id), [
            firstTier, 'evnotify_support_05', 'evnotify_support_10', 'evnotify_support_20', 'evnotify_support_50'
        ]);
        assert.ok(plugin.store.registered.every(product => product.type === 'consumable' && product.platform === play));
        plugin.store.addTier(firstTier, '2,00 €');
        assert.strictEqual(billing.state.tiers[0].price, '2,00 €');
        assert.strictEqual(billing.state.tiers[0].available, true);
        await billing.order('evnotify_support_50');
        assert.strictEqual(plugin.store.orderCalls, 0);
    });

    it('allows one checkout at a time and handles cancellation without an error', async function() {
        const billing = createSupportBilling();
        const plugin = playStore();
        billing.initialize(plugin);
        plugin.store.addTier(firstTier, '€2.00');
        plugin.store.addTier('evnotify_support_05', '€5.00');

        let settle;
        plugin.store.orderResult = new Promise(resolve => { settle = resolve; });
        const checkout = billing.order(firstTier);
        await billing.order('evnotify_support_05');
        assert.strictEqual(plugin.store.orderCalls, 1);
        settle({ code: plugin.ErrorCode.PAYMENT_CANCELLED });
        await checkout;
        assert.strictEqual(billing.state.checkingOut, false);
        assert.strictEqual(billing.state.notice, '');

        plugin.store.orderResult = { code: 2 };
        await billing.order(firstTier);
        assert.strictEqual(billing.state.notice, 'SUPPORT_CHECKOUT_ERROR');
    });

    it('waits for payment, consumes each completed purchase once and allows repeat contributions', async function() {
        const billing = createSupportBilling();
        const plugin = playStore();
        billing.initialize(plugin);
        plugin.store.addTier(firstTier, '€2.00');
        await billing.order(firstTier);

        const transaction = purchase('payment-1', true);
        plugin.store.localTransactions.push(transaction);
        plugin.callbacks.receiptUpdated();
        await plugin.callbacks.approved(transaction);
        assert.strictEqual(plugin.store.finishCalls.length, 0);
        assert.strictEqual(billing.state.tiers[0].status, 'SUPPORT_PAYMENT_PENDING');
        assert.strictEqual(billing.state.tiers[0].available, false);

        transaction.state = approval;
        transaction.isPending = false;
        const processing = plugin.callbacks.approved(transaction);
        await plugin.callbacks.approved(transaction);
        await processing;
        assert.strictEqual(plugin.store.finishCalls.length, 1);
        assert.strictEqual(billing.state.notice, 'SUPPORT_THANK_YOU');
        assert.strictEqual(billing.state.tiers[0].available, true);

        await billing.order(firstTier);
        assert.strictEqual(plugin.store.orderCalls, 2);
        const second = purchase('payment-2');
        plugin.store.localTransactions.push(second);
        await plugin.callbacks.approved(second);
        assert.deepStrictEqual(plugin.store.finishCalls, [transaction, second]);
    });

    it('recovers a completed purchase on startup and retries failed consumption on refresh', async function() {
        const billing = createSupportBilling();
        const transaction = purchase('recovered');
        const unrelated = Object.assign(purchase('unrelated'), { products: [{ id: 'other' }] });
        const plugin = playStore([transaction, unrelated]);
        plugin.store.finishResult = { code: 2 };
        billing.initialize(plugin);
        plugin.store.addTier(firstTier, '€2.00');
        await plugin.callbacks.approved(transaction);
        await Promise.resolve();
        assert.deepStrictEqual(plugin.store.finishCalls, [transaction]);
        assert.strictEqual(billing.state.tiers[0].status, 'SUPPORT_PAYMENT_PROCESSING');
        assert.strictEqual(billing.state.notice, '');

        plugin.store.finishResult = undefined;
        await billing.refresh();
        assert.deepStrictEqual(plugin.store.finishCalls, [transaction, transaction]);
        assert.strictEqual(billing.state.notice, 'SUPPORT_THANK_YOU');
        assert.strictEqual(billing.state.tiers[0].available, true);
    });
});
