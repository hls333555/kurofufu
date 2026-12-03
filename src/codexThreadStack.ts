import { invoke } from '@tauri-apps/api/core';
import { createCodexThreadRow, updateCodexThreadRow, type CodexThread } from './codexThreadRow';
import { getActiveLocale, t } from './i18n';

export class CodexThreadStack {
  private readonly panel: HTMLElement;
  private readonly row: HTMLButtonElement;
  private readonly toggle: HTMLButtonElement;
  private readonly count: HTMLElement;
  private readonly tooltip: HTMLElement;
  private threads: readonly CodexThread[] = [];
  private displayed: string[] = [];
  private featuredId: string | undefined;
  private expanded = false;
  private enabled = false;
  private privacy = true;
  private tooltipTimer: number | undefined;
  private boundsKey = '';
  private popupKey = 'null';
  private hoveredButton: HTMLButtonElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly onBoundsChanged: () => void,
    onLaunchError: () => void,
  ) {
    this.panel = root.querySelector('.codex-stack-panel')!;
    this.row = createCodexThreadRow(onLaunchError);
    root.querySelector('.codex-stack-latest')!.append(this.row);
    this.toggle = root.querySelector('.codex-stack-toggle')!;
    this.count = this.toggle.querySelector('span')!;
    this.tooltip = root.querySelector('.codex-stack-tooltip')!;
    this.toggle.addEventListener('click', () => this.setExpanded(!this.expanded));
    const label = this.row.querySelector<HTMLElement>('.codex-stack-title')!;
    this.row.addEventListener('pointerenter', () => this.showTitle(label, 380));
    this.row.addEventListener('pointerleave', () => this.hideTitle());
    this.row.addEventListener('focus', () => this.showTitle(label, 0));
    this.row.addEventListener('blur', () => this.hideTitle());
    this.row.addEventListener('click', () => this.hideTitle());
    document.addEventListener('pointerdown', (event) => {
      if (this.expanded && !this.root.contains(event.target as Node)) this.setExpanded(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!this.tooltip.hidden) this.hideTitle();
      else if (this.expanded) {
        this.setExpanded(false);
        this.toggle.focus();
      }
    });
    new ResizeObserver(() => this.syncBounds()).observe(this.panel);
    window.addEventListener('resize', () => this.syncBounds());
  }

  public configure(enabled: boolean, privacy: boolean): void {
    this.enabled = enabled;
    this.privacy = privacy;
    this.render();
  }

  public receive(threads: readonly CodexThread[]): void {
    const previousStatuses = new Map(this.threads.map(({ id, status }) => [id, status]));
    const changed = threads.filter(({ id, status }) => status !== 'unread' && previousStatuses.get(id) !== status);
    const failed = changed.find(({ status }) => status === 'failed');
    const completed = this.threads.length ? changed.find(({ status }) => status === 'completed') : undefined;
    const featured = failed ?? completed ?? changed[0];
    if (featured) this.featuredId = featured.id;
    else if (!threads.some(({ id, status }) => id === this.featuredId && status !== 'unread')) this.featuredId = undefined;
    this.threads = threads;
    this.render();
  }

  public bounds(): DOMRect | null {
    return this.root.hidden ? null : this.panel.getBoundingClientRect();
  }

  public updateHover(point?: [number, number]): void {
    if (!point && !this.hoveredButton) return;
    const target = point && !this.root.hidden ? document.elementFromPoint(
      point[0] * window.innerWidth, point[1] * window.innerHeight,
    ) : null;
    const button = this.row.contains(target) ? this.row : this.toggle.contains(target) ? this.toggle : null;
    if (button === this.hoveredButton) return;
    this.panel.dataset.nativeHover = '';
    if (this.hoveredButton) {
      delete this.hoveredButton.dataset.headerHover;
      delete this.hoveredButton.dataset.pointerActivated;
    }
    this.hoveredButton = button;
    if (button) button.dataset.headerHover = '';
    if (button === this.row) this.showTitle(this.row.querySelector<HTMLElement>('.codex-stack-title')!, 380);
    else this.hideTitle();
  }

  private syncBounds(): void {
    const rect = this.bounds();
    const bounds = rect ? [
      rect.left / window.innerWidth, rect.top / window.innerHeight,
      rect.right / window.innerWidth, rect.bottom / window.innerHeight,
    ] : null;
    const key = JSON.stringify(bounds);
    if (key === this.boundsKey) return;
    this.boundsKey = key;
    void invoke('set_codex_stack_bounds', { bounds }).catch(() => {});
    this.onBoundsChanged();
  }

  public setExpanded(expanded: boolean): void {
    this.expanded = expanded;
    this.hideTitle();
    this.render();
  }

  private hideTitle(): void {
    window.clearTimeout(this.tooltipTimer);
    this.tooltip.hidden = true;
  }

  private showTitle(label: HTMLElement, delay: number): void {
    this.hideTitle();
    if (this.expanded || label.scrollWidth <= label.clientWidth + 1) return;
    this.tooltipTimer = window.setTimeout(() => {
      this.tooltip.textContent = label.textContent;
      this.tooltip.hidden = false;
    }, delay);
  }

  private render(): void {
    const active = this.enabled && !this.privacy ? this.threads : [];
    if (active.length < 2) this.expanded = false;
    this.root.hidden = !active.length;
    if (this.root.hidden) {
      this.updateHover();
      this.hideTitle();
    }
    this.root.dataset.expanded = String(this.expanded);
    this.root.dataset.depth = String(Math.min(active.length, 3));
    this.toggle.hidden = active.length < 2;
    this.toggle.setAttribute('aria-expanded', String(this.expanded));
    this.toggle.setAttribute('aria-label', t(this.expanded ? 'companion.threads_collapse' : 'companion.threads_expand'));
    this.count.textContent = String(active.length);

    const threads = new Map(active.map((thread) => [thread.id, thread]));
    const previous = new Set(this.displayed);
    // Swap the featured session with the old header, keeping other open rows steady.
    const ids = this.expanded
      ? [...this.displayed.filter((id) => threads.has(id)), ...active.filter(({ id }) => !previous.has(id)).map(({ id }) => id)]
      : active.map(({ id }) => id);
    const featured = this.featuredId === undefined ? undefined : threads.get(this.featuredId);
    const preferred = featured?.status === 'failed' || featured?.status === 'completed'
      ? featured : active.find(({ status }) => status === 'failed') ?? featured;
    const featuredIndex = preferred
      ? ids.indexOf(preferred.id)
      : ids.findIndex(id => threads.get(id)!.status !== 'unread');
    if (featuredIndex > 0) [ids[0], ids[featuredIndex]] = [ids[featuredIndex], ids[0]];
    if (ids.length) {
      if (this.row.dataset.id !== ids[0]) this.hideTitle();
      updateCodexThreadRow(this.row, threads.get(ids[0])!);
    }
    this.displayed = ids;
    this.syncBounds();

    const content = this.expanded ? {
      threads: ids.slice(1).map(id => threads.get(id)!),
      language: getActiveLocale(),
    } : null;
    const key = JSON.stringify(content);
    if (key !== this.popupKey) {
      this.popupKey = key;
      void invoke('set_codex_popup', { content }).catch(() => {
        if (this.popupKey === key && this.expanded) this.setExpanded(false);
      });
    }
  }
}
