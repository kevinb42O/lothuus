/** Hide an imported inventory prefix without changing the stored product title. */
export function displayProductTitle(title: string) {
  return title.replace(/^\s*[KPGTHI]\d{3}(?:\s*[-–—:]\s*|\s+)(?=\S)/i, '');
}

/** Leave model numbers and sets intact, even in compact views. */
export function shortProductTitle(title: string) {
  return displayProductTitle(title).trim().replace(/^Vintage\s+/i, '');
}

/** Uploaded filenames and database identifiers do not describe an object. */
export function photoDescription(alt: string, title: string, index: number, count: number) {
  const text = alt.trim();
  const technical = /^(?:(?:productfoto|foto|img|dsc|image)[\s_-]*)?\d+(?:\.\w+)?$/i.test(text)
    || /[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}/i.test(text)
    || /\.(?:jpe?g|webp|png|avif|heic)$/i.test(text);
  return text && !technical ? text : `${shortProductTitle(title)}, foto ${index + 1} van ${count}`;
}
