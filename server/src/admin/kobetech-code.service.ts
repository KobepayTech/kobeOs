import { Injectable, ServiceUnavailableException } from '@nestjs/common';

const repository = 'https://api.github.com/repos/KobepayTech/kobeOs';

type ActivityItem = { title: string; url: string; detail: string };
type CodeActivity = { pulls: ActivityItem[]; builds: ActivityItem[]; releases: ActivityItem[] };

@Injectable()
export class KobetechCodeService {
  private cached?: { value: CodeActivity; expires: number };
  private pending?: Promise<CodeActivity>;

  getActivity() {
    if (this.cached && this.cached.expires > Date.now()) return this.cached.value;
    this.pending ??= this.load().finally(() => { this.pending = undefined; });
    return this.pending;
  }

  private async read<T>(path: string): Promise<T> {
    try {
      const response = await fetch(repository + path, {
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Kobetech-Admin' },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error('GitHub returned ' + response.status);
      return await response.json() as T;
    } catch {
      throw new ServiceUnavailableException('GitHub activity is temporarily unavailable.');
    }
  }

  private async load() {
    const [pulls, builds, releases] = await Promise.all([
      this.read<{ title: string; html_url: string; number: number }[]>('/pulls?state=open&per_page=8'),
      this.read<{ workflow_runs: { name: string; html_url: string; conclusion?: string; status: string; head_branch: string }[] }>('/actions/runs?per_page=8'),
      this.read<{ name?: string; tag_name: string; html_url: string; published_at: string }[]>('/releases?per_page=8'),
    ]);
    const value = {
      pulls: pulls.map(item => ({ title: item.title, url: item.html_url, detail: '#' + item.number })),
      builds: builds.workflow_runs.map(item => ({
        title: item.name, url: item.html_url, detail: item.head_branch + ' · ' + (item.conclusion ?? item.status),
      })),
      releases: releases.map(item => ({
        title: item.name || item.tag_name, url: item.html_url, detail: item.published_at?.slice(0, 10) || item.tag_name,
      })),
    };
    this.cached = { value, expires: Date.now() + 120_000 };
    return value;
  }
}
