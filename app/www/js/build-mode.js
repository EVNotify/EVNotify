export default function isDebugBuild() {
    return typeof window !== 'undefined' && !!window.EVNOTIFY_BUILD && window.EVNOTIFY_BUILD.debug === true;
}
