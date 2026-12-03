// Heuristic, offline domain categorisation. No network, no page content.
// Order matters: first matching category wins.

export const CATEGORIES = [
  { id: "ai", label: "AI tools", color: "#7a5fa8" },
  { id: "dev", label: "Dev & docs", color: "#3f7d6e" },
  { id: "work", label: "Work & email", color: "#5b7fa6" },
  { id: "learn", label: "Learning", color: "#b08a2e" },
  { id: "social", label: "Social", color: "#a33b2b" },
  { id: "video", label: "Video & streaming", color: "#c0612f" },
  { id: "audio", label: "Music & audio", color: "#8f5a7e" },
  { id: "news", label: "News & reading", color: "#6d6a4f" },
  { id: "shop", label: "Shopping", color: "#a06a45" },
  { id: "search", label: "Search", color: "#7d8a96" },
  { id: "games", label: "Games", color: "#4d8a4f" },
  { id: "other", label: "Other", color: "#948b7a" }
];

const RULES = {
  ai: [
    "chatgpt.com", "openai.com", "claude.ai", "anthropic.com", "gemini.google.com",
    "perplexity.ai", "poe.com", "copilot.microsoft.com", "huggingface.co",
    "midjourney.com", "character.ai", "deepseek.com", "grok.com"
  ],
  dev: [
    "github.com", "gitlab.com", "bitbucket.org", "stackoverflow.com",
    "stackexchange.com", "developer.mozilla.org", "npmjs.com", "pypi.org",
    "docs.", "localhost", "vercel.com", "netlify.com", "aws.amazon.com",
    "console.cloud.google.com", "codepen.io", "replit.com", "leetcode.com",
    "geeksforgeeks.org", "w3schools.com", "kaggle.com", "dev.to",
    "hashnode.com", "readthedocs.io", "jetbrains.com", "cloudflare.com"
  ],
  work: [
    "mail.google.com", "outlook.", "slack.com", "notion.so", "notion.site",
    "docs.google.com", "drive.google.com", "sheets.google.com", "calendar.google.com",
    "zoom.us", "meet.google.com", "teams.microsoft.com", "atlassian.net",
    "jira.", "trello.com", "asana.com", "linear.app", "figma.com", "canva.com",
    "office.com", "sharepoint.com", "airtable.com", "monday.com", "miro.com",
    "linkedin.com"
  ],
  learn: [
    "coursera.org", "udemy.com", "edx.org", "khanacademy.org", "wikipedia.org",
    "brilliant.org", "duolingo.com", "scholar.google.com", "arxiv.org",
    "medium.com", "substack.com", "quora.com", "researchgate.net", "nptel.ac.in",
    "freecodecamp.org", "w3.org"
  ],
  social: [
    "facebook.com", "instagram.com", "twitter.com", "x.com", "reddit.com",
    "tiktok.com", "snapchat.com", "discord.com", "whatsapp.com", "web.whatsapp.com",
    "telegram.org", "web.telegram.org", "pinterest.com", "tumblr.com",
    "threads.net", "bsky.app", "mastodon.", "messenger.com", "t.me"
  ],
  video: [
    "youtube.com", "youtu.be", "netflix.com", "primevideo.com", "hotstar.com",
    "twitch.tv", "disneyplus.com", "hulu.com", "vimeo.com", "crunchyroll.com",
    "max.com", "hbomax.com", "jiocinema.com", "sonyliv.com", "zee5.com",
    "dailymotion.com", "bilibili.com"
  ],
  audio: [
    "spotify.com", "soundcloud.com", "music.youtube.com", "music.apple.com",
    "deezer.com", "gaana.com", "jiosaavn.com", "audible.com", "bandcamp.com"
  ],
  news: [
    "news.", "bbc.", "cnn.com", "nytimes.com", "theguardian.com", "reuters.com",
    "bloomberg.com", "techcrunch.com", "theverge.com", "wired.com", "hackernews",
    "ycombinator.com", "washingtonpost.com", "ndtv.com", "thehindu.com",
    "indiatimes.com", "hindustantimes.com", "espn.", "cricbuzz.com", "forbes.com",
    "economist.com", "ft.com", "wsj.com", "arstechnica.com", "engadget.com"
  ],
  shop: [
    "amazon.", "flipkart.com", "ebay.", "etsy.com", "aliexpress.com", "myntra.com",
    "walmart.com", "target.com", "shopify.com", "zomato.com", "swiggy.com",
    "bestbuy.com", "ikea.", "meesho.com", "nykaa.com", "bigbasket.com",
    "blinkit.com", "olx.in", "booking.com", "airbnb.", "makemytrip.com"
  ],
  search: [
    "google.com", "bing.com", "duckduckgo.com", "search.brave.com", "yahoo.com",
    "ecosia.org", "startpage.com", "kagi.com", "baidu.com", "yandex."
  ],
  games: [
    "steampowered.com", "store.steampowered.com", "epicgames.com", "roblox.com",
    "chess.com", "lichess.org", "itch.io", "miniclip.com", "poki.com", "twitch.tv/directory",
    "ign.com", "gamespot.com", "ea.com", "riotgames.com", "xbox.com", "playstation.com"
  ]
};

// More specific hosts that would otherwise be shadowed (e.g. music.youtube.com).
const OVERRIDES = [
  ["music.youtube.com", "audio"],
  ["docs.google.com", "work"],
  ["drive.google.com", "work"],
  ["mail.google.com", "work"],
  ["calendar.google.com", "work"],
  ["meet.google.com", "work"],
  ["gemini.google.com", "ai"],
  ["scholar.google.com", "learn"],
  ["console.cloud.google.com", "dev"]
];

const cache = new Map();

/** Loopback / private-network hosts: the user's own dev servers and routers. */
export function isLocalHost(rawDomain) {
  const d = String(rawDomain || "").toLowerCase();
  return (
    d === "localhost" ||
    d.endsWith(".localhost") ||
    d.endsWith(".local") ||
    d === "0.0.0.0" ||
    d === "[::1]" ||
    /^127\./.test(d) ||
    /^10\./.test(d) ||
    /^192\.168\./.test(d) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(d)
  );
}

function matches(domain, needle) {
  if (needle.endsWith(".") || needle.startsWith(".")) {
    return domain.startsWith(needle) || domain.includes(`.${needle}`) || domain.includes(needle);
  }
  return domain === needle || domain.endsWith(`.${needle}`);
}

export function categorize(rawDomain) {
  const domain = String(rawDomain || "").toLowerCase().replace(/^www\./, "");
  if (cache.has(domain)) return cache.get(domain);

  let result = "other";
  if (isLocalHost(domain)) {
    cache.set(domain, "dev");
    return "dev";
  }
  for (const [host, category] of OVERRIDES) {
    if (domain === host || domain.endsWith(`.${host}`)) {
      result = category;
      cache.set(domain, result);
      return result;
    }
  }
  outer: for (const { id } of CATEGORIES) {
    for (const needle of RULES[id] || []) {
      if (matches(domain, needle)) {
        result = id;
        break outer;
      }
    }
  }
  cache.set(domain, result);
  return result;
}

export function categoryMeta(id) {
  return CATEGORIES.find((entry) => entry.id === id) || CATEGORIES[CATEGORIES.length - 1];
}

// Domains where one visit routinely means a long uninterrupted stay
// (streaming, calls, docs). Used to widen dwell caps when only history exists.
const LONG_STAY = new Set(["video", "audio", "games"]);

export function isLongStayDomain(domain) {
  return LONG_STAY.has(categorize(domain));
}
