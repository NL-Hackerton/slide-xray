/**
 * Live count of network requests made after a point in time, read from the browser's
 * Resource Timing entries. Only http(s) URLs are counted; blob: and data: URLs created
 * locally by the slide renderer never leave the tab.
 *
 * The app loads all of its own code (renderer chunk, analysis worker) before it starts
 * counting, so any number above zero would mean a real request happened while the file
 * was open.
 */
export function watchRequests(since: number, onChange: (urls: string[]) => void): () => void {
  if (typeof PerformanceObserver === 'undefined') return () => {};
  const urls: string[] = [];
  const take = (entries: PerformanceEntryList) => {
    let added = false;
    for (const e of entries) {
      if (e.startTime < since || !/^https?:/.test(e.name)) continue;
      urls.push(e.name);
      added = true;
    }
    if (added) onChange([...urls]);
  };
  const observer = new PerformanceObserver((list) => take(list.getEntries()));
  observer.observe({ type: 'resource', buffered: true });
  return () => observer.disconnect();
}
