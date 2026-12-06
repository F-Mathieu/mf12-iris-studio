import { Component, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';

/** WebKit « Importing a module script failed », Chromium « Failed to fetch dynamically imported module ». */
export const isStaleChunk = (e: Error) => /Importing a module script failed|Failed to fetch dynamically imported module|error loading dynamically imported module|Load failed/i.test(e.message);

/** A page that crashes shows its error (to send for a fix) instead of a black screen; changing page resets it. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error) {
    console.error(error);
    // app replaced while open: the page files of the old version are gone → reload once with the new version
    if (isStaleChunk(error)) {
      let done = false;
      try { done = sessionStorage.getItem('mf12_chunk_reload') === '1'; sessionStorage.setItem('mf12_chunk_reload', '1'); } catch { /* ignore */ }
      if (!done) window.location.reload();
    }
  }
  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="mx-auto max-w-2xl space-y-3 py-16 text-[13px]">
        <div className="text-[18px] font-semibold text-red-300">Cette page n’a pas pu s’afficher</div>
        {isStaleChunk(e) && <div className="text-gold-300">L’app a été mise à jour pendant qu’elle était ouverte : quittez-la (⌘Q) et rouvrez-la.</div>}
        <div className="text-mist-300">Faites une capture de ce message pour la correction. Les autres pages et vos données ne sont pas touchées.</div>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-ink-700 bg-ink-900 p-3 font-mono text-[11.5px] text-mist-200">{`${e.name}: ${e.message}\n\n${(e.stack ?? '').split('\n').slice(0, 8).join('\n')}`}</pre>
        <div className="flex gap-2">
          <button type="button" className="rounded-lg border border-ink-600 px-3 py-1.5 hover:bg-ink-800" onClick={() => this.setState({ error: null })}>Réessayer</button>
          <button type="button" className="rounded-lg border border-ink-600 px-3 py-1.5 hover:bg-ink-800" onClick={() => { window.location.hash = '#/'; window.location.reload(); }}>Recharger l’app</button>
        </div>
      </div>
    );
  }
}

export function PageErrorBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <Boundary key={pathname}>{children}</Boundary>;
}
