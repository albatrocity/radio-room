/** Permalink slug for a room-export section heading. */
export function exportHeadingSlug(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
}

/** An h2 with an id, linked to itself so the heading is a permalink. */
export function exportH2(title: string): string {
  const id = exportHeadingSlug(title)
  return `<h2 id="${id}"><a href="#${id}">${escapeHtml(title)}</a></h2>`
}
