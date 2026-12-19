<!-- HTTP Module to send and handle HTTP requests -->
<script>
    import EventBus from './event.vue';
    import authSession from '../../js/auth-session.js';

    export default {
        /**
         * Sends HTTP request for given HTTP method for specific function with given parameters
         * @param {String} method the HTTP method to use for this request
         * @param {String} fnc the function to call on the backend
         * @param {Object} params the params to send
         * @param {Boolean} loadingIndicator whether or not a loading indicator should be visible
         * @param {Function} callback callback function
         * @param {Number} [timeout] the timeout for the request
         */
        sendRequest(method, fnc, params, loadingIndicator, callback, timeout) {
            var allowedMethods = ['get', 'post', 'put', 'delete'];

            method = ((typeof method === 'string') ? method.toLowerCase() : '');

            if (allowedMethods.includes(method)) {
                var third = null;
                if (typeof fnc !== 'string') fnc = '';
                if (params == null || typeof params !== 'object') params = {}; // ensure that it is a valid object
                if (timeout == null || typeof timeout !== 'number') timeout = 0;
                const passwordRequest = ['login', 'register', 'key', 'renewtoken', 'changepw'].includes(fnc) ||
                    ['password', 'oldpassword', 'newpassword'].some(key => Object.prototype.hasOwnProperty.call(params, key));
                const session = passwordRequest ? null : authSession.capture(RESTURL, params);
                if (method === 'get') {
                    params = {
                        params,
                        timeout,
                    }; // special handling for GET requests
                } else if (method === 'delete') {
                    params = {
                        body: params,
                        timeout,
                    }; // special handling for DELETE requests
                } else {
                    third = {
                        timeout,
                    };
                }
                if (loadingIndicator) EventBus.$emit('loading', true);
                Vue.http[method](RESTURL + fnc, params, third).then(response => {
                    EventBus.$emit('loading', false);
                    if (typeof callback === 'function') callback(null, response.body || response);
                }, err => {
                    if (loadingIndicator) EventBus.$emit('loading', false);
                    // global events for critical errors
                    if (err) {
                        switch(err.status) {
                        case 0:
                            EventBus.$emit('timeout');
                            break;
                        case 401:
                            if (session && authSession.isCurrent(session)) EventBus.$emit('unauthorized', session);
                            break;
                        case 500:
                            EventBus.$emit('internalerror');
                            break;
                        }
                    }
                    if (typeof callback === 'function') callback(err);
                });
            } else if (typeof callback === 'function') callback(405);
        }
    }
</script>
