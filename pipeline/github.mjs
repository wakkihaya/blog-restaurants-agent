// Open a draft PR from a serverless function (no git, no writable checkout).
// Token: fine-grained PAT scoped to this repo with Contents: read/write and Pull requests: read/write.

const API = 'https://api.github.com';
export const BRANCH_PREFIX = 'pipeline/';

export const branchFor = (topic) => `${BRANCH_PREFIX}${topic.district}--${topic.scenario}`;

export function topicKeyFromBranch(ref) {
  if (!ref?.startsWith(BRANCH_PREFIX)) return null;
  const [district, scenario] = ref.slice(BRANCH_PREFIX.length).split('--');
  return district && scenario ? `${district}:${scenario}` : null;
}

export class GitHubError extends Error {
  constructor(message, status) { super(message); this.name = 'GitHubError'; this.status = status; }
}

export function createGitHub({ token, repo, fetchImpl = fetch }) {
  if (!token) throw new GitHubError('GITHUB_TOKEN is not set', 0);
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo ?? '')) throw new GitHubError(`invalid repo "${repo}" (expected owner/name)`, 0);

  async function gh(path, { method = 'GET', body } = {}) {
    const res = await fetchImpl(`${API}/repos/${repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'Content-Type': 'application/json', 'User-Agent': 'corner-table-pipeline' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    if (!res.ok) throw new GitHubError(`GitHub ${method} ${path} -> ${res.status}: ${text.slice(0, 200)}`, res.status);
    return text ? JSON.parse(text) : null;
  }

  return {
    // Topics already waiting for review, so the next run doesn't draft them twice.
    async openDraftTopicKeys() {
      const pulls = await gh('/pulls?state=open&per_page=100');
      return new Set(pulls.map((p) => topicKeyFromBranch(p.head?.ref)).filter(Boolean));
    },

    async openDraftPr({ topic, article, base = 'main' }) {
      const branch = branchFor(topic);
      const path = `content/drafts/${article.slug}.json`;
      const baseRef = await gh(`/git/ref/heads/${encodeURIComponent(base)}`);
      await gh('/git/refs', { method: 'POST', body: { ref: `refs/heads/${branch}`, sha: baseRef.object.sha } });
      await gh(`/contents/${path}`, {
        method: 'PUT',
        body: {
          message: `content: draft "${article.title}"`,
          content: Buffer.from(`${JSON.stringify(article, null, 2)}\n`, 'utf8').toString('base64'),
          branch,
        },
      });
      const pr = await gh('/pulls', {
        method: 'POST',
        body: {
          title: `content: draft — ${article.title}`,
          head: branch,
          base,
          body: [
            `Automated draft from the weekly pipeline (${topic.district} × ${topic.scenario}).`,
            '',
            '**Before merging**',
            '- [ ] Check ratings, hours and prices against Google Maps',
            '- [ ] Read the prose; remove anything not supported by the listing',
            `- [ ] Move \`${path}\` to \`content/articles/\``,
          ].join('\n'),
        },
      });
      return { url: pr.html_url, number: pr.number, branch, path };
    },
  };
}
