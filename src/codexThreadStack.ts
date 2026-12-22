import { invoke } from '@tauri-apps/api/core';
import { AgentQuotaBar, type AgentQuota } from './agentQuota';
import type { CompanionSettings } from './companionMenu';
import { CODEX_TITLE_HOVER_MS, createCodexThreadRow, truncatedCodexTitle, updateCodexThreadRow, type CodexThread } from './codexThreadRow';
import { getActiveLocale, t } from './i18n';
import { setPanelVisible } from './panelFade';

export class CodexThreadStack {
  private readonly quota: AgentQuotaBar;
  private readonly header: HTMLElement;
  public cableOrigin = { x: 0, y: 0 };
  private readonly banner = document.getElementById('update-toast')!;
  private readonly prompt = document.getElementById('quota-prompt')!;
  private readonly panel: HTMLElement;
  private readonly row: HTMLButtonElement;
  private readonly toggle: HTMLButtonElement;
  private readonly count = document.createTextNode('');
  private readonly tooltip: HTMLElement;
  private threads: readonly CodexThread[] = [];
  private displayed: string[] = [];
  private featuredId: string | undefined;
  private expanded = false;
  private fadingLastSession = false;
  private enabled = false;
  private privacy = true;
  private showCompactionCounts = true;
  private tooltipTimer: number | undefined;
  private headerTitle: string | null = null;
  private popupTooltipId: string | null = null;
  private boundsKey = '';
  private popupKey = 'null';
  private popupPrepared = false;
  private hoveredButton: HTMLButtonElement | null = null;

  constructor(
    private readonly root: HTMLElement,
    private readonly onBoundsChanged: () => void,
    onLaunchError: () => void,
    onQuota: (quota: AgentQuota | null) => void,
  ) {
    this.panel = root.querySelector('.codex-stack-panel')!;
    this.header = root.querySelector('.codex-stack-header')!;
    this.quota = new AgentQuotaBar(root, () => this.syncBounds(), onQuota);
    this.row = createCodexThreadRow(onLaunchError);
    root.querySelector('.codex-stack-latest')!.append(this.row);
    this.toggle = root.querySelector('.codex-stack-toggle')!;
    this.toggle.querySelector('.codex-stack-count')!.append(this.count);
    // Keep short presses visible without delaying the click or moving its target.
    let pressTimer: number | undefined;
    const clearPress = () => {
      window.clearTimeout(pressTimer);
      delete this.toggle.dataset.pressed;
    };
    this.toggle.addEventListener('pointerdown', event => {
      if (event.button !== 0) return;
      window.clearTimeout(pressTimer);
      this.toggle.dataset.pressed = '';
      pressTimer = window.setTimeout(clearPress, 85);
    });
    this.toggle.addEventListener('pointercancel', clearPress);
    this.toggle.addEventListener('pointerleave', clearPress);
    this.toggle.addEventListener('pointerenter', () => this.preparePopup());
    this.tooltip = root.querySelector('.codex-stack-tooltip')!;
    this.toggle.addEventListener('click', () => this.setExpanded(!this.expanded));
    this.row.addEventListener('pointerenter', () => this.showHeaderTitle(CODEX_TITLE_HOVER_MS));
    this.row.addEventListener('pointerleave', () => this.hideHeaderTitle());
    this.row.addEventListener('focus', () => this.showHeaderTitle(0));
    this.row.addEventListener('blur', () => this.hideHeaderTitle());
    this.row.addEventListener('click', () => this.hideTitle());
    document.addEventListener('pointerdown', (event) => {
      if (this.expanded && !this.root.contains(event.target as Node) && !this.banner.contains(event.target as Node)) this.setExpanded(false);
    });
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (!this.tooltip.hidden) this.hideTitle();
      else if (this.expanded) {
        this.setExpanded(false);
        this.toggle.focus();
      }
    });
    const observer = new ResizeObserver(() => {
      this.syncBounds();
      this.renderTitle();
    });
    observer.observe(this.banner);
    observer.observe(this.panel);
    observer.observe(this.prompt);
    window.addEventListener('resize', () => this.expanded ? this.render() : this.syncBounds());
  }

  public configure(settings: CompanionSettings, privacy: boolean, canPrompt: boolean): void {
    const prompt = Boolean(canPrompt && !privacy && settings.companionEnabled
      && (settings.companionProvider ?? 'codex') === 'codex' && settings.showAgentQuota !== false
      && !settings.allowCodexQuotaHttp && !settings.codexQuotaPromptDismissed);
    const quotaProvider = settings.companionEnabled && settings.showAgentQuota !== false
      && settings.allowCodexQuotaHttp === true && !privacy
      ? settings.companionProvider ?? 'codex' : undefined;
    this.enabled = Boolean(settings.companionEnabled) && settings.showAgentSessions !== false;
    this.privacy = privacy;
    this.showCompactionCounts = settings.showCodexCompactionCounts !== false;
    setPanelVisible(this.prompt, prompt, {
      immediate: privacy || !canPrompt,
      onHidden: () => this.render(),
    });
    this.quota.configure(quotaProvider);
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
    if (!this.prompt.hidden) return this.prompt.getBoundingClientRect();
    return this.root.hidden ? null : this.panel.getBoundingClientRect();
  }

  public updateHover(point?: [number, number]): void {
    if (!point && !this.hoveredButton) return;
    const target = point && !this.root.hidden ? document.elementFromPoint(
      point[0] * window.innerWidth, point[1] * window.innerHeight,
    ) : null;
    const overQuota = this.quota.button.contains(target);
    this.quota.hover(overQuota);
    const button = overQuota ? this.quota.button
      : this.row.contains(target) ? this.row : this.toggle.contains(target) ? this.toggle : null;
    if (button === this.hoveredButton) return;
    this.panel.dataset.nativeHover = '';
    if (this.hoveredButton) {
      delete this.hoveredButton.dataset.headerHover;
      delete this.hoveredButton.dataset.pointerActivated;
    }
    this.hoveredButton = button;
    if (button) button.dataset.headerHover = '';
    if (button === this.toggle) this.preparePopup();
    if (button === this.row) this.showHeaderTitle(CODEX_TITLE_HOVER_MS);
    else this.hideHeaderTitle();
  }

  private syncBounds(): void {
    // A quota response can change the panel without a session event, and vice versa.
    const quotaVisible = !this.quota.button.hidden && this.prompt.hidden;
    if (this.fadingLastSession && quotaVisible) {
      this.fadingLastSession = false;
      this.header.hidden = true;
      setPanelVisible(this.root, true);
    }
    const sessionVisible = !this.header.hidden;
    const hidden = !sessionVisible && !quotaVisible;
    if (!this.fadingLastSession && this.root.hidden !== hidden) {
      setPanelVisible(this.root, !hidden, { immediate: hidden });
    }
    // The expanded list is a separate native window, anchored 6px above
    // the header. Reserve its actual rows between the banner and the header.
    const banner = this.banner.offsetHeight;
    const popup = this.expanded ? Math.min(134, 2 + (this.displayed.length - 1) * 44) + 6 : 0;
    const inset = banner ? this.banner.offsetTop + banner + 9 + popup : 1;
    if (this.root.style.top !== inset + 'px') this.root.style.top = inset + 'px';
    const rect = this.bounds();
    const bannerHeight = banner ? Math.min(255, Math.ceil(rect?.bottom ?? inset - 9)) : 0;
    // Capture layout once per geometry change, never in the animation loop.
    this.cableOrigin = { x: rect ? rect.left + 22 : 0, y: rect?.bottom ?? (banner ? inset - 9 : 0) };
    const bounds = rect ? [
      rect.left / window.innerWidth, rect.top / window.innerHeight,
      rect.right / window.innerWidth, rect.bottom / window.innerHeight,
    ] : null;
    // The native window grows upward. Measure the real text wrap at this scale.
    const promptHeight = !this.prompt.hidden && rect ? Math.min(255, Math.ceil(rect.bottom)) : 0;
    const key = JSON.stringify([bounds, sessionVisible, quotaVisible, promptHeight, bannerHeight]);
    if (key === this.boundsKey) return;
    this.boundsKey = key;
    void invoke('set_codex_stack_bounds', { bounds, sessionVisible, quotaVisible, promptHeight, ...(bannerHeight ? { bannerHeight } : {}) }).catch(() => {});
    this.onBoundsChanged();
  }

  // Native mouse tracking also runs when another app is focused. Only warm
  // the empty webview once, and only when the user approaches the toggle.
  private preparePopup(): void {
    if (this.popupPrepared || this.expanded || this.toggle.hidden || this.privacy) return;
    this.popupPrepared = true;
    void invoke('prepare_codex_popup').catch(() => { this.popupPrepared = false; });
  }

  public setExpanded(expanded: boolean): void {
    if (expanded === this.expanded) return;
    this.expanded = expanded;
    this.hideTitle();
    this.render();
  }

  public popupOpening(): void {
    this.popupPrepared = true;
    if (this.expanded) this.root.dataset.rearHidden = '';
  }

  public setPopupTitle(id: string | null): void {
    this.popupTooltipId = this.expanded ? id : null;
    this.renderTitle();
  }

  private hideTitle(): void {
    this.popupTooltipId = null;
    this.hideHeaderTitle();
  }

  private hideHeaderTitle(): void {
    window.clearTimeout(this.tooltipTimer);
    this.headerTitle = null;
    this.renderTitle();
  }

  private showHeaderTitle(delay: number): void {
    this.hideHeaderTitle();
    if (!truncatedCodexTitle(this.row)) return;
    this.tooltipTimer = window.setTimeout(() => {
      this.headerTitle = truncatedCodexTitle(this.row);
      this.renderTitle();
    }, delay);
  }

  private renderTitle(): void {
    const popupId = this.popupTooltipId;
    const headerTitle = this.headerTitle && truncatedCodexTitle(this.row);
    const popupThread = !headerTitle && this.expanded && popupId && this.displayed.indexOf(popupId) > 0
      ? this.threads.find(({ id }) => id === popupId) : undefined;
    const title = this.header.hidden ? null : headerTitle || popupThread?.title;
    if (title) {
      // The shared tooltip follows its source even for identically named threads.
      const effort = headerTitle ? this.row.dataset.effort
        : popupThread?.status === 'running' ? popupThread.effort : undefined;
      if (this.tooltip.dataset.effort !== effort) {
        if (effort) this.tooltip.dataset.effort = effort;
        else delete this.tooltip.dataset.effort;
      }
      if (this.tooltip.textContent !== title) this.tooltip.textContent = title;
    }
    setPanelVisible(this.tooltip, Boolean(title), {
      immediate: this.privacy || this.header.hidden,
      onHidden: () => {
        this.tooltip.textContent = '';
        delete this.tooltip.dataset.effort;
      },
    });
  }

  private render(): void {
    const active = this.enabled && !this.privacy && this.prompt.hidden ? this.threads : [];
    if (active.length < 2) this.expanded = false;
    if (!this.expanded) delete this.root.dataset.rearHidden;
    // Keep the last title during the fade, but never fade out a live quota bar.
    this.fadingLastSession = !active.length && !this.header.hidden && this.quota.button.hidden
      && this.enabled && !this.privacy && this.prompt.hidden;
    if (this.fadingLastSession) {
      setPanelVisible(this.root, false, { onHidden: () => {
        this.fadingLastSession = false;
        this.header.hidden = true;
        this.syncBounds();
      } });
    } else {
      this.header.hidden = !active.length;
      if (active.length || (!this.quota.button.hidden && this.prompt.hidden)) setPanelVisible(this.root, true);
    }
    if (!active.length) {
      if (this.hoveredButton !== this.quota.button) this.updateHover();
      this.hideTitle();
    }
    this.root.dataset.expanded = String(this.expanded);
    this.root.dataset.depth = String(Math.min(active.length, 3));
    this.toggle.hidden = active.length < 2;
    this.toggle.setAttribute('aria-expanded', String(this.expanded));
    this.toggle.setAttribute('aria-label', t(this.expanded ? 'companion.threads_collapse' : 'companion.threads_expand'));
    const count = String(active.length);
    if (this.count.data !== count) this.count.data = count;

    const threads = new Map(active.map((thread) => [
      thread.id,
      this.showCompactionCounts ? thread : { ...thread, compactionCount: undefined },
    ]));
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
    // Only tint the layers behind the featured card. A hidden thread never
    // changes the foreground mode or lends its Fast badge to another thread.
    const behind = active.filter(t => t.id !== ids[0] && t.status === 'running');
    this.root.toggleAttribute('data-behind-ultra', behind.some(t => t.effort === 'ultra'));
    this.root.toggleAttribute('data-behind-persistent', behind.some(t => t.effort === 'persistent'));
    if (ids.length) {
      const thread = threads.get(ids[0])!;
      const titleChanged = this.row.dataset.id !== thread.id
        || this.row.hasAttribute('data-fast') !== (thread.status === 'running' && thread.fast === true)
        || this.row.querySelector('.codex-stack-title')!.textContent !== thread.title;
      updateCodexThreadRow(this.row, thread);
      this.panel.dataset.effort = this.row.dataset.effort ?? '';
      if (titleChanged) {
        const hovering = this.hoveredButton === this.row
          || (this.panel.dataset.nativeHover === undefined && this.row.matches(':hover'));
        if (hovering && !this.row.hasAttribute('data-pointer-activated')) this.showHeaderTitle(CODEX_TITLE_HOVER_MS);
        else this.hideHeaderTitle();
      }
    } else {
      delete this.panel.dataset.effort;
    }
    this.displayed = ids;
    this.renderTitle();
    this.syncBounds();

    const content = this.expanded ? {
      threads: ids.slice(1).map(id => threads.get(id)!),
      language: getActiveLocale(),
      petWidth: window.innerWidth,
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
