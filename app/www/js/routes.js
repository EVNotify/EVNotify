import isDebugBuild from './build-mode.js';

// Keep the monitoring view mounted while another page covers it.
export default function createRoutes(pages) {
    return [
        { path: '/', component: pages.LoginPage },
        { path: '/register', component: pages.RegistrationPage },
        { path: '/dashboard', meta: { monitoringView: 'dashboard' }, components: { monitoring: pages.DashboardPage } },

        { path: '/support', meta: { monitoringView: 'support' }, components: { monitoring: pages.DashboardPage, default: pages.SupportPage } },
        { path: '/logs', component: pages.LogsPage },
        { path: '/log', component: pages.LogPage },
        { path: '/stations', component: pages.StationsPage },
        { path: '/station', component: pages.StationPage },
        { path: '/settings', component: pages.SettingsPage },
        { path: '/debugsettings', component: pages.DebugSettingsPage },
        isDebugBuild() ?
            { path: '/debugdata', meta: { monitoringView: 'debugdata' }, components: { monitoring: pages.DashboardPage, default: pages.DebugDataPage } } :
            { path: '/debugdata', redirect: '/dashboard' }
    ];
}
