// The git work of a session: the commits it made and the pull requests it worked on.

export interface PullRequest {
  url: string;
  repo: string;
  number: number;
}

export interface GitWork {
  commits: { sha: string; subject: string; branch: string | null; time: string; folder: string; seq: number }[];
  prs: (PullRequest & { ts: string; seq: number })[];
}

// a `git commit` call that still runs
export interface GitCall {
  folder: string;
  ts: string;
  seq: number;
}

// one that finished: its commits are those made in the folder between the two times
export interface GitLookup {
  folder: string;
  from: string;
  to: string;
  seq: number;
}

// a commit in a repository's reflogs; time: seconds since 1970
export interface ReflogCommit {
  sha: string;
  time: number;
  branch: string | null;
  subject: string;
}
