// Native windows and floating panels share the same fade timings.
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const easing = 'cubic-bezier(.3,.2,.7,.8)';

export function fadeOpacity(
  el: HTMLElement, enter: boolean, from: string, delay = 0,
  zoom?: { from: string; to: string },
): Animation | undefined {
  // A native show can reach the list before visibilitychange. Queue its
  // entrance for the first paint. Never wait on a hidden window to exit.
  if (reduced.matches || !el.animate || (document.hidden && !(enter && el === document.body))) return;
  const to = enter ? '1' : '0';
  // Each property has its own offsets, but shares one clock and finish event.
  // Hold the starting scale on entry and the starting opacity on exit.
  const frames = zoom ? [
    { offset: 0, opacity: from, transform: zoom.from, easing },
    { offset: .15, ...(enter ? { transform: zoom.from } : { opacity: from }), easing },
    { offset: .85, ...(enter ? { opacity: to } : { transform: zoom.to }) },
    { offset: 1, opacity: to, transform: zoom.to },
  ] : { opacity: [from, to] };
  return el.animate(frames, {
    duration: enter ? 160 : 120,
    easing: zoom ? 'linear' : easing,
    delay: enter ? delay : 0,
    fill: 'both',
  });
}

const pending = new WeakMap<HTMLElement, { visible: boolean; animation: Animation }>();

export function setPanelVisible(el: HTMLElement, visible: boolean, options: {
  useClass?: boolean; immediate?: boolean; delay?: number; onHidden?: () => void;
} = {}): void {
  const current = pending.get(el);
  const hidden = options.useClass ? el.classList.contains('hidden') : el.hidden;
  if (current ? current.visible === visible && !options.immediate : visible === !hidden) return;
  const from = hidden ? '0' : getComputedStyle(el).opacity;
  current?.animation.cancel();
  pending.delete(el);
  const setHidden = (value: boolean) => {
    if (options.useClass) el.classList.toggle('hidden', value);
    else el.hidden = value;
  };
  if (visible) setHidden(false);
  const animation = options.immediate ? undefined : fadeOpacity(el, visible, from, options.delay);
  const finish = () => {
    el.inert = false;
    if (!visible) {
      setHidden(true);
      options.onHidden?.();
    }
  };
  if (!animation) return finish();
  el.inert = !visible || Boolean(options.delay);
  pending.set(el, { visible, animation });
  animation.onfinish = () => {
    if (pending.get(el)?.animation !== animation) return;
    pending.delete(el);
    animation.cancel();
    finish();
  };
}
