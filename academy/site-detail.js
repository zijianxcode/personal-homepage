function escapeHtml(str) {
    var div = document.createElement('div');
    div.appendChild(document.createTextNode(str));
    return div.innerHTML;
}

function extractHeading(content) {
    const match = content.match(/^#\s+(.+)$/m);
    return match ? match[1].trim() : '未命名记录';
}

function formatDateLabel(value) {
    if (!value) return '未标注时间';
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(value)) return value;
    return value.replace('T', ' ');
}

function parseEntryDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
    if (!match) return null;
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4] || 0), Number(match[5] || 0));
}

function startOfDay(value) {
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
}

/* normalizeSearchText provided by site-search-utils.js */

function normalizeText(entry) {
    return normalizeSearchText(`${entry.date || ''} ${entry.title || ''} ${entry.content || ''} ${entry.source_dir || ''} ${entry.file_name || ''} ${entry.session_label || ''}`);
}

function normalizeHeadingText(value) {
    return String(value || '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, '')
        .trim();
}

function cleanSectionLabel(value) {
    return String(value || '')
        .replace(/^\s*(?:第\s*)?(?:\d+|[一二三四五六七八九十]+)\s*[.、．:：]\s*/, '')
        .trim();
}

function obsidianNoteName(value) {
    return String(value || '未命名论文')
        .replace(/[\\/:*?"<>|#^[\]]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 90) || '未命名论文';
}

function publicationLabel(paper) {
    return paper.arxivYear
        ? `${paper.venue} · arXiv 首发 ${paper.arxivYear}`
        : `${paper.venue} · ${paper.year}`;
}

function ratingLabel(rating) {
    return `${rating.role} · ${rating.score}/5 · ${formatDateLabel(rating.date)}`;
}

function buildObsidianMarkdown(entry) {
    const r = entry.reading;
    const ratings = entry.ratings?.length
        ? ['## 评分记录', ...entry.ratings.map(rating => '- ' + ratingLabel(rating))]
        : [];
    if (r) {
        return [
            '# ' + entry.displayTitle, '', r.sourceTitle, r.authors.join(', '),
            [publicationLabel(r), r.doi && 'DOI ' + r.doi, r.arxiv && 'arXiv ' + r.arxiv].filter(Boolean).join(' · '),
            entry.original_url, '收录于 ' + formatDateLabel(entry.date), '',
            r.intro, ...(r.body || []).map(line => line.replace(/^##/, '## ')), '', '## 研究笔记', entry.content, ...ratings
        ].join('\n\n');
    }
    const lines = [
        `# ${entry.displayTitle || entry.title}`,
        '',
        '## 记录信息',
        `- 收集时间：${formatDateLabel(entry.date)}`,
        `- 来源目录：${entry.source_dir || '未标注'}`,
        `- 来源文件：${entry.file_name || '未标注'}`
    ];

    if (entry.original_url) {
        lines.push(`- 原文链接：${entry.original_url}`);
    }

    lines.push('', entry.content || '', ...ratings);
    return lines.join('\n').trim();
}

function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
        return navigator.clipboard.writeText(text);
    }

    return new Promise((resolve, reject) => {
        const textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        try {
            document.execCommand('copy') ? resolve() : reject(new Error('copy failed'));
        } catch (error) {
            reject(error);
        } finally {
            textarea.remove();
        }
    });
}

function buildObsidianUri(entry) {
    const obsidian = pageConfig && pageConfig.obsidian ? pageConfig.obsidian : {};
    const params = new URLSearchParams();
    const vault = String(obsidian.vault || '').trim();
    const folder = String(obsidian.folder || '').trim().replace(/^\/+|\/+$/g, '');
    const noteName = obsidianNoteName(entry.displayTitle || entry.title);

    if (vault) {
        params.set('vault', vault);
    }
    if (folder) {
        params.set('file', `${folder}/${noteName}`);
    } else {
        params.set('name', noteName);
    }
    params.set('clipboard', 'true');
    return `obsidian://new?${params.toString()}`;
}

// Only display text is edited. Linked URLs, code, and the Markdown export keep their original content.
function proseQuotes(text) {
    let depth = 0;
    return String(text || '').replace(/[「」『』“”"‘’]/g, c => {
        if (c === '“' || c === '「' || (c === '"' && !depth)) {
            return depth++ ? '‘' : '“';
        }
        if (c === '”' || c === '」' || c === '"') return (depth = Math.max(0, depth-1)) ? '’' : '”';
        return c === '『' ? '‘' : c === '』' ? '’' : c;
    });
}

function cleanReading(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
        const n = walker.currentNode;
        if (n.parentElement.closest('code,pre,kbd,samp,math')) continue;
        if (/[「」『』"]/.test(n.data)) n.data = proseQuotes(n.data);
        if (n.data.includes('**')) n.data = n.data.replace(/\*\*([^*]+)\*\*/g, '$1');
    }
    root.querySelectorAll('table').forEach(table => {
        const scroll = document.createElement('div');
        scroll.className = 'table-scroll';
        scroll.tabIndex = 0;
        table.replaceWith(scroll);
        scroll.append(table);
    });
    // Split at sentence boundaries only. A DOM range preserves nested links and inline emphasis.
    for (const p of root.querySelectorAll('p')) {
        if (p.closest('li,td,th,blockquote') || p.textContent.length < 140) continue;
        const words = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        const cuts = [];
        let used = 0;
        let pos = 0;
        while (words.nextNode()) {
            const n = words.currentNode;
            if (n.parentElement.closest('a,code,kbd,samp')) {
                used+=n.length;
                pos+=n.length;
                continue;
            }
            for (let i=0; i<n.length; ++i) {
                used++; pos++;
                if (used >= 77 && /[。！？]/.test(n.data[i]) && !/[”」’』）]/.test(n.data[i+1] || '') && p.textContent.length-pos > 34) {
                    cuts.push([n,i+1]);
                    used=0;
                }
            }
        }
        for (const [n,offset] of cuts.reverse()) {
            const range = document.createRange();
            range.setStart(n,offset);
            range.setEnd(p,p.childNodes.length);
            const q = document.createElement('p');
            q.append(range.extractContents());
            p.after(q);
        }
    }
}

function sectionName(label) {
    const text = cleanSectionLabel(label)
        .replace(/^(?:[0-9]\uFE0F?\u20E3|[（(]?[一二三四五六七八九十0-9]+[）)])\s*/, '');
    const patterns = [
        [/^(?:核心论点|研究什么|研究问题|核心问题|问题识别|问题identifi|研究背景与问题|背景与问题|核心命题：)/, '研究问题'],
        [/^(?:研究方法|作者怎么研究|方法与|测量方法|方法论|实验设计|核心实验设计|实验与验证|用户研究：|案例研究|系统设计|MLE-Bench)/,'研究方法'],
        [/^(?:主要发现|发现了什么|研究发现|核心发现|关键洞察$|实验结果|研究结果|关键发现|核心命题与发现)/,'研究结果'],
        [/^(?:局限性|局限与|局限及|研究局限|局限$)/,'局限与质疑'],
        [/^(?:批判性|价值[与和](?:不足|局限))/,'价值与不足'],
        [/^(?:核心贡献|理论贡献|理论核心|核心概念|理论框架|AI Agent 的)/,'主要观点'],
        [/^(?:对你课题|对本课题|与人.AI协作|对课题|启示与应用|实践启示|设计启示|对我的意义|与课题|关键洞察与|对AI|理论意义|关联研究|关联课题|关联与延伸|业务含义)/,'读后思考'],
        [/^(?:为什么研究|背景与动机|研究背景)/,'研究背景'],
        [/^(?:别人做过|相关工作)/,'相关研究']
    ];
    return patterns.find(([r]) => r.test(text))?.[1] || '';
}

// Older notes use a bold paragraph prefix in place of a heading.
function splitNoteLabels(root) {
    for (const label of root.querySelectorAll(':scope > p > strong:first-child')) {
        const paragraph = label.parentElement;
        const text = label.textContent.trim().replace(/[:：]$/, '');
        if (paragraph.firstChild !== label || !/^(核心论点|背景与动机|方法与过程|主要发现|局限性|对你课题的启发|对课题的启发)$/.test(text)) continue;
        const heading = document.createElement('h2');
        heading.textContent = text;
        paragraph.before(heading);
        label.remove();
        if (paragraph.firstChild?.nodeType === Node.TEXT_NODE) {
            paragraph.firstChild.data = paragraph.firstChild.data.replace(/^[:：]\s*/, '');
        }
        if (!paragraph.textContent.trim()) paragraph.remove();
    }
}


function renderCitation(entry) {
    const root = document.getElementById('paperMeta');
    if (!root) return;
    root.replaceChildren();
    const paper = entry?.reading;
    if (!paper) {
        if (entry && !entry.displayTitle.includes(entry.date.slice(0,10))) {
            const date = document.createElement('time');
            date.textContent = formatDateLabel(entry.date).replace(/ 00:00$/, '');
            root.append(date);
        }
        return;
    }
    const make = (tag, value, parent = root) => {
        const el = document.createElement(tag);
        el.textContent = value;
        parent.append(el);
        return el;
    };
    make('cite', proseQuotes(paper.sourceTitle)).lang = 'en';
    const authors = paper.authors;
    if (authors.length > 3) {
        const more = make('details', '');
        make('summary', authors.slice(0, 3).join(', ') + ' 等 ' + authors.length + ' 位作者', more);
        make('div', authors.slice(3).join(', '), more);
    } else {
        make('div', authors.join(', '));
    }
    const facts = make('div', publicationLabel(paper));
    for (const [label, id, base] of [
        ['arXiv', paper.arxiv, 'https://arxiv.org/abs/'],
        ['DOI', paper.doi, 'https://doi.org/']
    ]) {
        if (!id) continue;
        facts.append(' · ');
        const link = make('a', label + ' ' + id, facts);
        link.href = base + id;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
    }
    make('span', '收录于 ' + formatDateLabel(entry.date).slice(0, 10), facts);
}

function readingSections(root, entry) {
    const note = entry.reading;
    if (!note) return;
    splitNoteLabels(root);
    const original = Array.from(root.childNodes);
    root.replaceChildren();
    const add = (tag, value, css) => {
        const el = document.createElement(tag);
        el.textContent = value;
        if (css) el.className = css;
        root.append(el);
        return el;
    };
    const lead = add('p',note.intro,'lead');
    lead.dataset.toc = '要点';
    for (const line of note.body || []) {
        if (line.startsWith('##')) add('h2',line.slice(2).trim(),'story-heading');
        else add('p',line,'story-text');
    }

    const groups = new Map();
    const evidence = [];
    const headings = original.filter(n => /^H[12]$/.test(n.nodeName) && sectionName(n.textContent));
    const headingPattern = headings.length < 2 ? /^H[123]$/ : /^H[12]$/;
    let target = evidence;
    for (const node of original) {
        if (headingPattern.test(node.nodeName)) {
            const heading = node.textContent.trim();
            const name = sectionName(heading);
            if (name) {
                if (!groups.has(name)) groups.set(name, []);
                target = groups.get(name);
                // Keep descriptive subheads, skip boilerplate repeated by the disclosure.
                if (!/[：:—]/.test(heading) || /^(?:对你课题|问题identifi)/.test(cleanSectionLabel(heading))) continue;
            } else if (/^(?:事实核对|核验|附[录：:]|采集|元数据|基本信息|自检|评分|参考|原文链接|引用|文献|来源|综合评分|综合评价|[五六]维|可追踪)/.test(cleanSectionLabel(heading))) {
                target = evidence;
            }
        }
        target.push(node);
    }
    const fold = (name, nodes) => {
        if (!nodes?.some(n => n.textContent.trim() || n.nodeName === 'IMG')) return;
        const details = add('details', '', 'note-fold');
        const label = document.createElement('summary');
        label.textContent = name;
        details.append(label, ...nodes);
    };
    const order = ['研究结果','主要观点','研究方法','局限与质疑','价值与不足','读后思考','研究问题','研究背景','相关研究'];
    add('h2', '研究笔记', 'note-title');
    for (const name of order) fold(name, groups.get(name));
    fold(groups.size ? '出处与核对记录' : '完整笔记', evidence);
}

function renderRatings(root, entry) {
    if (!entry.ratings?.length) return;
    const details = document.createElement('details');
    details.className = 'note-fold';
    const summary = document.createElement('summary');
    summary.textContent = '评分记录';
    details.append(summary);
    for (const rating of entry.ratings) {
        const p = document.createElement('p');
        const link = document.createElement('a');
        link.href = encodeURIComponent(rating.role) + '.html#entry-' + rating.index;
        link.textContent = '查看评分笔记';
        p.append(ratingLabel(rating) + ' · ', link);
        details.append(p);
    }
    root.append(details);
}
(function initDetailPage() {
    const url = new URL(window.location.href);
    const navRoot = document.getElementById('navList');
    const articleRoot = document.getElementById('content');
    const articleTitle = document.getElementById('articleTitle');
    const originalLink = document.getElementById('originalLink');
    const obsidianButton = document.getElementById('obsidianButton');
    const obsidianStatus = document.getElementById('obsidianStatus');
    const readerTools = document.getElementById('readerTools');
    const readerToc = document.getElementById('readerToc');
    const filterInput = document.getElementById('filterInput');
    const filterTabs = document.getElementById('filterTabs');
    const resultCount = document.getElementById('resultCount');
    const currentMeta = document.getElementById('currentMeta');
    const menuToggle = document.getElementById('menuToggle');

    const sidebar = document.getElementById('sidebar');
    const closeMenu = document.getElementById('closeMenu');
    const resetFilters = document.getElementById('resetFilters');
    const compact = window.matchMedia('(max-width: 1100px)');
    const background = document.querySelectorAll('.detail-main, .language-switch');

    function setSidebar(open) {
        const wasOpen = document.body.classList.contains('nav-open');
        open = compact.matches && open;
        document.body.classList.toggle('nav-open', open);
        sidebar.inert = compact.matches && !open;
        background.forEach(node => node.inert = open);
        menuToggle.setAttribute('aria-expanded', String(open));
        if (open) closeMenu.focus({ preventScroll: true });
        else if (wasOpen && compact.matches) menuToggle.focus({ preventScroll: true });
    }

    menuToggle.addEventListener('click', () => setSidebar(true));
    closeMenu.addEventListener('click', () => setSidebar(false));
    document.getElementById('navOverlay').addEventListener('click', () => setSidebar(false));
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && document.body.classList.contains('nav-open')) setSidebar(false);
    });
    compact.addEventListener('change', () => setSidebar(false));
    setSidebar(false);

    if (!Array.isArray(entries) || !entries.length) {
        if (currentMeta) currentMeta.textContent = '当前 0/0';
        if (navRoot) navRoot.innerHTML = '<li class="empty-state">还没有记录。</li>';
        if (articleTitle) articleTitle.textContent = pageConfig && pageConfig.title ? pageConfig.title : '暂无记录';
        if (articleRoot) articleRoot.innerHTML = '<div class="empty-state">暂时没有内容。</div>';
        return;
    }

    const FILTERS = [
        { id: 'all', label: '全部' },
        { id: 'daily', label: '日会记录' },
        { id: 'weekly', label: '周会讨论' },
        { id: 'review', label: '评审会' }
    ];
    let headingObserver = null;

    const state = {
        activeIndex: 0,
        query: '',
        filter: 'all'
    };
    const lens = url.searchParams.get('lens');
    state.lens = lens && entries.some(entry => entry.lenses?.includes(lens)) ? lens : '';
    const requestedFilter = url.searchParams.get('filter');
    function setQuery(raw) {
        // A date-only search should not match a different day's mention in the text.
        const value = raw.trim();
        state.day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
        state.query = normalizeSearchText(value);
    }
    setQuery(url.searchParams.get('search') || '');
    const requestedDateRange = url.searchParams.get('dateRange') || '';
    if (requestedFilter && FILTERS.some((filter) => filter.id === requestedFilter)) {
        state.filter = requestedFilter;
    }

    entries.forEach((entry, index) => {
        entry.title = entry.title || extractHeading(entry.content);
        entry.searchText = normalizeText(entry);
        entry.hash = `entry-${entry.legacy ?? index}`;
        entry.displayTitle = proseQuotes(entry.reading?.headline || entry.title);
        if (entry.reading) entry.searchText += ' ' + normalizeSearchText(
            [entry.displayTitle, entry.reading.intro, entry.reading.sourceTitle, ...entry.reading.authors, entry.reading.venue, entry.reading.year, entry.reading.url, entry.reading.doi, ...(entry.reading.body || [])].join(' ')
        );
        entry.dateValue = parseEntryDate(entry.date);
        entry.navTitle = entry.displayTitle;
        const author = entry.file_name.replace(/-(?:提议|能力进化)\.md$/, '');
        if (entry.subject) {
            entry.navTitle = entry.subject;
            entry.searchText += ' ' + normalizeSearchText(entry.subject);
            entry.displayTitle = `${author}的笔记 · ${entry.subject}`;
        } else if (entry.file_name.endsWith('-提议.md')) {
            const topic = entry.content.match(/^\s*-\s*(?:论文)?标题[：:]\s*\*\*(.+?)\*\*/m);
            entry.displayTitle = entry.navTitle = `${author}的选题 · ${topic ? proseQuotes(topic[1]) : entry.displayTitle}`;
        } else if (!entry.reading) {
            const date = entry.date.slice(0, 10);
            entry.navTitle = entry.displayTitle.replace('.md', '').replace(date, '')
                .replace(/[（(]\s*[）)]/g, '').replace(/^[ ·—-]+|[ ·—-]+$/g, '') || entry.displayTitle;
            if (entry.session_type === 'daily') {
                const topic = entry.content.match(/^\*\*主题\*\*[：:]\s*(.+)$/m);
                entry.navTitle = topic ? proseQuotes(topic[1].trim()) : '每日学习总结';
            }
        }
        if (pageConfig.title === '全部记录' && entry.subject) entry.session_label = author + '的笔记';
    });
    const latestEntryDate = parseEntryDate(pageConfig.latestPaperDate) || entries.reduce((latest, entry) => {
        if (!entry.dateValue) return latest;
        return !latest || entry.dateValue > latest ? entry.dateValue : latest;
    }, null);
    const DATE_RANGE_LABELS = {
        'latest-day': '最新一天',
        '3d': '近 3 天',
        '7d': '近 7 天',
        '14d': '近 14 天',
        month: '收录当月'
    };
    const DATE_RANGES = new Set(Object.keys(DATE_RANGE_LABELS));
    state.dateRange = DATE_RANGES.has(requestedDateRange) ? requestedDateRange : '';

    const availableFilters = FILTERS.filter((filter) => filter.id === 'all' || entries.some((entry) => entry.session_type === filter.id));
    const filterEnabled = availableFilters.filter((filter) => filter.id !== 'all').length > 1;
    if (!filterEnabled || !availableFilters.some((filter) => filter.id === state.filter)) {
        state.filter = 'all';
    }


    function syncRoute() {
        const nextUrl = new URL(window.location.href);
        if (state.filter && state.filter !== 'all' && availableFilters.some((filter) => filter.id === state.filter)) {
            nextUrl.searchParams.set('filter', state.filter);
        } else {
            nextUrl.searchParams.delete('filter');
        }
        if (state.query) {
            nextUrl.searchParams.set('search', filterInput ? filterInput.value.trim() : state.query);
        } else {
            nextUrl.searchParams.delete('search');
        }
        if (state.lens) nextUrl.searchParams.set('lens', state.lens);
        else nextUrl.searchParams.delete('lens');
        if (state.dateRange) {
            nextUrl.searchParams.set('dateRange', state.dateRange);
        } else {
            nextUrl.searchParams.delete('dateRange');
        }
        if (entries[state.activeIndex] && navRoot.querySelector('.active')) {
            nextUrl.hash = entries[state.activeIndex].hash;
        } else {
            nextUrl.hash = '';
        }
        // file:// previews only permit changing the hash.
        const route = location.protocol === 'file:' ? nextUrl.hash : nextUrl.href;
        if (route !== (location.protocol === 'file:' ? location.hash : location.href)) {
            history.replaceState(null, '', route || '#');
        }
    }

    function matchesScope(entry) {
        if (state.lens && !entry.lenses?.includes(state.lens)) return false;
        if (state.day) return entry.date.slice(0, 10) === state.day && matchesDateRange(entry);
        if (state.query && !state.query.split(' ').every(token => entry.searchText.includes(token))) return false;
        return matchesDateRange(entry);
    }

    function countForFilter(filterId) {
        return entries.filter(entry =>
            (filterId === 'all' || entry.session_type === filterId) && matchesScope(entry)
        ).length;
    }

    function matchesDateRange(entry) {
        if (!state.dateRange || !latestEntryDate || !entry.dateValue) return true;
        const entryDay = startOfDay(entry.dateValue);
        const latestDay = startOfDay(latestEntryDate);
        if (state.dateRange === 'latest-day') {
            return entryDay.getTime() === latestDay.getTime();
        }
        if (['3d', '7d', '14d'].includes(state.dateRange)) {
            const days = parseInt(state.dateRange, 10);
            const start = new Date(latestDay);
            start.setDate(start.getDate() - (days - 1));
            return entryDay >= start && entryDay <= latestDay;
        }
        if (state.dateRange === 'month') {
            return entry.dateValue.getFullYear() === latestEntryDate.getFullYear() && entry.dateValue.getMonth() === latestEntryDate.getMonth();
        }
        return true;
    }

    function visibleEntries() {
        return entries
            .map((entry, index) => ({ entry, index }))
            .filter(({ entry }) => (state.filter === 'all' || entry.session_type === state.filter) && matchesScope(entry));
    }

    function refreshResults() {
        const visible = visibleEntries();
        if (visible.length && !visible.some(({ index }) => index === state.activeIndex)) {
            state.activeIndex = visible[0].index;
        }
        renderFilterTabs();
        renderNav();
        renderArticle(state.activeIndex);
        revealActive();
        if (!visible.length) syncRoute();
        window.scrollTo({ top: 0, behavior: 'instant' });
    }

    function renderFilterTabs() {
        if (!filterTabs) return;
        if (!filterEnabled) {
            filterTabs.innerHTML = '';
            filterTabs.hidden = true;
            return;
        }

        const tabs = availableFilters.map(filter => ({ ...filter, count: countForFilter(filter.id) }));
        // Keep a fixed set during typing. Omit unrelated meeting types for a date-only shortcut.
        const choices = tabs.filter(tab => tab.id === 'all' || state.query || tab.id === state.filter || tab.count);
        filterTabs.hidden = choices.length < 2;
        filterTabs.innerHTML = choices.map((filter) => `
            <button class="filter-tab ${filter.id === state.filter ? 'active' : ''}" type="button" data-filter="${filter.id}" aria-pressed="${filter.id === state.filter}" ${!filter.count && filter.id !== state.filter && filter.id !== "all" ? "disabled" : ""}>
                <span>${escapeHtml(filter.label)}</span>
                <strong>${filter.count}</strong>
            </button>
        `).join('');

        filterTabs.querySelectorAll('.filter-tab').forEach((node) => {
            node.addEventListener('click', () => {
                state.filter = node.dataset.filter || 'all';
                refreshResults();
                filterTabs.querySelector('[aria-pressed="true"]')?.focus({preventScroll: true});
            });
        });
    }

    function renderNav() {
        const list = visibleEntries();
        navRoot.innerHTML = list.length ? list.map(({ entry, index }) => `
            <li>
                <button type="button" class="nav-item ${index === state.activeIndex ? 'active' : ''}" data-index="${index}" aria-current="${index === state.activeIndex}">
                    <span class="nav-meta-row">
                        <span class="nav-date">${escapeHtml(formatDateLabel(entry.date).replace(/ 00:00$/, ''))}</span>
                        ${entry.session_label && (!entry.session_type || (filterEnabled && state.filter === 'all')) ? `<span class="nav-label">${escapeHtml(entry.session_label)}</span>` : ''}
                    </span>
                    <span class="nav-title">${escapeHtml(entry.navTitle)}</span>
                </button>
            </li>
        `).join('') : '<li class="empty-state">没找到，试试更短的关键词。</li>';

        const scope = [state.lens, DATE_RANGE_LABELS[state.dateRange]].filter(Boolean);
        resultCount.hidden = !scope.length;
        resultCount.replaceChildren(...scope.map(label => {
            const span = document.createElement('span');
            span.textContent = label;
            return span;
        }));
        resetFilters.hidden = !scope.length && !state.query && state.filter === 'all';
        menuToggle.toggleAttribute('data-filtered', !resetFilters.hidden);
        menuToggle.textContent = resetFilters.hidden ? '目录' : `目录 · ${list.length}`;
        navRoot.scrollTop = 0;
    }

    function revealActive() {
        const active = navRoot.querySelector('.active');
        if (!active) return;
        const row = active.getBoundingClientRect();
        const box = navRoot.getBoundingClientRect();
        if (row.top < box.top || row.bottom > box.bottom) {
            navRoot.scrollTop += row.top - box.top - Math.max(0, (box.height - row.height) / 2);
        }
    }

    navRoot.addEventListener('click', event => {
        const row = event.target.closest('.nav-item');
        if (!row) return;
        setActive(Number(row.dataset.index));
        setSidebar(false);
        if (compact.matches) articleTitle.focus({preventScroll: true});
    });

    function clearFilters() {
        setQuery('');
        state.dateRange = state.lens = '';
        state.filter = 'all';
        filterInput.value = '';
    }

    resetFilters.addEventListener('click', () => {
        clearFilters();
        refreshResults();
        filterInput.focus({preventScroll:true});
    });

    function renderEmptyArticle() {
        renderCitation(null);
        articleTitle.textContent = '没有匹配的记录';
        document.title = pageConfig.title + ' - 没有匹配的记录';
        articleRoot.textContent = '试试更短的关键词，或清除筛选。';
        headingObserver?.disconnect();
        if (readerTools) readerTools.hidden = true;
        if (originalLink) originalLink.hidden = true;
        if (obsidianButton) obsidianButton.hidden = true;
        if (obsidianStatus) obsidianStatus.textContent = '';
        if (currentMeta) currentMeta.textContent = '当前 0/0';
    }

    function removeDuplicateLeadHeading(entry) {
        const firstHeading = articleRoot.querySelector('h1');
        if (!firstHeading) return;

        const headingText = normalizeHeadingText(firstHeading.textContent);
        const titleText = normalizeHeadingText(entry.title);
        const pageTitleText = normalizeHeadingText(pageConfig && pageConfig.title);
        const fileNameText = normalizeHeadingText(entry.file_name || '');

        if (headingText && (headingText === titleText || headingText === pageTitleText || headingText === fileNameText)) {
            firstHeading.remove();
        }
    }

    function renderReaderTools() {
        if (!readerTools || !readerToc) return;
        if (headingObserver) {
            headingObserver.disconnect();
            headingObserver = null;
        }

        const guided = !!articleRoot.querySelector('.lead');
        const headings = Array.from(articleRoot.querySelectorAll(guided ? '.lead, .story-heading, .note-fold > summary' : 'h2, h3')).slice(0, 18);
        if (!headings.length) {
            readerTools.hidden = true;
            readerToc.innerHTML = '';
            return;
        }

        headings.forEach((heading, index) => {
            heading.id = `section-${state.activeIndex}-${index}`;
        });

        readerTools.hidden = false;
        readerToc.innerHTML = headings.map((heading, index) => `
            <button class="reader-toc-link reader-toc-${heading.tagName.toLowerCase()}" type="button" data-target="${escapeHtml(heading.id)}">
                <span>${String(index + 1).padStart(2, '0')}</span>
                <strong>${escapeHtml(heading.dataset.toc || cleanSectionLabel(heading.textContent) || heading.textContent.trim())}</strong>
            </button>
        `).join('');

        readerToc.querySelectorAll('.reader-toc-link').forEach((node) => {
            node.addEventListener('click', () => {
                const target = document.getElementById(node.dataset.target);
                if (target) {
                    if (target.tagName === 'SUMMARY') target.parentElement.open = true;
                    target.scrollIntoView({ behavior: 'instant', block: 'start' });
                }
            });
        });

        const tocLinks = Array.from(readerToc.querySelectorAll('.reader-toc-link'));
        const setActiveLink = (id) => {
            tocLinks.forEach((node) => {
                node.classList.toggle('active', node.dataset.target === id);
            });
        };
        setActiveLink(headings[0].id);

        const updateActiveHeading = () => {
            const markerY = Math.max(96, window.innerHeight * 0.2);
            const current = headings.reduce((active, heading) => {
                const top = heading.getBoundingClientRect().top;
                return top <= markerY ? heading : active;
            }, headings[0]);
            setActiveLink(current.id);
        };
        updateActiveHeading();

        let ticking = false;
        const onScroll = () => {
            if (ticking) return;
            ticking = true;
            window.requestAnimationFrame(() => {
                updateActiveHeading();
                ticking = false;
            });
        };
        window.addEventListener('scroll', onScroll, { passive: true });
        headingObserver = {
            disconnect() {
                window.removeEventListener('scroll', onScroll);
            }
        };
    }

    function renderArticle(index) {
        const entry = entries[index];
        const list = visibleEntries();
        if (!entry || !list.some((item) => item.index === index)) {
            renderEmptyArticle();
            return;
        }

        articleRoot.innerHTML = DOMPurify.sanitize(marked.parse(entry.content, { breaks: entry.session_type === 'daily', gfm: true }));
        removeDuplicateLeadHeading(entry);
        readingSections(articleRoot,entry);
        renderRatings(articleRoot,entry);
        cleanReading(articleRoot);
        articleTitle.textContent = entry.displayTitle;
        renderCitation(entry);
        renderReaderTools();
        if (originalLink) {
            var safeUrl = entry.original_url && /^https?:\/\//i.test(entry.original_url) ? entry.original_url : '';
            originalLink.hidden = !safeUrl;
            originalLink.href = safeUrl || '#';
            originalLink.textContent = entry.reading ? '查看原文 ↗' : entry.original_label ? `打开${entry.original_label}` : '原文链接';
        }
        if (obsidianButton) {
            obsidianButton.hidden = false;
            obsidianButton.disabled = false;
        }
        if (obsidianStatus) {
            obsidianStatus.textContent = '';
        }

        if (currentMeta) {
            var posInList = list.findIndex(function (v) { return v.index === index; });
            currentMeta.textContent = `当前 ${posInList + 1}/${list.length}`;
        }

        document.title = `${pageConfig.title} - ${entry.displayTitle}`;
        syncRoute();
    }

    function setActive(index) {
        state.activeIndex = index;
        window.scrollTo({top: 0, behavior: 'instant'});
        const previous = navRoot.querySelector('.active');
        previous?.classList.remove('active');
        previous?.setAttribute('aria-current', 'false');
        const next = navRoot.querySelector(`[data-index="${index}"]`);
        next?.classList.add('active');
        next?.setAttribute('aria-current', 'true');
        renderArticle(index);
    }

    function openFromHash() {
        const hash = window.location.hash.replace('#', '');
        if (!hash) return false;
        const matchIndex = entries.findIndex((entry) => entry.hash === hash);
        if (matchIndex >= 0) {
            // A direct link takes precedence over a previous search in the same tab.
            if (!visibleEntries().some(item => item.index === matchIndex)) {
                clearFilters();
                renderFilterTabs();
                renderNav();
            }
            state.activeIndex = matchIndex;
            return true;
        }
        return false;
    }

    if (filterInput) {
        if (state.query) {
            filterInput.value = url.searchParams.get('search') || '';
        }
        var composing = false;
        var debounceTimer = null;
        filterInput.addEventListener('compositionstart', function () { composing = true; });
        filterInput.addEventListener('compositionend', function () {
            composing = false;
            handleFilterInput();
        });
        function handleFilterInput() {
            setQuery(filterInput.value);
            refreshResults();
        }
        filterInput.addEventListener('input', function () {
            if (composing) return;
            clearTimeout(debounceTimer);
            debounceTimer = setTimeout(handleFilterInput, 150);
        });
    }

    let statusTimer;
    function showStatus(message) {
        clearTimeout(statusTimer);
        obsidianStatus.textContent = message;
        statusTimer = setTimeout(() => { obsidianStatus.textContent = ''; }, 3500);
    }

    if (obsidianButton) {
        obsidianButton.addEventListener('click', async () => {
            const entry = entries[state.activeIndex];
            if (!entry) return;

            obsidianButton.disabled = true;
            showStatus('正在复制…');
            try {
                await copyText(buildObsidianMarkdown(entry));
                if (entry !== entries[state.activeIndex] || obsidianButton.hidden) return;
                showStatus('已复制，正在打开 Obsidian');
                window.location.href = buildObsidianUri(entry);
            } catch (error) {
                showStatus('复制失败，请检查剪贴板权限');
            } finally {
                obsidianButton.disabled = false;
            }
        });
    }

    navRoot.setAttribute('role', 'list');
    navRoot.setAttribute('aria-label', '记录导航列表');

    window.addEventListener('hashchange', () => {
        if (openFromHash()) {
            setActive(state.activeIndex);
            revealActive();
        } else if (unavailable()) {
            renderWithdrawal();
        }
    });

    function unavailable() {
        return /^#entry-[0-9]+$/.test(window.location.hash) && entries.some(e => e.legacy != null);
    }

    function renderWithdrawal() {
        renderEmptyArticle();
        if (currentMeta) currentMeta.textContent = `共 ${entries.length} 条`;
        navRoot.querySelector('.active')?.setAttribute('aria-current', 'false');
        navRoot.querySelector('.active')?.classList.remove('active');
        articleTitle.textContent = pageConfig.title === '日会记录' ? '当天没有日会笔记' : '这条记录已撤下';
        document.title = pageConfig.title + ' - ' + articleTitle.textContent;
        articleRoot.textContent = '请从目录里选择其他文章。';
    }

    const known = openFromHash();
    const initialVisible = visibleEntries();
    if (initialVisible.length && !initialVisible.some(function (item) { return item.index === state.activeIndex; })) {
        state.activeIndex = initialVisible[0].index;
    }
    renderFilterTabs();
    renderNav();
    if (!known && unavailable()) {
        renderWithdrawal();
    } else {
        renderArticle(state.activeIndex);
        revealActive();
    }
    if (compact.matches && !url.hash && !resetFilters.hidden) setSidebar(true);
})();
