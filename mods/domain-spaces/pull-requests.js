const REFRESH = 60000;

export class PullRequests {
  constructor(exec) {
    this.exec = exec;
    this.cache = new Map();
  }

  key(g) { return JSON.stringify([g.repo, g.branch]); }

  get(g) { return g?.linked ? this.cache.get(this.key(g))?.value ?? null : null; }

  async refresh(g, place, now = Date.now()) {
    if (!g?.linked || !g.branch || g.branch === "(detached)") return;
    const key = this.key(g), previous = this.cache.get(key);
    if (previous && (previous.pending || now - previous.at < REFRESH)) return previous.pending;
    const entry = { at: now, value: previous?.value ?? null };
    this.cache.set(key, entry);
    entry.pending = Promise.resolve().then(async () => {
      try {
        const result = await this.exec("gh", ["pr", "list", "--state", "open", `--head=${g.branch}`, "--limit", "1", "--json", "number,url,title,isDraft"], { ...place, timeout: 8000 });
        if (result.code !== 0) return;
        const pr = JSON.parse(result.stdout)[0];
        if (!pr) { entry.value = null; return; }
        const match = typeof pr.url === "string" && pr.url.match(/^https:\/\/[a-z0-9.-]+(?::\d+)?\/[^/\s?#\\]+\/[^/\s?#\\]+\/pull\/([1-9]\d*)\/?$/i);
        if (!Number.isSafeInteger(pr.number) || !match || Number(match[1]) !== pr.number) { entry.value = null; return; }
        entry.value = { number: pr.number, url: pr.url, title: typeof pr.title === "string" ? pr.title.slice(0, 400) : "", draft: pr.isDraft === true };
      } catch {
        // Keep the last successful result when gh is unavailable or offline.
      } finally { entry.pending = null; }
    });
    return entry.pending;
  }
}
