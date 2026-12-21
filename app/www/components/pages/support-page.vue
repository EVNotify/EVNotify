<template>
    <div>
        <md-toolbar class="md-primary">
            <md-button class="md-icon-button support-back" :aria-label="translated.SUPPORT_BACK" @click="goBack">
                <span aria-hidden="true">←</span>
            </md-button>
            <h1 class="md-title">{{ translated.SUPPORT_TITLE }}</h1>
        </md-toolbar>

        <main class="content-within-page">
            <div class="support-content">
                <p>{{ translated.SUPPORT_STORY }}</p>
                <p>{{ translated.SUPPORT_APPEAL }}</p>

                <p v-if="!billing.state.supported">{{ translated.SUPPORT_PLAY_ONLY }}</p>
                <div v-else>
                    <p role="status" aria-live="polite">
                        {{ translated[billing.state.notice] || catalogMessage }}
                    </p>
                    <md-card v-for="tier in pricedTiers" :key="tier.id" class="support-tier">
                        <div>
                            <p>{{ translated[tier.description] }}</p>
                            <p v-if="tier.status" role="status">{{ translated[tier.status] }}</p>
                        </div>
                        <md-button class="md-raised md-primary"
                                   :disabled="!tier.available || billing.state.checkingOut || billing.state.refreshing"
                                   @click="billing.order(tier.id)">
                            {{ translated.SUPPORT_CONTRIBUTE.replace('{price}', tier.price) }}
                        </md-button>
                    </md-card>
                </div>
            </div>
        </main>
    </div>
</template>

<script>
    import eventBus from './../modules/event.vue';
    import translation from './../modules/translation.vue';

    export default {
        name: 'SupportPage',
        data() {
            return { translated: {}, enteredFromStatus: false };
        },
        computed: {
            billing() { return this.$root.supportBilling; },
            pricedTiers() { return this.billing.state.tiers.filter(tier => tier.price); },
            catalogMessage() {
                if (this.pricedTiers.length) return '';
                return this.translated[this.billing.state.loading ? 'SUPPORT_LOADING' : 'SUPPORT_UNAVAILABLE'];
            }
        },
        beforeRouteEnter(to, from, next) {
            const previousView = from.meta.monitoringView;
            next(page => {
                page.enteredFromStatus = previousView === 'dashboard' || previousView === 'debugdata';
            });
        },
        created() {
            this.translatePage();
            this.billing.refresh();
            eventBus.$on('settings_languageChanged', this.translatePage);
            eventBus.$on('supportBackRequested', this.goBack);
        },
        beforeDestroy() {
            eventBus.$off('settings_languageChanged', this.translatePage);
            eventBus.$off('supportBackRequested', this.goBack);
        },
        methods: {
            translatePage() {
                this.translated = translation.translatePage();
            },
            goBack() {
                if (this.enteredFromStatus) this.$router.back();
                else this.$router.replace('/dashboard');
            }
        }
    };
</script>

<style scoped>
    .support-back {
        font-size: 24px;
    }

    .support-content {
        max-width: 640px;
        margin: 0 auto;
        padding: 20px 16px 0;
    }

    .support-content p {
        line-height: 1.5;
    }

    .support-content [role="status"]:empty {
        margin: 0;
    }

    .support-tier {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 8px 16px;
        padding: 12px 16px;
        margin: 12px 0;
    }

    .support-tier p {
        margin: 0;
    }

    .support-tier .md-button {
        margin: 0;
    }
</style>
