/**
 * Shared application configuration.
 * All JS modules should read API_BASE from here instead of hardcoding it.
 */
(function () {
    'use strict';

    const local = ['localhost', '127.0.0.1'].includes(window.location?.hostname);
    const gateway = local ? '' : 'https://homepage-1gthisc4771d43ac.service.tcloudbase.com';
    window.APP_CONFIG = {
        chatEndpoint: gateway + '/ai-chat',
        apiBase: gateway + '/dm-api'
    };
})();
