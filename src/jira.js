// Thin Jira REST client. The request function is injected so tests can run without Forge.
export const ISSUE_FIELDS = ['summary', 'status', 'assignee', 'reporter', 'priority', 'duedate', 'updated', 'created', 'description', 'issuelinks', 'subtasks', 'fixVersions', 'labels', 'issuetype', 'comment', 'parent', 'project'];

const RETRYABLE = new Set([429, 502, 503, 504]);
const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createJiraClient(request, { retries = 3, sleep = defaultSleep, baseDelayMs = 500 } = {}) {
  async function call(path, init) {
    for (let attempt = 0; ; attempt += 1) {
      const res = await request(path, init);
      if (res.ok) return res.json();
      if (RETRYABLE.has(res.status) && attempt < retries) {
        // Respect Jira's Retry-After header (seconds) when it is there, otherwise back off exponentially.
        const header = typeof res.headers?.get === 'function' ? res.headers.get('Retry-After') : null;
        const seconds = Number(header);
        await sleep(Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 10) * 1000 : baseDelayMs * 2 ** attempt);
        continue;
      }
      const body = typeof res.text === 'function' ? await res.text() : '';
      const hint = res.status === 401 || res.status === 403 ? ' (you may not have permission to see this)' : res.status === 404 ? ' (not found - check the key or name)' : '';
      throw new Error('Jira request failed (' + res.status + ')' + hint + ' for ' + path + ': ' + String(body).slice(0, 200));
    }
  }
  const jqlString = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';

  return {
    getIssue(issueKey) {
      return call('/rest/api/3/issue/' + encodeURIComponent(issueKey) + '?expand=changelog&fields=' + ISSUE_FIELDS.join(','));
    },
    async searchReleaseIssues(projectKey, version, { max = 300 } = {}) {
      const jql = 'project = ' + jqlString(projectKey) + ' AND fixVersion = ' + jqlString(version) + ' ORDER BY priority DESC';
      const issues = [];
      const seen = new Set();
      let nextPageToken;
      do {
        const page = await call('/rest/api/3/search/jql', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ jql, fields: ISSUE_FIELDS, expand: 'changelog', maxResults: 100, ...(nextPageToken ? { nextPageToken } : {}) }),
        });
        for (const i of page.issues || []) if (!seen.has(i.key)) { seen.add(i.key); issues.push(i); }
        // Stop if Jira hands back the same token (defensive against an infinite loop).
        nextPageToken = page.nextPageToken && page.nextPageToken !== nextPageToken ? page.nextPageToken : undefined;
      } while (nextPageToken && issues.length < max);
      return issues.slice(0, max);
    },
    /** Full issues for a list of keys (used for sub-tasks of release issues, which usually have no fix version). */
    async getIssuesByKeys(keys, { max = 300 } = {}) {
      const list = [...new Set((keys || []).map(String))].filter((k) => /^[A-Za-z][A-Za-z0-9_]*-\d+$/.test(k)).slice(0, max);
      const out = [];
      for (let i = 0; i < list.length; i += 100) {
        const jql = 'key in (' + list.slice(i, i + 100).map(jqlString).join(', ') + ')';
        const page = await call('/rest/api/3/search/jql', {
          method: 'POST',
          headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
          body: JSON.stringify({ jql, fields: ISSUE_FIELDS, expand: 'changelog', maxResults: 100 }),
        });
        out.push(...(page.issues || []));
      }
      return out;
    },
    async listUnreleasedVersions(projectKey) {
      const versions = await call('/rest/api/3/project/' + encodeURIComponent(projectKey) + '/versions');
      return (Array.isArray(versions) ? versions : [])
        .filter((v) => !v.released && !v.archived)
        .map((v) => ({ id: v.id, name: v.name, releaseDate: v.releaseDate || null }))
        // Soonest release first; undated versions last.
        .sort((a, b) => (a.releaseDate || '9999').localeCompare(b.releaseDate || '9999') || String(a.name).localeCompare(String(b.name)));
    },
  };
}
