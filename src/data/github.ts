/** The private repository with content and progress. The token decides who can read it. */
export const DATA_REPO = 'zikratski/slovak-trainer-data';
const BRANCH = 'main';
const API = `https://api.github.com/repos/${DATA_REPO}`;

export type GitHubErrorKind = 'offline' | 'token' | 'access' | 'limit' | 'conflict' | 'server';

/** The message never contains request headers, so the token cannot leak through it. */
export class GitHubError extends Error {
  constructor(
    readonly kind: GitHubErrorKind,
    readonly status = 0,
  ) {
    super(`GitHub: ${kind}${status ? ` (${status})` : ''}`);
  }
}

export type GitHub = {
  /** SHA of the newest commit, so that one sync reads one consistent version. */
  head(): Promise<string>;
  /** Text of a file, or undefined when it does not exist. */
  read(path: string, ref?: string): Promise<string | undefined>;
  /** Blob SHA of a file, or undefined when it does not exist. */
  sha(path: string): Promise<string | undefined>;
  list(directory: string, ref?: string): Promise<{ path: string; sha: string }[]>;
  /** Paths of all files below a directory. */
  tree(directory: string, ref: string): Promise<string[]>;
  /** Creates a file, or replaces the version with the given SHA. Returns the new blob SHA. */
  write(path: string, text: string, message: string, sha?: string): Promise<string>;
};

export function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000)
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/');

function errorFor(response: Response): GitHubError {
  const { status, headers } = response;
  if (status === 401) return new GitHubError('token', status);
  if (status === 429 || headers.get('retry-after') || headers.get('x-ratelimit-remaining') === '0')
    return new GitHubError('limit', status);
  if (status === 403 || status === 404) return new GitHubError('access', status);
  if (status === 409 || status === 422) return new GitHubError('conflict', status);
  return new GitHubError('server', status);
}

export function connectGitHub(token: string, fetcher: typeof fetch = fetch.bind(globalThis)): GitHub {
  async function request(path: string, accept: string, init: RequestInit = {}): Promise<Response> {
    let response: Response;
    try {
      response = await fetcher(`${API}/${path}`, {
        ...init,
        cache: 'no-store',
        headers: {
          Accept: `application/vnd.github.${accept}`,
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
        },
      });
    } catch {
      throw new GitHubError('offline');
    }
    if (!response.ok) throw errorFor(response);
    return response;
  }
  const contents = (path: string, ref?: string) =>
    `contents/${encodePath(path)}${ref ? `?ref=${ref}` : ''}`;
  /** A missing file and a token without access look the same; head() has ruled out the latter. */
  const orMissing = <T,>(promise: Promise<T>) =>
    promise.catch((cause: unknown) => {
      if (cause instanceof GitHubError && cause.status === 404) return undefined;
      throw cause;
    });

  return {
    head: async () => (await request(`commits/${BRANCH}`, 'sha')).text(),
    read: (path, ref) => orMissing(request(contents(path, ref), 'raw+json').then((r) => r.text())),
    sha: (path) =>
      orMissing(
        request(contents(path), 'object+json').then(
          async (response) => ((await response.json()) as { sha: string }).sha,
        ),
      ),
    async list(directory, ref) {
      const response = await orMissing(request(contents(directory, ref), 'json'));
      if (!response) return [];
      const entries = (await response.json()) as { type: string; path: string; sha: string }[];
      return entries.filter((e) => e.type === 'file').map(({ path, sha }) => ({ path, sha }));
    },
    async tree(directory, ref) {
      const response = await request(`git/trees/${ref}?recursive=1`, 'json');
      const { tree } = (await response.json()) as { tree: { type: string; path: string }[] };
      return tree
        .filter((entry) => entry.type === 'blob' && entry.path.startsWith(`${directory}/`))
        .map((entry) => entry.path);
    },
    async write(path, text, message, sha) {
      const response = await request(contents(path), 'json', {
        method: 'PUT',
        body: JSON.stringify({
          message,
          content: toBase64(text),
          branch: BRANCH,
          ...(sha && { sha }),
        }),
      });
      return ((await response.json()) as { content: { sha: string } }).content.sha;
    },
  };
}
