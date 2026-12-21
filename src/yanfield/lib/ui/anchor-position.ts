// Scroll events do not cross a shadow boundary. Listen on the actual ancestors
// so scrolling a menu's own list or a neighboring pane never moves its anchor.
export function onAnchorScroll(anchor: HTMLElement, update: () => void) {
  const controller = new AbortController()
  const options = { signal: controller.signal, passive: true }
  let node: Node | null = anchor.parentNode
  while (node) {
    if (node instanceof Element) node.addEventListener("scroll", update, options)
    node = node instanceof ShadowRoot ? node.host : node.parentNode
  }
  window.addEventListener("scroll", update, options)
  return () => controller.abort()
}

export function followMenu(anchor: HTMLElement, menu: HTMLElement, place: () => void, close: () => void) {
  const stop = onAnchorScroll(anchor, place)
  const visibility = new IntersectionObserver(([entry]) => {
    if (entry && !entry.isIntersecting) close()
  })
  visibility.observe(anchor)
  const size = new ResizeObserver(place)
  size.observe(anchor)
  size.observe(menu)
  window.addEventListener("resize", place)
  place()
  return () => {
    stop()
    visibility.disconnect()
    size.disconnect()
    window.removeEventListener("resize", place)
  }
}
