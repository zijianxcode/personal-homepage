(() => {
    const cover = document.querySelector('[data-zj-cover]');
    const video = cover?.querySelector('video');
    if (!video || !('IntersectionObserver' in window)) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let inView = false;
    let playingRequested = false;

    function syncPlayback() {
        const shouldPlay = inView && !document.hidden && !reducedMotion.matches;
        if (shouldPlay === playingRequested) return;
        playingRequested = shouldPlay;

        if (!shouldPlay) {
            video.pause();
            if (reducedMotion.matches) video.hidden = true;
            return;
        }

        if (!video.hasAttribute('src')) video.src = video.dataset.src;
        video.play().catch(() => {
            video.hidden = true;
        });
    }

    video.addEventListener('playing', () => {
        if (playingRequested) video.hidden = false;
    });

    new IntersectionObserver(([entry]) => {
        inView = entry.intersectionRatio >= 0.25;
        syncPlayback();
    }, { threshold: [0, 0.25] }).observe(cover);

    reducedMotion.addEventListener('change', syncPlayback);
    document.addEventListener('visibilitychange', syncPlayback);
})();
