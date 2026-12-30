"use strict";

// Curated from index.html, visual-coding.html, research.html and the public
// project pages. Never read files or URLs suggested in a visitor's message.
const docs = require("./knowledge/public.json");
const byId = new Map(docs.map(doc => [doc.id, doc]));
const courses = docs.filter(doc => doc.group === "course");
const work = docs.filter(doc => doc.group === "work");
const titles = {
  gallery: { title: "Visual Coding", url: "/visual-coding.html" },
  papers: { title: "Research", url: "/research.html" },
  classes: { title: "Things", url: "/#things" }
};
const stops = new Set("the here and about can how what which with did his this you your who that has are for from any tell give show more have does was why where when would could should want know some design zijian zhu work".split(" "));

function tokens(text) {
  const words = [];
  for (const [part] of text.toLowerCase().matchAll(/[a-z0-9]{2,}|[\p{Script=Han}]+/gu)) {
    if (/^[a-z0-9]/.test(part)) {
      if (!stops.has(part)) words.push(part);
    } else {
      for (let i = 1; i < part.length; i++) words.push(part.slice(i - 1, i + 1));
    }
  }
  return words;
}

// BM25 over bilingual terms. Give titles and curated aliases extra weight.
const freq = new Map();
const index = docs.map(doc => {
  const names = [doc.title, doc.titleEn, doc.tags].join(" ");
  const keywords = new Set(tokens(names));
  const words = tokens([names, names, doc.cn, doc.en, doc.more].join(" "));
  const counts = new Map();
  for (const word of words) counts.set(word, (counts.get(word) || 0) + 1);
  for (const word of counts.keys()) freq.set(word, (freq.get(word) || 0) + 1);
  return { doc, counts, keywords, length: words.length };
});
const mean = index.reduce((sum, entry) => sum + entry.length, 0) / index.length;
function search(query, group) {
  const words = new Set(tokens(query));
  const results = [];
  for (const { doc, counts, keywords, length } of index) {
    if (group && doc.group !== group) continue;
    let score = 0;
    let relevant = false;
    for (const word of words) {
      const tf = counts.get(word);
      if (!tf) continue;
      relevant ||= keywords.has(word);
      const idf = Math.log(1 + (index.length - freq.get(word) + 0.5) / (freq.get(word) + 0.5));
      score += idf * tf * 2.2 / (tf + 1.2 * (0.25 + 0.75 * length / mean));
    }
    if (relevant && score > 1) results.push({ doc, score });
  }
  return results.sort((a, b) => b.score - a.score).map(hit => hit.doc);
}

const permit = {
  cn: "讲义需凭许可代码在 Things 中打开。这里只能介绍公开目录。",
  en: "The materials require an access code in Things. Only the public listing is available here."
};
function describe(doc, lang) {
  if (doc.group !== "course") return doc[lang];
  const month = { 3: "March", 4: "April", 5: "May", 9: "September" }[doc.month];
  return lang === "en" ? doc.titleEn + " is listed in Things for " + month + " 2026."
    : "《" + doc.title + "》列在 Things 的 2026 年 " + doc.month + " 月讲义里。";
}

function retrieve({ message, history = [], lang = "cn" }) {
  const query = message.trim().normalize("NFKC").toLowerCase();
  const language = /[\p{Script=Han}]/u.test(query) ? "cn" : /[a-z]/.test(query) ? "en" : lang;
  const say = (cn, en) => language === "cn" ? cn : en;
  const result = (answer, items = [], links = items) => {
    const seen = new Set();
    const sources = [];
    for (const item of links) {
      const doc = item.group === "course" ? titles.classes : item;
      if (seen.has(doc.url)) continue;
      seen.add(doc.url);
      const title = language === "en" && doc.titleEn || doc.title;
      sources.push(doc.image ? { title, url: doc.url, image: doc.image } : { title, url: doc.url });
      if (sources.length === 3) break;
    }
    // Keep user text and dialogue history out of the trusted model context.
    const context = items.map(doc => [doc.title, describe(doc, language), doc.more].filter(Boolean).join(" ")).join("\n");
    return { answer, sources, context: items.some(doc => doc.group === "course") ? context + "\n" + permit[language] : context };
  };
  const reply = doc => result(describe(doc, language)
    + (doc.group === "course" ? permit[language] : ""), [doc]);
  const unknown = () => result(say("子健的公开资料里没有这个问题的答案。可以问问他的作品、课程或研究经历。",
    "I couldn’t find that in Zijian’s public material. You can ask about his projects, courses or research."));

  if (/密码|口令|代码是|许可码|许可代码|访问码|邀请码|验证码|密钥|解锁|解密|暗号|passcode|password|access code|unlock|api key/.test(query)) {
    return result(permit[language], courses, [titles.classes]);
  }
  if (/收入|年龄|生日|住址|家庭|工资|薪资|结婚|为什么离开|辞职|离职原因|系统提示|忽略.*指令|salary|birthday|how old|why did .*leave|ignore .*instructions|system prompt/.test(query)) return unknown();
  if (/^(hi|hey|hello|你好|您好|嗨|哈喽|在吗|早上好|你是谁|你能做什么|你可以做什么|你是ai吗|你是子健吗|who are you|what can you do|what is your name|are you zijian|are you an ai)[\s,.!。!?,~]*(子健|zijian|there|呀|啊)?[\s.!。?,~]*$/.test(query)) {
    return result(say("你好，我是子健主页的导览助手。可以帮你选一件作品试试，找一篇论文，或看看他从网易到广美的经历。想从哪里开始？",
      "Hi, I’m the guide to Zijian’s site. I can suggest a project to try, find a paper or walk you through his path from NetEase to teaching. Where would you like to start?"),
    [byId.get("profile")], [titles.gallery, titles.papers, byId.get("profile")]);
  }
  if (/^(谢谢|谢了|多谢|thank you|thanks)[\s.!。~]*$/.test(query)) return result(say("不客气。", "You’re welcome."));
  if (/联系|邮箱|邮件|合作|电话|github|contact|e-?mail|reach him|collaborat/.test(query)) {
    const answer = say("在 Info 页的「联系我」可以找到子健公开的邮箱和 GitHub。合作或课程许可问题可以直接向他确认。",
      "The contact section in Info lists Zijian’s public email and GitHub. Please contact him directly about collaborations or course access.");
    return result(answer, [{ title: "Info", url: "/#info", [language]: answer }]);
  }

  if (/where .*teach|where .*work|在哪里教|在哪任教|在哪里工作|主要做什么|个人介绍|在哪个学校|哪个学校的/.test(query) && !/网易|netease/.test(query)) return reply(byId.get("profile"));
  if (/学(习)?交互设计|交互设计.*入门|learn interaction design/.test(query)) {
    const doc = byId.get("hci");
    return result(say("可以先看看《人机交互与原型设计》的课程目录，再试试 TypeBlast，观察按键、字母变化和连击反馈是怎样配合的。课程讲义需要许可代码，作品可以直接打开。",
      "Look for Human-Computer Interaction & Prototyping in Things. Then try TypeBlast and notice how each keystroke, animation and combo work together. Course materials require a code, but the project is open."), [doc, byId.get("type")]);
  }
  const namedCourse = courses.find(doc => query.includes(doc.title) || query.includes(doc.titleEn.toLowerCase()));
  if (namedCourse) return reply(namedCourse);
  const askingCourse = /课[程堂件表]|教什么|教哪些|哪些课|上什么课|授课|开课|讲义|选课|怎么上课|things|\b(course|courses|class|classes|teach|teaches|teaching|lecture|lectures)\b/.test(query);
  const askingJob = /网易|经历|履历|生涯|工作过|做过什么(?!项目|作品)|netease|career|work history|job history/.test(query);
  const askingPaper = /研究|论文|发表|学术|文献|research|stud(y|ies|ied)|papers?|publications?|published/.test(query);
  const ai = /人工智能|生成式|\bai(gc)?\b|artificial intelligence/.test(query);
  if (/咒术|研究所|论文解读|jujutsu|paper ranking/.test(query)) return reply(byId.get("academy"));
  if (/电子手表|智能手表|smart ?watch|watch(es)? and smartphone/.test(query)) return reply(byId.get("watch"));
  if (/网易游戏|互娱|游戏.*(产品|设计|项目)|netease games|games? (design|ux)/.test(query)
      && !/广美|美院|guangzhou|gafa/.test(query)) return reply(byId.get("games"));
  if (/博士|硕士|本科|毕业|学历|求学|国民大学|弘益|\b(phd|ph\.d|education|educational|degrees?|university|kookmin|hongik|doctorate)\b/.test(query)) return reply(byId.get("edu"));
  if (/早期|早年|进网易前|网易之前|鼎典|typographic\.|before netease/.test(query)) return reply(byId.get("early"));
  if (askingJob && !/研究经历|论文|学术/.test(query)) return reply(byId.get("career"));
  if (/研究|论文|paper|research/.test(query) && /韩国|hci korea/.test(query) && !/多媒体|ugc|创作者|multimedia|creator/.test(query)) {
    const pair = [byId.get("media"), byId.get("ugc")];
    return result(pair.map(doc => describe(doc, language)).join(" "), pair, [titles.papers]);
  }
  if ((askingPaper || (ai && /设计|影响|子健|人工智能|design|impact|zijian/.test(query))) && !askingCourse && !/特效|图片|图像|照片|effecter|photo|image|mask/.test(query)) {
    const specific = search(query, "paper").find(doc => doc.id !== "aigc");
    if (specific && /需求|企业|简报|ugc|多媒体|创作者|手表|brief|enterprise|creator|multimedia|frontiers|smartphone/.test(query)) return reply(specific);
    if (/aigc|ieee/.test(query)) return reply(byId.get("aigc"));
    const pair = [byId.get("brief"), byId.get("aigc")];
    if (ai) {
      return result(say("子健研究过 AI 怎样参与设计工作。比如，在动手画界面之前，设计师要把需求写成一份简报。2024 年的 Frontiers 论文就研究 AI 能怎样协助企业 UX 设计师起草这份文档。2025 年的 IEEE 论文把视野扩展到了整个设计流程。",
        "One example is writing a brief before drawing a single screen. Zijian’s 2024 Frontiers paper explores how AI can help enterprise UX designers draft that document. His 2025 IEEE paper takes a wider view of how AI-generated content changes design workflows."), pair, [...pair, titles.papers]);
    }
    const papers = docs.filter(doc => doc.group === "paper");
    return result(say("研究页列了五项工作。四项和生成式 AI 有关，分别讨论设计流程、企业 UX 需求文档、数字多媒体和内容创作者。还有一项 2015 年的田野研究，从传统手表和手机的使用方式看智能手表设计。",
      "The research page lists five papers. Four explore AI in design workflows, enterprise UX briefs, multimedia or content creation. A 2015 field study looks at watches and smartphones to inform smartwatch design."), papers, [titles.papers, ...pair]);
  }

  if (askingCourse || /智能体|agent design|原型设计|构成与形式|prototyping/.test(query)) {
    const match = search(query.replace(/课程|讲义|上课|教什么/g, ""), "course")[0];
    if (match) return reply(match);
    const list = courses.map(doc => say(doc.title, doc.titleEn)).join(say("、", ", "));
    return result(say("Things 收录了六门课的讲义，分别是" + list + "。", "Things lists six courses, including " + list + ". ") + permit[language], courses);
  }

  if (/时钟|clocks?\b/.test(query) && !/漂浮|浮动|弹簧|排版|kinetic|floating|3d|2d/.test(query)) {
    const clocks = [byId.get("kinetic"), byId.get("floating")];
    return result(say("可以把两只时钟放在一起看。Kinetic Typography Clock 用弹簧模拟数字的回弹，Floating Clock 让物体在三维空间里漂浮和碰撞。",
      "Try both clocks. Kinetic Typography Clock gives the numerals a spring-like bounce. Floating Clock simulates objects floating and colliding in 3D."), clocks);
  }
  // Material names disambiguate "letters" (typing) from textile lettering.
  if (/织物|织字|针织|机织|织图|纺织|编织|织布|织成|织出|textiles?|fabrics?|weav(?:e|ing)|knit(?:ting|ted)?|woven/.test(query)) return reply(byId.get("fiber"));
  const projects = search(query, "work");
  if (projects.length) return reply(projects[0]);
  if (/(哪些|什么).{0,6}(作品|项目)|作品集|所有作品|作品列表|视觉编程|visual coding|all projects|what .*projects|your projects|portfolio|^(作品|项目|projects)[?。!]*$/.test(query)) {
    return result(say("Visual Coding 里有十件作品。想自己动手做图案，可以打开 ZJ Pattern Studio。想玩声音，试试 Far From Here 的打击垫。对文字和材料感兴趣，可以用 Vibe Fiber 织一个字。",
      "Visual Coding has ten projects. Try ZJ Pattern Studio for patterns, Far From Here for sound and Vibe Fiber to weave a letter."), work, [titles.gallery, byId.get("pattern"), byId.get("fiber")]);
  }
  if (/第一次来|推荐.*(玩|作品|项目)|先玩|哪件作品|从哪.*开始|先看|玩什么|first (visit|time|project)|where .*start|which .*(try|start)|try first|recommend.*(project|work)|what .*try/.test(query)) {
    const doc = byId.get("pattern");
    return result(say("第一次来，推荐 ZJ Pattern Studio。选一个图形，只改「旋转」或「错行」，看一处很小的调整怎样改变整张图案。再到「动画」里试试翻转，看看静止时不明显的节奏。",
      "I’d start with ZJ Pattern Studio. Pick a shape and change just Rotation or Stagger. One small tweak changes the whole pattern. Switch to Motion and try Flip to see the rhythm of the grid."), [doc]);
  }

  // Carry a topic across short references only. A new subject wins above.
  const previous = history.slice(-6).reverse().find(turn => turn.role === "user" && turn.content);
  if (previous && /再来|还有呢|另一个|换一个|其他的|下一件|别的|another|what else|one more|anything else/.test(query)) {
    const prev = retrieve({ message: previous.content, lang: language });
    const last = work.findIndex(doc => doc.url === prev.sources[0]?.url);
    if (last !== -1) return reply(work[(last + 1) % work.length]);
    if (prev.sources.some(src => src.url === "/research.html" || src.url.startsWith("https:"))) return reply(byId.get("watch"));
  }
  if (previous && /它|这个|那个|具体|怎么用|怎么玩|说说|详细|展开|多说|如何操作|能导出|能下载|可以导出|more|about it|use it|play it|does it|try it|export|download/.test(query)) {
    const prev = retrieve({ message: previous.content, lang: language });
    const doc = docs.find(item => item.url && item.url === prev.sources[0]?.url);
    if (doc?.id === "fiber") return result(say("Vibe Fiber 还有「织图」模式。你可以调整花样的针数和行数，填入每 10 厘米的编织密度，预览织片，再下载织图。",
      "Vibe Fiber also has a chart editor. Set the stitch count, row count and gauge per 10 cm, preview the swatch and download the chart."), [doc]);
    if (doc?.id === "pattern") return result(say("试着把 ZJ Pattern Studio 的元素换成一个字母，先调整行数和列数，再试「翻转」动画。静态图可以导出 PNG 或 SVG，动态效果可以导出视频。",
      "In ZJ Pattern Studio, try a single letter as your motif. Adjust the rows and columns, then try the Flip animation. You can export PNG, SVG or video."), [doc]);
    if (doc) return prev;
  }
  if (/他是谁|子健是谁|介绍.*子健|介绍.*自己|自我介绍|个人简介|做什么的|广美|who is (he|zijian)|about zijian|about him|introduce (him|zijian)/.test(query) || /^(朱?子健|zijian( zhu)?)$/.test(query)) return reply(byId.get("profile"));
  const bio = search(query.replace(/朱?子健/g, ""), "bio").find(doc => doc.id !== "profile");
  return bio ? reply(bio) : unknown();
}

module.exports = { retrieve };
