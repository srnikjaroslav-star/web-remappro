const OWN_MENU = '.service-category-list, .services-category-menu, .stage-year-menu, [data-time-col], [data-menu-scroll]';

const canScroll = (element: HTMLElement) => {
  const overflow = getComputedStyle(element).overflowY;
  if (overflow !== 'auto' && overflow !== 'scroll' && overflow !== 'overlay') return false;
  return element.scrollHeight > element.clientHeight + 1;
};

const wheelPixels = (event: WheelEvent, element: HTMLElement) => {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * element.clientHeight;
  return event.deltaY;
};

const scrollMenu = (element: HTMLElement, event: WheelEvent) => {
  const max = element.scrollHeight - element.clientHeight;
  const next = Math.max(0, Math.min(max, element.scrollTop + wheelPixels(event, element)));
  event.preventDefault();
  if (next !== element.scrollTop) element.scrollTop = next;
};

const onWheel = (event: WheelEvent) => {
  if (event.ctrlKey || event.deltaY === 0) return;
  const target = event.target;
  if (!(target instanceof Element)) return;

  const own = target.closest(OWN_MENU);
  if (own instanceof HTMLElement && canScroll(own)) {
    scrollMenu(own, event);
    return;
  }

  const body = target.closest('.order-roletka-body');
  if (!(body instanceof HTMLElement)) return;
  if (canScroll(body)) {
    scrollMenu(body, event);
    return;
  }
  const column = body.closest('.order-services-scroll');
  if (!(column instanceof HTMLElement) || !canScroll(column)) return;
  scrollMenu(column, event);
};

export const installMenuWheelScroll = () => {
  window.addEventListener('wheel', onWheel, { capture: true, passive: false });
};
