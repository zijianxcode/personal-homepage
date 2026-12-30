/**
 * Shared application configuration.
 * All JS modules should read API_BASE from here instead of hardcoding it.
 */
(function () {
    'use strict';

    const local = ['localhost', '127.0.0.1'].includes(window.location?.hostname);
    window.APP_CONFIG = {
        chatEndpoint: local ? '/ai-chat' : 'https://homepage-1gthisc4771d43ac-1256690240.ap-shanghai.app.tcloudbase.com/ai-chat',
        apiBase: local ? '/dm-api' : 'https://homepage-1gthisc4771d43ac.service.tcloudbase.com/dm-api'
    };
})();
