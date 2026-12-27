// The archive owns the searchable text. Submit a normal GET even in offline previews.
(function () {
    const form = document.getElementById('homeSearchForm');
    const input = document.getElementById('homeSearchInput');
    if (!form || !input) return;
    const url = new URL(location.href);
    if (url.searchParams.has('q')) input.value = url.searchParams.get('q');
    form.addEventListener('submit', event => {
        input.value = input.value.trim();
        if (!input.value) {
            event.preventDefault();
            input.focus();
        }
    });
})();
